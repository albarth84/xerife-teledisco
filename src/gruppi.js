'use strict';
// Blocchi piccoli dei backup riuniti in un solo messaggio. Telegram limita quanti messaggi si mandano (circa 1.900
// l'ora, poi mezz'ora di pausa), non quanti MB: con un messaggio per blocco si passava più tempo fermi che a inviare.
// Nessuno riceve "salvato" prima che il messaggio intero sia su Telegram. Ogni file ricorda dove comincia (parte.off).
const PICCOLO = 8 * 1024 * 1024;

class Posti {
  constructor(max) { this.max = max; this.usati = 0; this.fila = []; }
  /** Aspetta un posto; false se 'res' si chiude prima. */
  async prendi(res) {
    if (this.usati < this.max) { this.usati++; return true; }
    return new Promise((ok) => {
      const x = () => { res.off('close', via); ok(true); };
      const via = () => { const i = this.fila.indexOf(x); if (i >= 0) { this.fila.splice(i, 1); ok(false); } };
      this.fila.push(x); res.once('close', via);
    });
  }
  lascia() { const x = this.fila.shift(); if (x) x(); else this.usati--; }
}

class Gruppi {
  /** apri(ctx) -> { escrever, concluir(n), cancelar }; inArrivo() -> quanti file si stanno ancora ricevendo */
  constructor({ apri, inArrivo, maxByte = 32 * 1024 * 1024, maxFile = 64, quiete = 400, attesa = 3000 }) {
    Object.assign(this, { apri, inArrivo: inArrivo || (() => 0), maxByte, maxFile, quiete, attesa });
    this.aperti = new Map();
  }
  /** Ritorna { scritto, fatto }: promesse per "la memoria è libera" e "è su Telegram" (-> { msgId, size, off?, cx? }). */
  aggiungi(chiave, ctx, pezzi, size) {
    let g = this.aperti.get(chiave);
    if (!g) {
      g = { chiave, envio: this.apri(ctx), n: 0, byte: 0, coda: Promise.resolve(), timer: null };
      g.fine = new Promise((ok, no) => { g.ok = ok; g.no = no; });
      g.fine.catch(() => {});
      this.aperti.set(chiave, g);
    }
    const off = g.byte;
    g.byte += size; g.n++; g.ultimo = Date.now();
    g.coda = g.coda.then(async () => { while (pezzi.length) await g.envio.escrever(pezzi.shift()); });
    g.coda.catch(() => this._chiudi(g));
    if (g.byte >= this.maxByte || g.n >= this.maxFile) this._chiudi(g); else this._aspetta(g);
    return { scritto: g.coda, fatto: g.fine.then((r) => ({ msgId: r.msgId, size, ...(g.n > 1 ? { off } : {}), ...(r.cx ? { cx: r.cx } : {}) })) };
  }
  _aspetta(g) {
    clearTimeout(g.timer);
    g.timer = setTimeout(() => { if (this.inArrivo() > 0 && Date.now() - g.ultimo < this.attesa) this._aspetta(g); else this._chiudi(g); }, this.quiete);
  }
  async _chiudi(g) {
    if (g.chiuso) return;
    g.chiuso = true; clearTimeout(g.timer);
    if (this.aperti.get(g.chiave) === g) this.aperti.delete(g.chiave);
    try { await g.coda; g.ok(await g.envio.concluir(g.n)); }
    catch (e) { g.no(e); try { await g.envio.cancelar(); } catch {} }
  }
}

module.exports = { Gruppi, Posti, PICCOLO };
