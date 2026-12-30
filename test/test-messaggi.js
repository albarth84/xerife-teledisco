'use strict';
// Dati dei messaggi: molte letture insieme, poche richieste a Telegram.
const assert = require('assert');
const { TelegramStorage } = require('../src/telegram');
const richieste = []; let rompi = false, insieme = 0, picco = 0;
const nuovo = () => Object.assign(Object.create(TelegramStorage.prototype), { log() {}, _msgCache: new Map(), _peerDe: (x) => x, client: { getMessages: async (_, { ids }) => {
  picco = Math.max(picco, ++insieme); await new Promise((r) => setTimeout(r, 5)); insieme--;
  richieste.push(ids); if (rompi) throw new Error('rotto');
  return ids.map((id) => (id === 13 || id > 5000 ? undefined : { id, media: id === 14 ? null : { document: { id } } }));
} } });
(async () => {
  let tg = nuovo();
  for (let id = 1000; id < 1500; id++) assert.strictEqual((await tg._message({ msgId: id })).id, id); // uno dopo l'altro
  console.log(`500 letture in fila: ${richieste.length} richieste`); assert(richieste.length <= 7); assert(richieste.every((x) => x.length <= 100 && new Set(x).size === x.length));
  tg = nuovo(); richieste.length = 0;
  await Promise.all(Array.from({ length: 350 }, (_, i) => tg._message(1 + i * 14 + (i ? 1 : 0)).then((m) => assert(m.id)))); // sparse e insieme
  assert(richieste.length <= 4, String(richieste.length)); assert.strictEqual(picco, 1);
  richieste.length = 0; await tg._message(1); assert.strictEqual(richieste.length, 0); await tg._message(1, true); assert.strictEqual(richieste.length, 1, 'riferimento scaduto: lo richiede');
  for (const id of [13, 14, 6000]) await assert.rejects(tg._message(id), (e) => e.code === 'ENOENT');
  richieste.length = 0; await tg._message({ msgId: 77, chat: { type: 'self' } }); assert.deepStrictEqual(richieste, [[77]], 'fuori dai canali niente vicini');
  rompi = true; await assert.rejects(tg._message(4000), /rotto/); rompi = false; assert.strictEqual((await tg._message(4000)).id, 4000, 'dopo un errore si riprova');
  for (let i = 0; i < 6000; i++) tg._tieniMsg(null, { id: 1e6 + i }); assert.strictEqual(tg._msgCache.size, 5000);
  console.log('OK: dati dei messaggi'); process.exit(0);
})().catch((e) => { console.error('FALLITO', e); process.exit(1); });
