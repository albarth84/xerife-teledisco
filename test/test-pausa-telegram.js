'use strict';
// Quando Telegram impone una pausa (FloodWait) gli invii aspettano e riprovano, senza insistere: node test/test-pausa-telegram.js
const assert = require('assert');
const { TelegramStorage } = require('../src/telegram');

(async () => {
  const righe = [], s = Object.create(TelegramStorage.prototype);
  s.log = (...a) => righe.push(a.join(' '));
  const flood = (n) => Object.assign(new Error('flood'), { seconds: n });

  // il primo riceve la pausa; quelli che arrivano dopo aspettano senza chiamare Telegram
  let chiamate = 0; const t0 = Date.now();
  const invio = async () => { chiamate++; if (Date.now() - t0 < 900) throw flood(1); return 'ok'; };
  const primo = s._conPausa(invio);
  await new Promise((r) => setTimeout(r, 50));
  const altri = [1, 2, 3, 4].map(() => s._conPausa(invio));
  await new Promise((r) => setTimeout(r, 200));
  assert.strictEqual(chiamate, 1, 'durante la pausa nessuno chiama Telegram');
  assert.deepStrictEqual(await Promise.all([primo, ...altri]), Array(5).fill('ok'));
  assert.strictEqual(chiamate, 6);
  assert.strictEqual(righe.length, 1, 'un solo avviso');

  // pausa oltre il massimo, o altro errore: passa subito
  await assert.rejects(s._conPausa(async () => { throw flood(100); }, 5000), /flood/);
  await assert.rejects(s._conPausa(async () => { throw new Error('altro'); }), /altro/);
  console.log('OK: pausa di Telegram');
})().catch((e) => { console.error(e); process.exit(1); });
