'use strict';
// Blocchi dei backup riuniti in un messaggio: scrittura, lettura, cifratura, eliminazione. Telegram finto, motore vero.
const http = require('http'), assert = require('assert'), crypto = require('crypto'), fs = require('fs'), path = require('path'), os = require('os');
const { DriveServer } = require('../src/webdav');
const { IndexStore } = require('../src/index-store');
const { TelegramStorage } = require('../src/telegram');
const { Pastas } = require('../src/pastas');
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
const messaggi = new Map(), pezzi = new Map(); let nMsg = 0, rompi = false, ritardo = 0, voli = 0, piccoVoli = 0;
const tg = Object.create(TelegramStorage.prototype);
const Msg = { sendFile: async (_, { file, caption }) => { if (rompi) throw new Error('rotto'); const p = pezzi.get(String(file.id)); const b = Buffer.concat(Array.from({ length: file.parts }, (_, i) => p.get(i))); messaggi.set(++nMsg, { b, caption }); return { id: nMsg }; } };
Object.assign(tg, { log() {}, peer: {}, _msgCache: new Map(), _regioes: new Map(), previas: null, client: { ...Msg, session: { dcId: 2 }, getSender: async () => ({ send: async (r) => { voli++; piccoVoli = Math.max(piccoVoli, voli); await dorme(ritardo); voli--; const k = String(r.fileId); if (!pezzi.has(k)) pezzi.set(k, new Map()); pezzi.get(k).set(r.filePart, Buffer.from(r.bytes)); } }) },
  _peerDe: (x) => x, _getChunk: async (part, o) => messaggi.get(part.msgId).b.subarray(o, o + 1048576), deleteMessages: async (ids) => ids.forEach((i) => messaggi.delete(i)) });
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gruppi-'));
  for (const chave of [null, crypto.randomBytes(32)]) {
    messaggi.clear(); tg.chave = chave;
    const index = new IndexStore(path.join(dir, `i${chave ? 1 : 0}.json`)); index.mkdirp('/Backup/pbs'); index.mkdirp('/Video');
    const s = new DriveServer({ index, storage: tg, ganchos: { raggruppa: (p) => p.startsWith('/Backup/'), chaveCifra: () => chave } });
    s.carenciaApagar = 0;
    const port = await s.listen(0);
    const req = (method, p, corpo, h = {}) => new Promise((ok, no) => { const r = http.request({ port, method, path: p, agent: false, headers: h }, (res) => { const c = []; res.on('data', (x) => c.push(x)); res.on('end', () => ok({ st: res.statusCode, b: Buffer.concat(c), etag: res.headers.etag })); }); r.on('error', no); if (corpo) for (let o = 0; o < corpo.length; o += 700000) r.write(corpo.subarray(o, o + 700000)); r.end(); });
    const dati = Array.from({ length: 40 }, (_, i) => crypto.randomBytes(i === 5 ? 1 : 300000 + i * 71234));
    // 40 blocchi, 8 alla volta come Proxmox Backup Server, senza dichiarare la dimensione
    let i = 0; const t0 = Date.now();
    await Promise.all(Array.from({ length: 8 }, async () => { while (i < dati.length) { const n = i++; assert.strictEqual((await req('PUT', `/Backup/pbs/b${n}`, dati[n], n % 2 ? { 'Content-Length': dati[n].length } : {})).st, 201); } }));
    console.log(`${chave ? 'cifrati' : 'in chiaro'}: 40 blocchi in ${messaggi.size} messaggi, ${Date.now() - t0} ms`);
    assert(messaggi.size <= 8, String(messaggi.size)); assert([...messaggi.values()].every((m) => m.caption.startsWith('🔒 ')));
    const etag = new Set();
    for (let n = 0; n < 40; n++) {
      const r = await req('GET', `/Backup/pbs/b${n}`); assert(r.b.equals(dati[n]), 'b' + n); etag.add(r.etag);
      const a = Math.floor(dati[n].length / 3), z = Math.min(dati[n].length - 1, a + 1200000), q = await req('GET', `/Backup/pbs/b${n}`, null, { Range: `bytes=${a}-${z}` });
      assert.strictEqual(q.st, 206); assert(q.b.equals(dati[n].subarray(a, z + 1)));
    }
    assert.strictEqual(etag.size, 40, 'etag diversi anche nello stesso messaggio');
    if (chave) assert(![...messaggi.values()].some((m) => m.b.includes(dati[7].subarray(0, 64))), 'su Telegram solo cifrato');
    // sopravvive al salvataggio dell'indice
    index.saveNow(); const altro = new IndexStore(index.file); altro.load(); assert.deepStrictEqual(altro.get('/Backup/pbs/b9').parts, index.get('/Backup/pbs/b9').parts);
    // eliminare un blocco non tocca gli altri dello stesso messaggio; eliminati tutti, sparisce il messaggio
    const m9 = index.get('/Backup/pbs/b9').parts[0].msgId, soci = [...index.nodes.values()].filter((x) => x.parts && x.parts[0] && x.parts[0].msgId === m9).map((x) => x.path);
    assert(soci.length > 1); await req('DELETE', soci[0]); assert(messaggi.has(m9));
    const su = Number(soci[1].split('b').pop()); assert((await req('GET', soci[1])).b.equals(dati[su]));
    for (const p of soci.slice(1)) await req('DELETE', p); assert(!messaggi.has(m9));
    // file grandi: uno per messaggio, anche se la dimensione si scopre dopo; vuoti: nessun messaggio
    const g = crypto.randomBytes(20 * 1048576), prima = messaggi.size;
    assert.strictEqual((await req('PUT', '/Backup/pbs/grande', g)).st, 201); assert((await req('GET', '/Backup/pbs/grande')).b.equals(g)); assert.strictEqual(index.get('/Backup/pbs/grande').parts[0].off, undefined);
    assert.strictEqual((await req('PUT', '/Backup/pbs/vuoto', null, { 'Content-Length': 0 })).st, 201); assert.strictEqual(messaggi.size, prima + 1);
    // fuori dai backup: come sempre, un messaggio per file
    await Promise.all([1, 2, 3].map((n) => req('PUT', `/Video/v${n}`, dati[n]))); assert.strictEqual(messaggi.size, prima + 4);
    assert.strictEqual((await req('PUT', '/Backup/no/x', dati[1])).st, 409);
    // Telegram rifiuta: errore a tutti, niente nell'indice, nessun posto occupato
    rompi = true; const e = await Promise.all([1, 2, 3].map((n) => req('PUT', `/Backup/pbs/e${n}`, dati[n]))); rompi = false;
    assert(e.every((x) => x.st === 500)); assert(!index.get('/Backup/pbs/e1'));
    // un client che sparisce a metà non blocca né sporca gli altri
    const via = http.request({ port, method: 'PUT', path: '/Backup/pbs/via', headers: { 'Content-Length': 5000000 } }); via.on('error', () => {}); via.write(dati[2]); await dorme(30);
    const vicino = req('PUT', '/Backup/pbs/vicino', dati[3]); await dorme(30); via.destroy(); assert.strictEqual((await vicino).st, 201);
    assert((await req('GET', '/Backup/pbs/vicino')).b.equals(dati[3])); assert(!index.get('/Backup/pbs/via'));
    assert.strictEqual(s.ricezioni.usati, 0); assert.strictEqual(s.invii, 0); assert.strictEqual(s.active.size, 0);
    s.server.closeAllConnections(); await s.close(); clearTimeout(index._saveTimer);
  }
  // cartella spostata in un altro canale: ogni messaggio si inoltra una volta sola
  const index = new IndexStore(path.join(dir, 'p.json')); index.mkdirp('/F'); [0, 10, 20].forEach((off, n) => index.putFile(`/F/${n}`, { size: 10, parts: [{ msgId: 5, size: 10, off }] }));
  const inoltri = [], pa = new Pastas({ index, tg: { encaminhar: async (_, ids) => { inoltri.push(...ids); return ids.map((x) => x + 100); } }, log() {}, apagarOrfas: async () => {} });
  await pa.realocar('/F', { type: 'channel', id: '9' }); assert.deepStrictEqual(inoltri, [5]); assert.deepStrictEqual([0, 1, 2].map((n) => [index.get(`/F/${n}`).parts[0].msgId, index.get(`/F/${n}`).parts[0].off]), [[105, 0], [105, 10], [105, 20]]); clearTimeout(index._saveTimer);
  // controllo dei file eliminati su Telegram: a un numero ripetuto Telegram risponde una volta sola
  const { Api } = require('telegram'), { mesclarIndices } = require('../src/sync'), vivi = new Set([5, 6]);
  const tv = Object.assign(Object.create(TelegramStorage.prototype), { _peerDe: (x) => x, client: { getMessages: async (_, { ids }) => [...new Set(ids)].map((id) => (vivi.has(id) ? { id, media: {} } : undefined)) } });
  assert.deepStrictEqual(await tv.mensagensExistem({}, [5, 5, 5, 6, 7, 7, 6]), [true, true, true, true, false, false, true]);
  const ic = new IndexStore(path.join(dir, 'c.json')), ref = { type: 'channel', id: '9' }; ic.mkdirp('/Backup'); [[5, 0], [5, 10], [5, 20], [6, undefined], [7, 0], [7, 10]].forEach(([msgId, off], n) => ic.putFile(`/Backup/${n}`, { size: 10, parts: [{ msgId, size: 10, chat: ref, dono: true, ...(off === undefined ? {} : { off }) }] }));
  ic.meta.pastas = { '/backup': { path: '/Backup', title: 'Backup', ref } };
  const pv = new Pastas({ index: ic, tg: tv, log() {}, apagarOrfas: async () => {} }); await pv.verificarApagados();
  assert.deepStrictEqual([0, 1, 2, 3, 4, 5].map((n) => !!ic.get(`/Backup/${n}`)), [true, true, true, true, false, false], 'restano tutti i blocchi dei messaggi che esistono');
  // un computer con la versione vecchia li toglie dall'elenco: non vale; un computer aggiornato invece può eliminarli
  const pieno2 = ic.toJSON(), meno = (conosce) => ({ ...pieno2, conosce, nodes: pieno2.nodes.filter((x) => !['/Backup/1', '/Backup/3'].includes(x.path)) }), resta = (c) => mesclarIndices(pieno2, pieno2, meno(c)).json.nodes.map((x) => x.path);
  assert(resta(['cestino']).includes('/Backup/1') && !resta(['cestino']).includes('/Backup/3')); assert(!resta(['cestino', 'gruppi']).includes('/Backup/1')); clearTimeout(ic._saveTimer);
  // precedenza: mentre qualcuno carica i suoi file, il backup manda un pezzo alla volta e si ferma tra l'uno e l'altro
  const prova = async (backup) => { piccoVoli = 0; ritardo = 20; const t0 = Date.now(), b = Buffer.alloc(12 * 524288), v = tg.novoEnvio({ nome: 'x', tamanho: b.length, backup }); await v.escrever(b); await v.concluir(''); return [Date.now() - t0, piccoVoli]; };
  tg.cede = () => true; const [lento, uno] = await prova(true), [svelto, sei] = await prova(false); tg.cede = () => false; const [pieno] = await prova(true);
  console.log(`12 pezzi: backup che cede ${lento} ms, file ${svelto} ms, backup da solo ${pieno} ms`);
  assert.strictEqual(uno, 1); assert.strictEqual(sei, 6); assert(lento > svelto * 5 && pieno < lento / 5);
  const { Engine } = require('../src/engine'), en = new Engine({ dataDir: dir, rclonePath: '', config: {}, saveConfig() {}, log() {}, onState() {} });
  en.server = { active: new Map([['a', { type: 'enviando', name: 'b', p: '/Backup/pbs/b' }]]) }; assert.strictEqual(en._cede(1000), false);
  en.attivita.altri.set('w', { nome: 'Windows', visto: 1e6, corso: [{ tipo: 'enviando', nome: 'Backup di Windows', b: 1 }] }); assert.strictEqual(en._cede(1e6), false);
  en.attivita.altri.get('w').corso.push({ tipo: 'enviando', nome: 'film.mov' }); assert.strictEqual(en._cede(1e6 + 2000), true); assert.strictEqual(en._cede(1e6 + 200000), false, 'computer spento: non conta più');
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('OK: blocchi raggruppati e precedenze'); process.exit(0);
})().catch((e) => { console.error('FALLITO', e); process.exit(1); });
