'use strict';
// Molti PUT insieme: al massimo 4 invii alla volta, e chi interrompe non occupa il posto. Finto Telegram.
const http = require('http'), assert = require('assert');
const { DriveServer } = require('../src/webdav');
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
let vivi = 0, picco = 0, byte = 0, piccoByte = 0, msg = 0;
const storage = {
  novoEnvio() {
    let n = 0, chiuso = false; vivi++; picco = Math.max(picco, vivi);
    const fine = () => { if (!chiuso) { chiuso = true; vivi--; byte -= n; } };
    return {
      async escrever(b) { n += b.length; byte += b.length; piccoByte = Math.max(piccoByte, byte); },
      async concluir() { await dorme(60); fine(); return { msgId: ++msg, size: n }; },
      async cancelar() { await dorme(20); fine(); },
    };
  },
  async deleteMessages() {},
};
const file = new Map();
const index = {
  get: (p) => (p === '/' || p === '/d' ? { type: 'dir', path: p } : file.get(p) || null),
  putFile(p, x) { file.set(p, { type: 'file', path: p, ...x }); return []; }, usedTags: () => new Set(),
};
(async () => {
  const s = new DriveServer({ index, storage }); const port = await s.listen(0);
  const put = (p, corpo, dopo) => new Promise((ok) => {
    const r = http.request({ port, method: 'PUT', path: p, agent: false, headers: { 'Content-Length': corpo.length } }, (res) => { res.resume(); res.on('end', () => ok(res.statusCode)); });
    r.on('error', () => ok('chiuso'));
    if (dopo) { r.write(corpo.subarray(0, 1000)); setTimeout(() => r.destroy(), dopo); } else r.end(corpo);
  });
  const M = Buffer.alloc(4 * 1024 * 1024, 7);
  const e = await Promise.all(Array.from({ length: 60 }, (_, i) => put(`/d/f${i}`, M)));
  console.log(`60 PUT da 4 MB: invii insieme ${picco}, picco in invio ${Math.round(piccoByte / 1048576)} MB`);
  assert(e.every((x) => x === 201)); assert.strictEqual(file.size, 60);
  assert([...file.values()].every((x) => x.size === M.length));
  assert(picco <= 4);
  // client che chiudono a meta' o in attesa, e cartella inesistente: nessun posto deve restare occupato
  await Promise.all([...Array.from({ length: 30 }, (_, i) => put(`/d/k${i}`, M, 5 + i * 3)), ...Array.from({ length: 12 }, (_, i) => put(`/no/k${i}`, M, 5 + i * 5))]);
  assert.strictEqual(await put('/no/x', M), 409);
  const f = await Promise.race([Promise.all(Array.from({ length: 12 }, (_, i) => put(`/d/z${i}`, M))), dorme(8000).then(() => 'BLOCCATO')]);
  assert(Array.isArray(f) && f.every((x) => x === 201), String(f));
  await dorme(200);
  assert.strictEqual([...file.keys()].filter((k) => k.startsWith('/d/k')).length, 0);
  assert.strictEqual(s.invii, 0); assert.strictEqual(s.filaInvii.length, 0);
  console.log('interruzioni: ok, nessun posto perso'); process.exit(0);
})().catch((e) => { console.error('FALLITO', e); process.exit(1); });