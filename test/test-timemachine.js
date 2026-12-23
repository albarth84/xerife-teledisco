'use strict';
// Mac: imagem do Time Machine dentro da unidade (montagem real, Telegram falso). Não registra no Time Machine
// (isso pede a senha do Mac): testa criar, montar, gravar, desmontar e montar de novo.
// Uso: node test/test-timemachine.js
if (process.platform !== 'darwin') { console.log('PULADO: Time Machine só existe no Mac'); process.exit(0); }
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFile } = require('child_process');
const { IndexStore } = require('../src/index-store');
const { DriveServer } = require('../src/webdav');
const { Mounter } = require('../src/mount');
const { TimeMachine } = require('../src/timemachine-mac');

class FakeStorage {
  constructor(dir) { this.dir = dir; this.n = 1; this.uploads = 0; fs.mkdirSync(dir, { recursive: true }); }
  novoEnvio() { const ch = []; return { escrever: async (b) => { ch.push(Buffer.from(b)); }, concluir: async () => { const id = this.n++; const d = Buffer.concat(ch); fs.writeFileSync(path.join(this.dir, String(id)), d); this.uploads++; return { msgId: id, size: d.length }; }, cancelar() {} }; }
  async deleteMessages(ids) { for (const id of ids) fs.rmSync(path.join(this.dir, String(id)), { force: true }); }
  async *readRange(pt, s, e) { const fd = fs.openSync(path.join(this.dir, String(pt.msgId)), 'r'); try { let pos = s; while (pos <= e) { const len = Math.min(1 << 20, e - pos + 1); const b = Buffer.alloc(len); const r = fs.readSync(fd, b, 0, len, pos); if (!r) break; yield b.subarray(0, r); pos += r; } } finally { fs.closeSync(fd); } }
}
// nunca tocar a unidade com chamadas síncronas: este processo é o servidor dela
const sh = (c, a) => new Promise((ok, falha) => execFile(c, a, (e, so, se) => (e ? falha(new Error(se || e.message)) : ok(String(so)))));

(async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tdisk-tm-'));
  const index = new IndexStore(path.join(base, 'indice.json'));
  const storage = new FakeStorage(path.join(base, 'tg'));
  const server = new DriveServer({ index, storage, token: 'tok', log: () => {} });
  const port = await server.listen(0);
  const mounter = new Mounter({ rclonePath: path.join(__dirname, '..', 'vendor', 'rclone'), cacheDir: path.join(base, 'cache'), log: () => {} });
  const alvo = path.join(base, 'unidade');
  // a unidade como o usuário usa (FUSE com envio direto, se o FUSE-T estiver instalado); a pasta Time Machine ganha montagem NFS própria
  await mounter.mount({ letter: alvo, port, token: 'tok', cacheSizeGB: 2 });
  console.log('unidade no modo', mounter.mode);
  const config = {};
  const tm = new TimeMachine({ unidade: () => mounter.letter, servidor: () => ({ port, token: 'tok' }), rclonePath: mounter.rclonePath, dirDados: path.join(base, 'dados'), config, saveConfig: () => {}, log: () => {} });
  try {
    const img = await tm.criarImagem(50);
    assert.ok((await sh('/bin/ls', [path.join(alvo, 'Time Machine')])).includes('.sparsebundle'), 'a imagem não apareceu na pasta Time Machine da unidade');
    const vol = await tm.anexar();
    const info = await sh('/usr/sbin/diskutil', ['info', vol]);
    assert.ok(/APFS/.test(info), 'a imagem não é APFS');
    console.log('OK: imagem APFS criada e montada em', vol);
    await sh('/bin/dd', ['if=/dev/urandom', `of=${vol}/dados.bin`, 'bs=1m', 'count=50']);
    await tm.desanexar();
    assert.strictEqual(tm.volume, null);
    assert.ok(!(await sh('/sbin/mount', [])).includes(vol), 'a imagem continuou montada');
    console.log('OK: gravou 50 MB e desmontou');
    assert.ok(await tm.anexar(), 'não montou de novo');
    assert.ok((await sh('/bin/ls', [tm.volume])).includes('dados.bin'), 'os dados sumiram');
    await tm.desanexar();
    console.log('OK: montou de novo e os dados continuam lá');
    // o rclone envia em segundo plano (write-back): espera os pedaços da imagem chegarem
    for (let i = 0; i < 120 && !storage.uploads; i++) await new Promise((r) => setTimeout(r, 500));
    assert.ok(storage.uploads > 0 && index.get('/Time Machine'), 'nada foi enviado para o Telegram');
    console.log(`OK: ${storage.uploads} mensagens enviadas ao Telegram falso`);

    // o rclone da pasta morre com a imagem montada (app fechado à força): não pode travar o app nem a pasta
    await tm.anexar();
    let maiorAtraso = 0, ultimo = Date.now();
    const relogio = setInterval(() => { maiorAtraso = Math.max(maiorAtraso, Date.now() - ultimo - 200); ultimo = Date.now(); }, 200);
    tm.montagem.proc.kill('SIGKILL');
    for (let i = 0; i < 240 && (tm.volume || (await sh('/sbin/mount', [])).includes(tm.ponto)); i++) await new Promise((r) => setTimeout(r, 500));
    clearInterval(relogio);
    assert.strictEqual(tm.volume, null, 'a imagem continuou montada depois que o rclone morreu');
    assert.ok(!(await sh('/sbin/mount', [])).includes(tm.ponto), 'a pasta do Time Machine ficou presa');
    assert.ok(maiorAtraso < 2000, `o app travou ${maiorAtraso} ms`);
    assert.ok(await tm.anexar(), 'não montou de novo depois da queda');
    await tm.desanexar();
    console.log(`OK: queda do rclone solta a imagem e a pasta sem travar o app (atraso máximo ${maiorAtraso} ms)`);
  } finally {
    await tm.desanexar().catch(() => {});
    await mounter.unmount();
    await server.close();
  }
  console.log('\nTODOS OS TESTES PASSARAM');
  process.exit(0);
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
