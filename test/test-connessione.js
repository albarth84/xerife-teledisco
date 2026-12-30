'use strict';
// Rete caduta con molti invii in attesa: un solo tentativo alla volta, pause crescenti, nessun collegamento perso.
// Usa il vero client GramJS con socket finti: node test/test-connessione.js
const assert = require('assert'), crypto = require('crypto');
const { TelegramClient } = require('telegram');
const { StringSession } = require('telegram/sessions');
const { AuthKey } = require('telegram/crypto/AuthKey');
const { Connessioni } = require('../src/connessione');
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
let vivi = 0, picco = 0, tentativi = 0, modo = 'rifiuta';
class Presa { // come PromisedNetSockets
  constructor() { this.closed = true; const io = this; this.client = { destroy() { if (!io.morto) { io.morto = true; vivi--; } io.closed = true; if (io.sveglia) io.sveglia(new Error('chiusa')); }, unref() {} }; this.morto = true; }
  async connect() {
    tentativi++; vivi++; picco = Math.max(picco, vivi); this.morto = false;
    if (modo === 'rifiuta') { await dorme(2); this.client.destroy(); throw Object.assign(new Error('EADDRNOTAVAIL'), { code: 'EADDRNOTAVAIL' }); }
    if (modo === 'muto') return new Promise(() => {});
    this.closed = false;
  }
  write() {} // Telegram non risponde mai
  readExactly() { return new Promise((_, no) => { this.sveglia = no; }); }
  read() { return this.readExactly(); }
  async close() { this.client.destroy(); }
}
(async () => {
  const chiave = new AuthKey(); await chiave.setKey(crypto.randomBytes(256));
  const c = new TelegramClient(new StringSession(''), 1, 'x', { networkSocket: Presa, connectionRetries: 10 });
  c.setLogLevel('none'); c.session.setDC(2, '127.0.0.1', 80); c.session.setAuthKey(chiave, 2);
  c.getDC = async () => ({ ipAddress: '127.0.0.1', port: 80 });
  const righe = [];
  const k = new Connessioni(c, (x) => righe.push(x), { connetti: 60, rinuncia: 100000, pausa: 40, pausaMassima: 200, controllo: 1e6, inattiva: 1000, bloccata: 5000 });
  const invii = Array.from({ length: 200 }, () => c.getSender(2));
  await dorme(700);
  console.log(`rete caduta, 200 invii in attesa: ${tentativi} tentativi, ${picco} collegamenti insieme`);
  assert(tentativi >= 3 && tentativi <= 9, String(tentativi)); assert.strictEqual(picco, 1);
  modo = 'muto'; await dorme(700); assert(vivi <= 1, 'i tentativi scaduti si chiudono: ' + vivi); assert.strictEqual(picco, 1);
  modo = 'ok';
  const s = await Promise.all(invii);
  assert(s.every((x) => x === s[0])); assert.strictEqual(vivi, 1); assert.strictEqual(righe.length, 2, righe.join('|'));
  assert.strictEqual(await c.getSender(2), s[0], 'la stessa finché funziona');

  // richiesta senza risposta: errore a chi l'ha fatta e connessione nuova
  const { Api } = require('telegram');
  let esito = null; s[0].send(new Api.help.GetConfig()).then(() => { esito = 'ok'; }, (e) => { esito = e.message; });
  await dorme(20); const ora = Date.now(); k.controlla(ora); k.controlla(ora + 4000); await dorme(5); assert.strictEqual(esito, null);
  k.controlla(ora + 6000); await dorme(20); assert.strictEqual(esito, 'connessione bloccata'); assert.strictEqual(vivi, 0);
  const n = await c.getSender(2); assert.notStrictEqual(n, s[0]); assert.strictEqual(vivi, 1);
  // la libreria sta riconnettendo da sola: la vecchia non deve lasciare un secondo collegamento
  n.reconnect(); const m = await c.getSender(2); assert.notStrictEqual(m, n); await dorme(1200); assert.strictEqual(vivi, 1);
  k.controlla(Date.now() + 2000); await dorme(20); assert.strictEqual(vivi, 0, 'inattiva: si chiude');

  // la principale: esauriti i tentativi, la riprende il controllo
  let volte = 0; c._sender = { userDisconnected: false, _userConnected: false, isReconnecting: false, isConnecting: false, _connection: {}, async _reconnect() { volte++; this._userConnected = true; } };
  k.controlla(); await dorme(5); k.controlla(); assert.strictEqual(volte, 1); c._sender = undefined;
  k.chiudi(); await assert.rejects(c.getSender(2), /chiusa/);
  console.log('OK: connessione a Telegram'); process.exit(0);
})().catch((e) => { console.error('FALLITO', e); process.exit(1); });
