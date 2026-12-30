'use strict';
// Trasferimenti di tutti i computer. Ognuno tiene aggiornato un solo messaggio nel canale principale con ciò che sta
// caricando e ciò che ha in coda; gli altri lo leggono. Se la cifratura è attiva il testo è cifrato.
const crypto = require('crypto');
const { t } = require('./i18n');

const SEGNO = '#tdisk-attivita ';
const OGNI = 12 * 1000; // Telegram limita le modifiche troppo frequenti
const LEGGI = 20 * 1000, LEGGI_FERMI = 60 * 1000; // la quota di letture è di tutto l'account: serve anche ad aprire i file
const FRESCO = 90 * 1000; // più vecchio di così: quel computer ha smesso o è spento
const REPO = /^\/Backup\/([^/]+)\/(?:repo|pbs)\//;
const DI_BACKUP = /^\/(Backup|Proxmox)\//i;

function chiudi(o, chiave) {
  const txt = JSON.stringify(o);
  if (!chiave) return SEGNO + txt;
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', chiave, iv), d = Buffer.concat([c.update(txt, 'utf8'), c.final()]);
  return `${SEGNO}c:${Buffer.concat([iv, c.getAuthTag(), d]).toString('base64')}`;
}
function apri(txt, chiave) {
  if (!String(txt || '').startsWith(SEGNO)) return null;
  const s = txt.slice(SEGNO.length);
  try {
    if (!s.startsWith('c:')) return JSON.parse(s);
    if (!chiave) return null;
    const b = Buffer.from(s.slice(2), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', chiave, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
  } catch { return null; }
}
const corto = (s) => { s = String(s); return s.length > 60 ? s.slice(0, 40) + '…' + s.slice(-18) : s; };

class Attivita {
  /** coda: () => [{ p, s }] file già copiati nell'unità che aspettano di partire */
  constructor({ engine, coda }) { this.e = engine; this.coda = coda || (() => []); this.altri = new Map(); this.ultimoTesto = ''; this.prossimo = 0; }
  get id() { const c = this.e.config; if (!c.idDispositivo) { c.idDispositivo = crypto.randomBytes(6).toString('hex'); this.e.saveConfig(c); } return c.idDispositivo; }

  /** Situazione di questo computer. I blocchi di un backup diventano una sola voce. */
  qui() {
    const corso = [], backup = new Map(), attivi = new Set(), b = this.e.backupInCorso ? this.e.backupInCorso() : null;
    for (const a of this.e._atividadeVisivel()) {
      if (a.p) attivi.add(a.p.toLowerCase().replace(/^\//, ''));
      const m = REPO.exec(a.p || '');
      if (m) { const k = `${a.type}/${m[1]}`; if (!backup.has(k)) backup.set(k, { tipo: a.type, nome: t('Backup di {n}', { n: m[1] }), fatto: 0, totale: 0, da: a.started, pezzi: 0, b: 1 }); const x = backup.get(k); x.fatto += a.done; x.totale += a.total || 0; x.da = Math.min(x.da, a.started); x.pezzi++; continue; }
      corso.push({ tipo: a.type, nome: a.name, fatto: a.done, totale: a.total || 0, da: a.started, ...(DI_BACKUP.test(a.p || '') ? { b: 1 } : {}) });
    }
    // del backup di questo computer si conosce l'avanzamento complessivo
    if (b) { const k = `enviando/${b.nome}`; backup.delete(k); corso.unshift({ tipo: 'enviando', nome: t('Backup di {n}', { n: b.nome }), fatto: b.fatti, totale: b.totali, da: b.inizio, b: 1 }); }
    corso.push(...backup.values());
    const coda = this.coda().filter((x) => !attivi.has(x.p.toLowerCase()));
    return { nome: this.e.nomeDispositivo(), corso, coda: coda.slice(0, 50).map((x) => ({ nome: x.p.split('/').pop(), p: x.p, s: x.s })), codaN: coda.length, codaByte: coda.reduce((a, x) => a + (x.s || 0), 0) };
  }
  tutti(adesso = Date.now()) {
    return { qui: this.qui(), altri: [...this.altri.values()].filter((x) => adesso - x.visto < FRESCO && (x.corso.length || x.codaN)).sort((a, b) => a.nome.localeCompare(b.nome)) };
  }

  /** Un altro computer sta caricando file che non sono backup (le versioni vecchie non lo distinguono: contano). */
  altriCaricano(adesso = Date.now()) { return [...this.altri.values()].some((x) => adesso - x.visto < FRESCO && x.corso.some((c) => c.tipo === 'enviando' && !c.b && !/^Backup /.test(c.nome))); }

  iniciar() { this.parar(); this._t = setInterval(() => this.giro().catch((x) => {
    this.prossimo = Date.now() + (Number(x.seconds) || 60) * 1000;
    const m = x.errorMessage || x.message; if (m !== this._errore) { this._errore = m; this.e.log(t('Trasferimenti degli altri computer non disponibili: {e}', { e: m })); }
  }), 4000); if (this._t.unref) this._t.unref(); }
  parar() { clearInterval(this._t); }

  async giro(adesso = Date.now()) {
    const tg = this.e.tg;
    if (!tg || !tg.peer || this._occupato || adesso < this.prossimo) return;
    this._occupato = true;
    try { await this._pubblica(tg, adesso); if (adesso >= (this._lettura || 0)) { await this._leggi(tg, adesso); this._lettura = adesso + (this._pubblicato || this.altri.size && this.tutti(adesso).altri.length ? LEGGI : LEGGI_FERMI) - 1000; } this.prossimo = adesso + OGNI; } finally { this._occupato = false; }
  }
  async _pubblica(tg, adesso) {
    const q = this.qui(), attivo = q.corso.length || q.codaN;
    if (!attivo && !this._pubblicato) return; // fermo: niente da dire
    const o = { v: 1, nome: q.nome, t: adesso, corso: q.corso.slice(0, 5).map((x) => ({ ...x, nome: corto(x.nome) })), coda: q.coda.slice(0, 8).map((x) => ({ nome: corto(x.nome), s: x.s })), codaN: q.codaN, codaByte: q.codaByte };
    const testo = chiudi(o, this.e.config.cifrar ? tg.chave : null), d = this.e.index.meta.dispositivi || (this.e.index.meta.dispositivi = {}), io = d[this.id];
    let ok = false;
    if (io && io.msg) ok = await tg.modificaStato(io.msg, testo).then(() => true, (x) => { if (/MESSAGE_ID_INVALID|MESSAGE_EDIT/.test(x.errorMessage || x.message)) return false; throw x; });
    if (!ok) { const msg = await tg.inviaStato(testo); d[this.id] = { nome: q.nome, msg, at: adesso }; this.e.index.changed(); }
    this._pubblicato = !!attivo; // l'ultimo aggiornamento dice "finito"
  }
  async _leggi(tg, adesso) {
    const d = Object.entries(this.e.index.meta.dispositivi || {}).filter(([k, x]) => k !== this.id && x.msg);
    if (!d.length) { this.altri.clear(); return; }
    const m = await tg.leggiStati(d.map(([, x]) => x.msg)), prima = JSON.stringify([...this.altri]);
    d.forEach(([k], i) => {
      const o = m[i] && apri(m[i].testo, tg.chave);
      if (!o || adesso - m[i].quando > FRESCO) { this.altri.delete(k); return; }
      this.altri.set(k, { nome: String(o.nome || ''), visto: m[i].quando, corso: o.corso || [], coda: o.coda || [], codaN: o.codaN || 0, codaByte: o.codaByte || 0 });
    });
    if (JSON.stringify([...this.altri]) !== prima) this.e._emit();
  }
}

module.exports = { Attivita, chiudi, apri };
