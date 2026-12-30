'use strict';
// Trasferimenti visti da tutti i computer (Telegram finto): node test/test-attivita.js
const assert = require('assert');
const crypto = require('crypto');
const { Attivita, chiudi, apri } = require('../src/attivita');
const { mesclarIndices } = require('../src/sync');

(async () => {
  const canale = new Map(); let n = 1, ora = Date.now(), modifiche = 0;
  const chiave = crypto.randomBytes(32);
  const pc = (nome, cifrar) => {
    const tg = { peer: {}, chave: chiave, inviaStato: async (x) => { canale.set(n, { testo: x, quando: ora }); return n++; }, modificaStato: async (id, x) => { if (!canale.has(id)) throw Object.assign(new Error('x'), { errorMessage: 'MESSAGE_ID_INVALID' }); modifiche++; canale.set(id, { testo: x, quando: ora }); }, leggiStati: async (ids) => ids.map((i) => canale.get(i) || null) };
    const e = { tg, config: { cifrar }, saveConfig() {}, index: { meta: {}, changed() {} }, att: [], coda: [], _emit() {}, nomeDispositivo: () => nome, _atividadeVisivel() { return this.att; } };
    e.a = new Attivita({ engine: e, coda: () => e.coda }); return e;
  };
  const mac = pc('Mac', true), win = pc('Windows', false);
  const unisci = () => { const m = mesclarIndices(null, { nodes: [], meta: mac.index.meta }, { nodes: [], meta: win.index.meta }).json.meta; mac.index.meta = structuredClone(m); win.index.meta = structuredClone(m); };
  const avanti = async () => { for (let i = 0; i < 5; i++) { ora += 13000; await mac.a.giro(ora); await win.a.giro(ora); } }; // un minuto: da fermi gli altri si leggono ogni 60 s
  let letture = 0; for (const x of [mac, win]) { const f = x.tg.leggiStati; x.tg.leggiStati = (i) => { letture++; return f(i); }; }

  await avanti(); assert.strictEqual(canale.size, 0, 'da fermi non si scrive niente');
  mac.att = [{ type: 'enviando', name: 'film.mov', p: '/Video/film.mov', done: 5, total: 10, started: ora }, ...[1, 2, 3].map((i) => ({ type: 'enviando', name: `blocco${i}`, p: `/Backup/Mac/repo/data/aa/${i}`, done: 1, total: 2, started: ora }))];
  mac.coda = [{ p: 'Video/film.mov', s: 10 }, { p: 'Video/altro.mov', s: 20 }];
  await avanti(); unisci(); await avanti();
  assert.ok(![...canale.values()].some((x) => x.testo.includes('film')), 'con la cifratura i nomi non si leggono su Telegram');
  const v = win.a.tutti(ora).altri; assert.strictEqual(v.length, 1);
  assert.deepStrictEqual([v[0].nome, v[0].corso.map((x) => x.nome), v[0].codaN, v[0].coda[0].nome, v[0].codaByte], ['Mac', ['film.mov', 'Backup di Mac'], 1, 'altro.mov', 20]);
  assert.strictEqual(mac.a.tutti(ora).altri.length, 0);
  const id = canale.size; await avanti(); assert.strictEqual(canale.size, id, 'sempre lo stesso messaggio'); const m0 = modifiche; await mac.a.giro(ora + 1000); assert.strictEqual(modifiche, m0, 'al massimo ogni 12 secondi');
  mac.att = []; mac.coda = []; await avanti(); await avanti(); assert.strictEqual(win.a.tutti(ora).altri.length, 0, 'finito: sparisce'); const m1 = modifiche; await avanti(); assert.strictEqual(modifiche, m1);
  win.att = [{ type: 'enviando', name: 'x', p: '/x', done: 0, total: 1, started: ora }]; await avanti(); unisci(); await avanti(); assert.strictEqual(mac.a.tutti(ora).altri[0].nome, 'Windows');
  assert.strictEqual(mac.a.tutti(ora + 120000).altri.length, 0, 'un computer spento non resta in elenco');
  canale.clear(); await avanti(); assert.strictEqual(canale.size, 1, 'messaggio eliminato: lo ricrea');
  assert.strictEqual(apri(chiudi({ a: 1 }, chiave), null), null); assert.deepStrictEqual(apri(chiudi({ a: 1 }, chiave), chiave), { a: 1 });
  const lungo = chiudi({ v: 1, nome: 'x'.repeat(40), corso: Array(5).fill({ tipo: 'enviando', nome: 'x'.repeat(59), fatto: 1e12, totale: 1e12, da: 1e12 }), coda: Array(8).fill({ nome: 'x'.repeat(59), s: 1e12 }), codaN: 1e5, codaByte: 1e13 }, chiave); assert.ok(lungo.length < 4000, String(lungo.length));
  // il motore deve davvero avviarlo (una volta veniva fermato subito dopo)
  mac.att = []; win.att = []; await avanti(); await avanti(); await avanti(); letture = 0; await avanti(); await avanti(); assert.ok(letture <= 6, `da fermi poche letture: ${letture}`);
  const { Engine } = require('../src/engine'), fs = require('fs'), tmp = fs.mkdtempSync(require('path').join(require('os').tmpdir(), 'att-'));
  const en = new Engine({ dataDir: tmp, rclonePath: '', config: {}, saveConfig() {}, log() {}, onState() {} }); en._iniciarTimers(); assert.ok(en.attivita._t && !en.attivita._t._destroyed); en._pararTimers(); assert.ok(en.attivita._t._destroyed);
  console.log('OK: trasferimenti e coda di ogni computer\nTUDO OK');
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
