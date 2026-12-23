'use strict';
// Backup do computador com o restic de verdade e Telegram falso. node test/test-backup.js
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { IndexStore } = require('../src/index-store');
const { DriveServer } = require('../src/webdav');
const { Backup } = require('../src/backup');

const WIN = process.platform === 'win32', exe = WIN ? '.exe' : '';
const vendor = (n) => path.join(__dirname, '..', 'vendor', n + exe);
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'td bk ')); // com espaço no caminho
  const msgs = new Map(); let id = 1, lento = 0, quebrado = false, enviados = 0;
  const storage = {
    novoEnvio() { const c = []; return { async escrever(b) { if (quebrado) throw new Error('sem rede'); if (lento) await espera(lento); enviados += b.length; c.push(Buffer.from(b)); }, async concluir() { const d = Buffer.concat(c); msgs.set(id, d); return { msgId: id++, size: d.length }; }, cancelar() {} }; },
    async deleteMessages(ids) { for (const i of ids) msgs.delete(i); }, async *readRange(p, s, e) { yield msgs.get(p.msgId).subarray(s, e + 1); },
  };
  const index = new IndexStore(path.join(base, 'i.json'));
  const server = new DriveServer({ index, storage, token: 'tok', log: () => {} }); await server.listen(0);
  const engine = { index, server, token: 'tok', status: 'conectado', mounter: { letter: WIN ? 'T' : '/Volumes/x' } };
  const avisos = [], config = {};
  const novo = (cfg) => new Backup({ engine, resticPath: vendor('restic'), rclonePath: vendor('rclone'), dirDados: path.join(base, 'dados'), config: cfg, saveConfig: () => {}, avisar: (m) => avisos.push(m) });
  const bk = novo(config);
  const docs = path.join(base, 'Meus Documentos'), foto = path.join(docs, 'foto [1] è.bin');
  fs.mkdirSync(path.join(docs, 'Sub'), { recursive: true });
  fs.writeFileSync(foto, crypto.randomBytes(3e6)); fs.writeFileSync(path.join(docs, 'foto 1 è.bin'), 'outro'); fs.writeFileSync(path.join(docs, 'Sub', 'conta.txt'), 'versão 1');
  const original = fs.readFileSync(foto);

  await assert.rejects(bk.fazer()); await assert.rejects(bk.definirSenha('curta'));
  assert.deepStrictEqual(await bk.definirSenha('senha-do-backup', 'Mac di Prova'), { existia: false });
  assert.throws(() => bk.adicionarPastas([WIN ? 'T:\\x' : '/Volumes/x/y'])); assert.throws(() => bk.adicionarPastas([WIN ? 'C:\\' : '/'])); bk.adicionarPastas([docs]);
  let u = await bk.fazer();
  assert.ok(u.ok && u.arquivos === 3, JSON.stringify(u));
  assert.ok(![...msgs.values()].some((d) => d.includes('versão 1') || d.includes('conta.txt')), 'no Telegram vai tudo cifrado');
  fs.writeFileSync(path.join(docs, 'Sub', 'conta.txt'), 'versão 2'); enviados = 0;
  u = await bk.fazer(); assert.ok(u.ok && enviados < 1e5, `reenviou ${enviados} bytes`);
  console.log('OK: backup cifrado e só o que mudou');

  const vs = await bk.versoes();
  assert.ok(vs.length >= 1 && vs[0].arquivos === 3);
  const raiz = vs[0].pastas[0].replace(/^([A-Za-z]):/, '/$1').replace(/\\/g, '/');
  const itens = await bk.listar(vs[0].id, raiz);
  assert.deepStrictEqual(itens.map((x) => x.nome), ['Sub', 'foto [1] è.bin', 'foto 1 è.bin']);
  const achou = await bk.buscar(vs[0].id, 'FOTO ['); assert.deepStrictEqual([achou.total >= 1, achou.itens.some((x) => x.nome === 'foto [1] è.bin')], [true, true]);
  const previa = await bk.extrairPrevia(vs[0].id, `${raiz}/foto [1] è.bin`); assert.ok(fs.readFileSync(previa).equals(original)); await bk.limparPrevia(); assert.ok(!fs.existsSync(previa));
  const dest = path.join(base, 'Ripristino'); fs.mkdirSync(dest);
  let r = await bk.restaurar(vs[0].id, raiz, ['foto [1] è.bin', 'Sub'], dest);
  assert.ok(fs.readFileSync(path.join(dest, 'foto [1] è.bin')).equals(original), 'arquivo restaurado idêntico');
  assert.strictEqual(fs.readFileSync(path.join(dest, 'Sub', 'conta.txt'), 'utf8'), 'versão 2');
  if (!WIN) assert.ok(!fs.existsSync(path.join(dest, 'foto 1 è.bin')), 'só o que foi escolhido');
  fs.writeFileSync(path.join(dest, 'Sub', 'conta.txt'), 'meu'); await bk.restaurar(vs[0].id, raiz, ['Sub'], dest);
  assert.strictEqual(fs.readFileSync(path.join(dest, 'Sub', 'conta.txt'), 'utf8'), 'meu', 'não sobrescreve');
  // posizione originale: il file cambiato si può sostituire o tenere accanto a quello del backup
  assert.strictEqual(path.resolve(bk.origine(raiz)), path.resolve(docs));
  fs.writeFileSync(foto, 'rovinato'); fs.rmSync(path.join(docs, 'foto 1 è.bin'));
  assert.deepStrictEqual(bk.esistenti(['foto [1] è.bin', 'foto 1 è.bin'], docs), ['foto [1] è.bin']);
  await bk.restaurar(vs[0].id, raiz, ['foto [1] è.bin', 'foto 1 è.bin'], bk.origine(raiz), 'entrambi');
  assert.strictEqual(fs.readFileSync(foto, 'utf8'), 'rovinato'); const accanto = fs.readdirSync(docs).filter((n) => /^foto \[1\] è \(\d{4}-.*\)\.bin$/.test(n.normalize('NFC'))); assert.strictEqual(accanto.length, 1);
  assert.ok(fs.readFileSync(path.join(docs, accanto[0])).equals(original)); assert.strictEqual(fs.readFileSync(path.join(docs, 'foto 1 è.bin'), 'utf8'), 'outro'); assert.ok(!fs.readdirSync(docs).some((n) => n.startsWith('.t-disk')));
  await bk.restaurar(vs[0].id, raiz, ['foto [1] è.bin'], bk.origine(raiz), 'sostituisci'); assert.ok(fs.readFileSync(foto).equals(original)); fs.rmSync(path.join(docs, accanto[0]));
  console.log('OK: versões, navegação e restauração');

  // reinstalou o app: a mesma senha reabre, outra não
  const outro = novo({}); await assert.rejects(outro.definirSenha('senha-diferente', 'Mac di Prova'), /assword/);
  assert.deepStrictEqual(await outro.definirSenha('senha-do-backup', 'Mac di Prova'), { existia: true });
  assert.strictEqual((await outro.versoes()).length, vs.length);
  console.log('OK: reabre o backup depois de reinstalar');

  // parar no meio e continuar
  fs.writeFileSync(path.join(docs, 'grande.bin'), crypto.randomBytes(150e6)); lento = 60;
  const p = bk.fazer(); await espera(4000); await assert.rejects(bk.fazer()); assert.strictEqual(bk.estado().emCurso, 'backup');
  assert.ok((await bk.versoes()).length); assert.ok(bk.restic.proc, 'consultar as versões não pode soltar o backup'); await bk.parar(); u = await p;
  assert.ok(!u.ok && u.interrotto && !avisos.length); lento = 0;
  u = await bk.fazer(); assert.ok(u.ok, u.mensagem);
  // sem rede: falha com aviso único e tenta de novo depois de 1 hora
  fs.writeFileSync(path.join(docs, 'novo.bin'), crypto.randomBytes(2e6)); const go = storage.novoEnvio; storage.novoEnvio = () => { throw new Error('sem rede'); };
  const f = bk.fazer(); setTimeout(() => bk.restic.proc && bk.restic.proc.kill('SIGKILL'), 5000); u = await f;
  assert.ok(!u.ok && !u.interrotto); assert.strictEqual(avisos.length, 1); storage.novoEnvio = go; void quebrado;
  bk.configurar({ attivo: true, giorni: [0, 1, 2, 3, 4, 5, 6], ora: 13, tieni: [7, 5, 12], nuvola: true });
  assert.strictEqual(bk._devido(), false, 'ligar não dispara na hora'); assert.strictEqual(bk._devido(bk._proximo() + 1000), true);
  u = await bk.fazer(); assert.ok(u.ok, u.mensagem); assert.strictEqual(bk._devido(), false);
  console.log('OK: parar, continuar, falha e programação\nTUDO OK');
  await server.close(); fs.rmSync(base, { recursive: true, force: true }); process.exit(0);
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
