'use strict';
// Cestino: ciò che si elimina dall'unità esce dalle cartelle ma i dati restano su Telegram per 30 giorni.
// Vive nell'indice (meta.cestino), quindi è lo stesso su tutti i computer. Si vede solo nell'app.
//   meta.cestino = { id: { p: percorso, s: dimensione, m: data del file, parts, q: quando è stato eliminato } }
// Le cartelle principali eliminate restano in meta.pastas con off = true: il canale si elimina con l'ultimo file.
const path = require('path');
const crypto = require('crypto');
const { norm, keyOf, baseOf, parentOf, tagParte } = require('./index-store');
const { t } = require('./i18n');

const GIORNI = 30;
const DURATA = GIORNI * 24 * 3600 * 1000;
// file di appoggio dei programmi: finirebbero nel cestino a ogni salvataggio
const PROVVISORI = /^(~\$|\.~lock\.|\.sb-|~WRL)|\.(tmp|temp|crdownload|download|part|partial|swp)$/i;

/** Toglie dal cestino i file di canali eliminati, o in attesa di esserlo: un altro computer può rimetterceli unendo gli indici. */
function togliSpariti(meta) {
  const via = new Map(Object.values(meta.pastas || {}).filter((e) => e && e.ref && e.off && (e.apagado || e.elimina)).map((e) => [String(e.ref.id), e]));
  let n = 0;
  if (via.size) for (const [k, x] of Object.entries(meta.cestino || {})) {
    const ch = (x.parts || []).map((p) => p.chat && via.get(String(p.chat.id)));
    // canale già sparito: il file non esiste più. In attesa: solo i file di quella cartella
    if (ch.some((e) => e && e.apagado) || (ch.length && ch.every((e) => e && keyOf(x.p).startsWith(keyOf(e.path) + '/')))) { delete meta.cestino[k]; n++; }
  }
  return n;
}

class Cestino {
  constructor(engine) { this.e = engine; this._letti = new Set(); }
  get index() { return this.e.index; }
  log(...a) { this.e.log(...a); }
  mappa() { const m = this.index.meta; if (!m.cestino || typeof m.cestino !== 'object') m.cestino = {}; return m.cestino; }
  _canali() { return Object.entries(this.e.pastas.mapa()).filter(([, x]) => x.off && !x.apagado); }

  /** File tolti dall'unità. Restituisce le parti da eliminare subito (file provvisori). */
  aggiungi(nodi, quando = Date.now()) {
    const c = this.mappa(), subito = [];
    let n = 0;
    for (const x of nodi) {
      if (!x.parts || !x.parts.length) continue;
      if (PROVVISORI.test(baseOf(x.path))) { subito.push(...x.parts); continue; }
      c[`${quando.toString(36)}-${crypto.randomBytes(5).toString('hex')}`] = { p: x.path, s: x.size, m: x.mtime, parts: x.parts, q: quando };
      n++;
    }
    if (n) this.index.changed();
    return subito;
  }

  info() { const l = Object.values(this.mappa()); return { file: l.length, byte: l.reduce((a, x) => a + (x.s || 0), 0), cartelle: this._canali().length, giorni: GIORNI }; }

  /** Contenuto di una cartella del cestino ('/' = tutto): cartelle raggruppate e file. */
  lista(dir) {
    const d = norm(dir || '/'), pre = d === '/' ? '/' : keyOf(d) + '/', cartelle = new Map(), file = [];
    const cartella = (nome) => { const p = (d === '/' ? '' : d) + '/' + nome, k = keyOf(p); if (!cartelle.has(k)) cartelle.set(k, { nome, p, dir: true, n: 0, tam: 0, eliminato: 0, scade: Infinity }); return cartelle.get(k); };
    if (d === '/') for (const [, x] of this._canali()) Object.assign(cartella(baseOf(x.path)), { eliminato: x.nelCestino || x.at || 0, scade: (x.nelCestino || Date.now()) + DURATA, inEliminazione: !!x.elimina });
    for (const [id, x] of Object.entries(this.mappa())) {
      if (!keyOf(x.p).startsWith(pre)) continue;
      const resto = x.p.slice(pre.length), i = resto.indexOf('/');
      if (i < 0) file.push({ id, nome: resto, p: x.p, dir: false, tam: x.s, data: x.m, eliminato: x.q, scade: x.q + DURATA });
      else { const c = cartella(resto.slice(0, i)); c.n++; c.tam += x.s || 0; c.eliminato = Math.max(c.eliminato, x.q); c.scade = Math.min(c.scade, x.q + DURATA); }
    }
    const nome = (a, b) => a.nome.localeCompare(b.nome, 'it', { numeric: true });
    return [...[...cartelle.values()].sort(nome), ...file.sort((a, b) => nome(a, b) || b.eliminato - a.eliminato)];
  }

