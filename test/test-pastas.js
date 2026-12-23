'use strict';
// Pastas = canais privados, com um Telegram falso e o servidor da unidade de verdade (HTTP/WebDAV).
const assert = require('assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { IndexStore } = require('../src/index-store');
const { DriveServer } = require('../src/webdav');
const { Cestino } = require('../src/cestino');
const { Pastas } = require('../src/pastas');
const { mesclarIndices } = require('../src/sync');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tdpastas-'));
const agora = () => Math.floor(Date.now() / 1000);

class FakeTG {
  constructor() { this.canais = new Map(); this.prox = 100; this.main = { msgs: new Map(), n: 1 }; this.apagadas = []; this.chamadasCriar = 0; }
  _box(ref) { return ref ? this.canais.get(String(ref.id)) : this.main; }
  novoCanal(t) { const id = String(this.prox++); this.canais.set(id, { id, hash: 'h' + id, title: t, msgs: new Map(), n: 1 }); return { type: 'channel', id, hash: 'h' + id }; }
  postar(ref, nome, dados, legenda, date) { const b = this._box(ref); const id = b.n++; b.msgs.set(id, { id, date: date || agora(), message: legenda || '', info: { name: nome, size: dados.length, mime: '' }, data: dados }); return id; }
  async criarCanal(t) { this.chamadasCriar++; await new Promise((r) => setTimeout(r, 20)); return this.novoCanal(t); }
  async renomearCanal(ref, t) { this.canais.get(ref.id).title = t; }
  async uploadFile(local, name, caption, onP, ref) { const d = fs.readFileSync(local); return { msgId: this.postar(ref, name, d, caption), size: d.length }; }
  novoEnvio({ nome, ref }) { const ch = []; return { escrever: async (b) => { ch.push(Buffer.from(b)); }, concluir: async (caption) => { const d = Buffer.concat(ch); return { msgId: this.postar(ref, nome, d, caption), size: d.length }; }, cancelar() {} }; }
  async deleteMessages(ids, ref) { const b = this._box(ref); ids.forEach((i) => { b.msgs.delete(i); this.apagadas.push((ref ? ref.id : 'tdc') + ':' + i); }); }
  async encaminhar(de, ids, para) { const s = this._box(de), d = this._box(para); return ids.map((i) => { const m = s.msgs.get(i); if (!m) return null; const id = d.n++; d.msgs.set(id, { ...m, id }); return id; }); }
  async mensagensExistem(ref, ids) { const b = this._box(ref); return ids.map((i) => b.msgs.has(i)); }
  async eliminaCanale(ref) { if (!this.canais.delete(String(ref.id))) throw Object.assign(new Error('x'), { errorMessage: 'CHANNEL_INVALID' }); }
  async canalExiste(ref) { return this.canais.has(String(ref.id)); }
  async meusCanais() { return [...this.canais.values()].map((c) => ({ id: c.id, hash: c.hash, title: c.title })); }
  async *varrerCanal(ref, minId) { const b = this._box(ref); for (const m of [...b.msgs.values()].reverse()) if (m.id > minId) yield { msg: m, info: m.info }; }
  async *readRange(pt, s, e) { const m = this._box(pt.chat || null).msgs.get(pt.msgId); if (!m) throw Object.assign(new Error('sumiu'), { code: 'ENOENT' }); yield m.data.subarray(s, e + 1); }
}

function req(port, method, p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p.split('/').map(encodeURIComponent).join('/'), headers: { Authorization: 'Bearer t', ...headers } }, (res) => {
      const ch = []; res.on('data', (c) => ch.push(c)); res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(ch) }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

(async () => {
  const tg = new FakeTG();
  const index = new IndexStore(path.join(tmp, 'i.json'));
  let srv;
  const engine = { index, tg, log: () => {}, apagarOrfas: (p) => srv._deleteOrphans(p) };
  const pa = new Pastas(engine);
  const ce = new Cestino(engine); Object.assign(engine, { pastas: pa, cestino: ce });
  pa._agendar = () => {}; // no teste chamamos processarPendentes na mão
  srv = new DriveServer({ index, storage: tg, tmpDir: path.join(tmp, 't'), token: 't', log: () => {},
    ganchos: { cestino: (n) => ce.aggiungi(n), canalPara: (p) => pa.canalPara(p), aoCriarPasta: (p) => pa.aoCriarPasta(p), aoMover: (a, b, c) => pa.aoMover(a, b, c), antesDeApagar: (p) => pa.antesDeApagar(p) } });
  const port = await srv.listen(0);
  const url = (p) => p;

  // 1) pasta nova na unidade -> canal privado; arquivos vão para o canal da pasta
  assert.strictEqual((await req(port, 'MKCOL', url('/Fotos'))).status, 201);
  const [r1, r2] = await Promise.all([req(port, 'PUT', '/Fotos/a.jpg', Buffer.from('AAAA')), req(port, 'PUT', '/Fotos/b.jpg', Buffer.from('BB'))]);
  assert.strictEqual(r1.status, 201); assert.strictEqual(r2.status, 201);
  await pa.processarPendentes();
  assert.strictEqual(tg.chamadasCriar, 1, 'um canal só por pasta, mesmo com envios ao mesmo tempo');
  const canalFotos = [...tg.canais.values()][0];
  assert.strictEqual(canalFotos.title, 'Fotos');
  assert.strictEqual(canalFotos.msgs.size, 2, 'arquivos guardados no canal da pasta');
  assert.strictEqual(index.get('/Fotos/a.jpg').parts[0].chat.id, canalFotos.id);
  await req(port, 'MKCOL', '/Fotos/2024');
  await req(port, 'PUT', '/Fotos/2024/c.txt', Buffer.from('CCC'));
  assert.strictEqual(canalFotos.msgs.size, 3, 'subpasta usa o canal da pasta de cima');
  await req(port, 'PUT', '/solto.txt', Buffer.from('raiz'));
  assert.strictEqual(tg.main.msgs.size, 1, 'arquivo na raiz vai para o canal principal');
  assert.strictEqual((await req(port, 'GET', '/Fotos/a.jpg')).body.toString(), 'AAAA');
  console.log('OK: pasta nova vira canal e guarda os arquivos');

  // 2) mover arquivo para a pasta -> encaminha para o canal dela e apaga do principal
  await req(port, 'MOVE', '/solto.txt', null, { Destination: '/Fotos/solto.txt' });
  await pa.processarPendentes();
  assert.strictEqual(tg.main.msgs.size, 0);
  assert.strictEqual(canalFotos.msgs.size, 4);
  assert.strictEqual((await req(port, 'GET', '/Fotos/solto.txt')).body.toString(), 'raiz');
  console.log('OK: arquivo movido para a pasta vai para o canal dela');

  // 3) renomear pasta -> renomeia canal
  await req(port, 'MOVE', '/Fotos', null, { Destination: '/Imagens' });
  assert.strictEqual(canalFotos.title, 'Imagens');
  assert.ok(pa.entrada('/Imagens'));
  console.log('OK: renomear a pasta renomeia o canal');

  // 4) apagar arquivo dentro da pasta apaga a mensagem do canal
  await req(port, 'DELETE', '/Imagens/b.jpg');
  assert.strictEqual(canalFotos.msgs.size, 4, 'nel cestino il messaggio resta');
  await ce.svuota(); assert.strictEqual(canalFotos.msgs.size, 3);
  console.log('OK: eliminare un file e svuotare il cestino elimina il messaggio dal canale');

  // 5) canal criado pelo celular vira pasta; envios do celular aparecem
  const cel = tg.novoCanal('Meus backup de fotos');
  tg.postar(cel, 'praia.jpg', Buffer.from('PRAIA'));
  const pdfId = tg.postar(cel, 'nota.pdf', Buffer.from('PDF'));
  await pa.detectar(); await pa.importar();
  assert.ok(index.get('/Meus backup de fotos/praia.jpg'), 'canal novo virou pasta');
  assert.strictEqual((await req(port, 'GET', '/Meus backup de fotos/praia.jpg')).body.toString(), 'PRAIA');
  tg.postar(cel, 'depois.mp4', Buffer.from('V'));
  await pa.detectar(); await pa.importar();
  assert.ok(index.get('/Meus backup de fotos/depois.mp4'), 'envio novo pelo celular aparece');
  await pa.importar();
  assert.strictEqual(index.list('/Meus backup de fotos').length, 3, 'sem duplicar');
  // os arquivos enviados pela unidade não são importados de novo
  assert.deepStrictEqual(index.list('/Imagens').map((n) => n.path).sort(), ['/Imagens/2024', '/Imagens/a.jpg', '/Imagens/solto.txt']);
  console.log('OK: canal criado no celular vira pasta sincronizada');

  // 6) apagado no celular -> some da pasta; renomeado no celular -> pasta renomeada
  tg.canais.get(cel.id).msgs.delete(pdfId);
  await pa.verificarApagados();
  assert.ok(!index.get('/Meus backup de fotos/nota.pdf'));
  tg.canais.get(cel.id).title = 'Backup Celular';
  await pa.detectar();
  assert.ok(index.get('/Backup Celular/praia.jpg'), 'pasta acompanhou o nome do canal');
  console.log('OK: apagar e renomear pelo celular reflete na unidade');

  // 7) cestino: eliminare non tocca Telegram; si sfoglia, si ripristina un file o una cartella, si svuota
  const prima = canalFotos.msgs.size, voci = (d) => ce.lista(d).map((x) => x.nome);
  await req(port, 'DELETE', '/Imagens/2024/c.txt');
  assert.strictEqual(canalFotos.msgs.size, prima); assert.deepStrictEqual([voci('/'), voci('/Imagens'), voci('/Imagens/2024')], [['Imagens'], ['2024'], ['c.txt']]);
  await req(port, 'PUT', '/Imagens/2024/c.txt', Buffer.from('nuovo'));
  assert.strictEqual(ce.ripristina([{ id: ce.lista('/Imagens/2024')[0].id }]), 1);
  assert.strictEqual((await req(port, 'GET', '/Imagens/2024/c (2).txt')).body.toString(), 'CCC', 'non sovrascrive il file nuovo');
  await req(port, 'DELETE', '/Imagens/2024/c (2).txt'); await ce.elimina([{ p: '/Imagens/2024' }]);
  assert.strictEqual(canalFotos.msgs.size, prima, 'eliminato per sempre solo quel file (c.txt nuovo resta)'); assert.strictEqual(ce.info().file, 0);
  await req(port, 'PUT', '/Imagens/bozza.tmp', Buffer.from('x')); await req(port, 'DELETE', '/Imagens/bozza.tmp'); assert.strictEqual(ce.info().file, 0, 'i file provvisori non vanno nel cestino');

  // il Finder elimina una cartella un file alla volta e poi la cartella: stesso risultato
  for (const n of index.fileSotto('/Imagens')) await req(port, 'DELETE', encodeURI(n.path));
  await req(port, 'DELETE', '/Imagens');
  assert.ok(tg.canais.has(canalFotos.id)); await pa.detectar(); await ce.adotta(); await ce.scaduti(); await pa.importar();
  assert.ok(!index.get('/Imagens'), 'non torna da sola'); assert.strictEqual(ce.info().cartelle, 1);
  // ricreare una cartella con lo stesso nome non riporta i file eliminati
  await req(port, 'MKCOL', '/Imagens'); await pa.processarPendentes(); await pa.importar(); assert.strictEqual(index.list('/Imagens').length, 0); await req(port, 'DELETE', '/Imagens');
  ce.ripristina([{ p: '/Imagens' }]); await pa.processarPendentes(); await pa.importar();
  assert.strictEqual((await req(port, 'GET', '/Imagens/a.jpg')).body.toString(), 'AAAA'); assert.ok(index.get('/Imagens/2024/c.txt') && index.get('/Imagens/solto.txt')); assert.strictEqual(ce.info().file + ce.info().cartelle, 0);
  console.log('OK: cestino: sfoglia, ripristina file e cartelle, elimina una voce');

  // un file spostato altrove usa ancora i dati del canale: svuotando non si perde
  const nodo = index.get('/Imagens/a.jpg'); index.putFile('/copia.jpg', { size: nodo.size, parts: nodo.parts });
  await req(port, 'DELETE', '/Imagens'); await ce.svuota();
  assert.ok(tg.canais.has(canalFotos.id)); assert.strictEqual((await req(port, 'GET', '/copia.jpg')).body.toString(), 'AAAA'); assert.strictEqual(ce.info().file, 0);
  // dopo 30 giorni si elimina tutto da solo, canale compreso
  await req(port, 'DELETE', '/copia.jpg');
  await ce.scaduti(Date.now() + 29 * 864e5); assert.ok(tg.canais.has(canalFotos.id)); assert.strictEqual(ce.info().file, 1);
  await ce.scaduti(Date.now() + 31 * 864e5); assert.ok(!tg.canais.has(canalFotos.id)); assert.strictEqual(ce.info().file + ce.info().cartelle, 0);
  console.log('OK: cestino: svuota e scadenza dopo 30 giorni, senza perdere file ancora in uso');

  // cartelle tolte dalle versioni precedenti: entrano nel cestino con i file del canale
  const vecchio = tg.novoCanal('Vecchia'); tg.postar(vecchio, 'uno.txt', Buffer.from('1')); await pa.detectar(); await pa.importar();
  Object.assign(pa.entrada('/Vecchia'), { off: true }); index.remove('/Vecchia');
  await ce.adotta(); assert.deepStrictEqual(voci('/Vecchia'), ['uno.txt']); await ce.adotta(); assert.strictEqual(ce.info().file, 1);
  // una versione vecchia ha perso l'elenco: al prossimo avvio si ritrova
  index.meta.cestino = {}; ce._letti.clear(); await ce.adotta(); assert.deepStrictEqual(voci('/Vecchia'), ['uno.txt']);
  ce.ripristina([{ p: '/Vecchia' }]); await pa.importar(); assert.strictEqual((await req(port, 'GET', '/Vecchia/uno.txt')).body.toString(), '1'); assert.strictEqual(index.list('/Vecchia').length, 1);
  await req(port, 'DELETE', '/Vecchia');
  // Telegram fa aspettare: lo si dice, e l'eliminazione avviene da sola dopo
  const vera = tg.eliminaCanale; tg.eliminaCanale = async () => { throw Object.assign(new Error('attendi'), { errorMessage: 'FLOOD', seconds: 300 }); };
  assert.deepStrictEqual(await ce.svuota(), { file: 1, cartelle: 0, attesa: 5 }); assert.strictEqual(ce.lista('/')[0].inEliminazione, true); tg.eliminaCanale = vera;
  await ce.scaduti(Date.now() + 200e3); assert.ok(tg.canais.has(vecchio.id)); await ce.scaduti(Date.now() + 320e3); assert.ok(!tg.canais.has(vecchio.id)); assert.strictEqual(ce.info().cartelle, 0); await pa.detectar();
  console.log('OK: cestino: adotta le cartelle eliminate con le versioni precedenti');

  // 8) canal apagado no Telegram -> pasta sai da unidade
  tg.canais.delete(cel.id);
  await pa.detectar();
  assert.ok(!index.get('/Backup Celular'));
  console.log('OK: canal apagado no Telegram some da unidade');

  // 9) outro computador: as pastas vão junto na mesclagem
  const base = { rev: 1, nodes: [], meta: {} };
  const local = index.toJSON();
  const r = mesclarIndices(base, { rev: 1, nodes: [], meta: {} }, local);
  assert.ok(Object.values(r.json.meta.pastas).some((e) => e.title === 'Imagens'));
  console.log('OK: pastas-canal vão para os outros computadores');

  await srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('TUDO OK');
  process.exit(0);
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