  /** Voci scelte: { id } un file, { p } una cartella con tutto ciò che contiene. */
  _scelte(scelte) {
    const ids = new Set(), canali = new Set(), c = this.mappa();
    for (const s of scelte || []) {
      if (s.id) { if (Object.hasOwn(c, s.id)) ids.add(s.id); continue; }
      const k = keyOf(s.p || '');
      if (k === '/') continue;
      for (const [id, x] of Object.entries(c)) if (keyOf(x.p).startsWith(k + '/')) ids.add(id);
      for (const [kc, x] of this._canali()) if (keyOf(x.path) === k) canali.add(kc);
    }
    return { ids, canali };
  }

  /** Rimette i file al loro posto; se il nome è già occupato aggiunge un numero. */
  ripristina(scelte) {
    const { ids, canali } = this._scelte(scelte), c = this.mappa(), pa = this.e.pastas;
    const riapri = (e) => { e.off = false; e.at = Date.now(); delete e.nelCestino; delete e.elimina; delete e.riprova; if (!this.index.get(e.path)) this.index.mkdirp(e.path, true); };
    for (const k of canali) riapri(pa.mapa()[k]);
    let n = 0;
    for (const id of ids) {
      const x = c[id], top = pa.topo(x.p), e = pa.entrada(top);
      if (e && e.off && !e.apagado) riapri(e);
      let dir = parentOf(x.p);
      for (let q = dir; q !== '/'; q = parentOf(q)) { const nd = this.index.get(q); if (nd && nd.type !== 'dir') dir = parentOf(q); } // un file ha preso il posto di una cartella
      this.index.mkdirp(dir, true);
      const nome = baseOf(x.p), ext = path.posix.extname(nome), base = nome.slice(0, nome.length - ext.length);
      let p = path.posix.join(dir, nome);
      for (let i = 2; this.index.get(p); i++) p = path.posix.join(dir, `${base} (${i})${ext}`);
      this.index.putFile(p, { size: x.s, parts: x.parts, mtime: x.m });
      if (top) pa.pendentes.add(top); // se intanto la cartella ha un canale nuovo, i dati vengono spostati lì
      delete c[id]; n++;
    }
    this.index.changed();
    if (pa._agendar) pa._agendar();
    this.log(t('Cestino: ripristinati {n} file.', { n }));
    return n;
  }

  /** Elimina per sempre, anche da Telegram, le voci scelte e i canali delle cartelle rimaste senza file. */
  async elimina(scelte) { const { ids, canali } = this._scelte(scelte); return this._cancella(ids, canali); }
  svuota() { return this._cancella(new Set(Object.keys(this.mappa())), new Set(this._canali().map(([k]) => k))); }
  async scaduti(adesso = Date.now()) {
    if (togliSpariti(this.index.meta)) this.index.changed();
    const ids = new Set(Object.entries(this.mappa()).filter(([, x]) => x.q + DURATA <= adesso).map(([k]) => k));
    const canali = new Set(this._canali().filter(([, x]) => (x.elimina ? (x.riprova || 0) <= adesso : x.nelCestino && x.nelCestino + DURATA <= adesso)).map(([k]) => k));
    if (ids.size || canali.size) await this._cancella(ids, canali);
  }

  async _cancella(ids, canali) {
    const c = this.mappa(), pa = this.e.pastas, parti = [];
    for (const id of ids) { parti.push(...c[id].parts); delete c[id]; }
    if (ids.size) this.index.changed();
    // un canale si elimina solo se niente (nell'unità o nel cestino) ne ha più bisogno
    const usati = new Set();
    for (const p of this._tutteLeParti()) if (p.chat) usati.add(String(p.chat.id));
    const eliminati = new Set();
    let attesa = 0;
    for (const k of canali) {
      const e = pa.mapa()[k], id = String(e.ref.id);
      if (usati.has(id)) continue;
      try { await this.e.tg.eliminaCanale(e.ref); } catch (x) {
        if (!/CHANNEL_(INVALID|PRIVATE)/.test(x.errorMessage || x.message)) {
          // Telegram limita le eliminazioni di canali: si riprova da soli quando lo permette
          const sec = Number(x.seconds) || 600; attesa = Math.max(attesa, sec);
          e.elimina = true; e.riprova = Date.now() + sec * 1000 + 5000; e.at = Date.now(); this.index.changed();
          this.log(t('Il canale "{c}" verrà eliminato tra circa {m} minuti: Telegram chiede di aspettare ({e}).', { c: e.title, m: Math.ceil(sec / 60), e: x.message }));
          continue;
        }
      }
      e.apagado = true; e.at = Date.now(); delete e.nelCestino; delete e.elimina; delete e.riprova;
      eliminati.add(id); this.index.changed();
      this.log(t('Canale "{c}" eliminato da Telegram.', { c: e.title }));
    }
    await this.e.apagarOrfas(parti.filter((p) => !p.chat || !eliminati.has(String(p.chat.id))));
    if (ids.size || eliminati.size) this.log(t('Cestino: eliminati per sempre {n} file.', { n: ids.size }));
    return { file: ids.size, cartelle: eliminati.size, attesa: Math.ceil(attesa / 60) }; // attesa in minuti
  }
  *_tutteLeParti() {
    for (const n of this.index.nodes.values()) if (n.type === 'file') yield* n.parts || [];
    for (const x of Object.values(this.mappa())) yield* x.parts || [];
  }

  /** Cartelle eliminate: rilegge dal canale i file che il cestino non conosce (eliminati con versioni vecchie, che lo ignorano). */
  async adotta(adesso = Date.now()) {
    const noti = new Set([...this._tutteLeParti()].map(tagParte)), c = this.mappa();
    for (const [, e] of this._canali()) {
      const id = String(e.ref.id);
      if (this._letti.has(id) || e.elimina) continue;
      const file = new Map();
      for await (const { msg, info } of this.e.tg.varrerCanal(e.ref, 0)) {
        const parte = { msgId: msg.id, size: info ? info.size : 0, chat: e.ref, dono: true };
        if (!info || noti.has(tagParte(parte))) continue;
        const leg = String(msg.message || ''), pz = /^📁 (.*?)(?: \(parte (\d+)(?:\/\d+)?\))?$/.exec(leg);
        if (leg.startsWith('🔒 ')) continue; // cifrato: il nome lo sapeva solo l'indice; si elimina con il canale
        const rel = pz ? norm(pz[1].trim()).split('/').slice(2).join('/') : '', p = `${e.path}/${rel || info.name || 'file_' + msg.id}`;
        const k = pz && pz[2] ? p : `${p}#${msg.id}`;
        if (!file.has(k)) file.set(k, { p, m: (msg.date || 0) * 1000 || adesso, parti: [] });
        file.get(k).parti.push([Number(pz && pz[2]) || 1, parte]);
      }
      for (const f of file.values()) {
        const parts = f.parti.sort((a, b) => a[0] - b[0]).map((x) => x[1]);
        c[`c${e.ref.id}-${parts[0].msgId}`] = { p: f.p, s: parts.reduce((a, x) => a + x.size, 0), m: f.m, parts, q: e.nelCestino || adesso };
      }
      this._letti.add(id);
      if (!e.nelCestino) { e.nelCestino = adesso; e.at = Math.max(e.at || 0, adesso); this.index.changed(); }
      if (file.size) { this.index.changed(); this.log(t('Cestino: ritrovati {n} file della cartella "{c}".', { n: file.size, c: e.title })); }
    }
  }
  /** Il canale è stato eliminato da Telegram: i suoi file nel cestino non esistono più. */
  canaleSparito(id) { const c = this.mappa(); for (const [k, x] of Object.entries(c)) if ((x.parts || []).some((p) => p.chat && String(p.chat.id) === String(id))) delete c[k]; }
}

module.exports = { Cestino, DURATA, togliSpariti };
