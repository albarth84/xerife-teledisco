'use strict';
// Motor dos apps nativos: protocolo, segredos (com os da versão Electron) e saída. node test/test-nucleo.js
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { Config, abrirElectron } = require('../nativo/segredos');
const { lerCache, perEsplora, mudados, Nuvem } = require('../src/nuvem');

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tdisk-nuc-')), arq = path.join(tmp, 'config.json');
  // como o Electron cifra
  const c = crypto.createCipheriv('aes-128-cbc', crypto.pbkdf2Sync('senha-keychain', 'saltysalt', 1003, 16, 'sha1'), Buffer.alloc(16, ' '));
  const mac = Buffer.concat([Buffer.from('v10'), c.update('SESSAO'), c.final()]).toString('base64');
  assert.strictEqual(abrirElectron(mac, 'senha-keychain', 'darwin'), 'SESSAO');
  const k = crypto.randomBytes(32), iv = crypto.randomBytes(12), g = crypto.createCipheriv('aes-256-gcm', k, iv), d = Buffer.concat([g.update('SESSAO W'), g.final()]);
  const win = Buffer.concat([Buffer.from('v10'), iv, d, g.getAuthTag()]).toString('base64');
  assert.strictEqual(abrirElectron(win, k.toString('base64'), 'win32'), 'SESSAO W');
  const chave = crypto.randomBytes(32).toString('base64'), antiga = process.platform === 'darwin' ? 'senha-keychain' : k.toString('base64'), velho = process.platform === 'darwin' ? mac : win, sessao = process.platform === 'darwin' ? 'SESSAO' : 'SESSAO W';
  fs.writeFileSync(arq, JSON.stringify({ sessionEnc: velho, idioma: 'it' }));
  let f = new Config(tmp, { chave, antiga }); assert.strictEqual(f.precisaChaveAntiga(), true);
  const cfg = f.ler(); assert.deepStrictEqual([cfg.session, cfg.idioma], [sessao, 'it']); f.salvar(cfg);
  let raw = JSON.parse(fs.readFileSync(arq)); assert.strictEqual(raw.sessionEnc, velho, 'a versão antiga continua podendo ler'); assert.ok(raw.sessionEnc2 && !raw.session);
  f = new Config(tmp, { chave }); assert.strictEqual(f.precisaChaveAntiga(), false); assert.strictEqual(f.ler().session, sessao);
  f = new Config(tmp, { chave: crypto.randomBytes(32).toString('base64') }); const x = f.ler(); f.salvar(x); assert.strictEqual(JSON.parse(fs.readFileSync(arq)).sessionEnc2, raw.sessionEnc2, 'chave errada não apaga o login');
  console.log('OK: segredos novos e da versão Electron');

  const meta = path.join(tmp, 'c', 'vfsMeta', 'm1', 'Foto'); fs.mkdirSync(meta, { recursive: true });
  for (const [n, j] of [['inteiro.jpg', { Size: 10, Rs: [{ Pos: 0, Size: 10 }] }], ['parte.jpg', { Size: 10, Rs: [{ Pos: 0, Size: 5 }] }], ['novo.jpg', { Size: 10, Rs: [{ Pos: 0, Size: 10 }], Dirty: true }]]) fs.writeFileSync(path.join(meta, n), JSON.stringify(j));
  assert.deepStrictEqual(await lerCache(path.join(tmp, 'c')), { locais: ['Foto/inteiro.jpg'], enviando: ['Foto/novo.jpg'], coda: [{ p: 'Foto/novo.jpg', s: 10 }] });
  const e1 = { ponto: 'T', locais: ['Foto/a.jpg'], enviando: ['b.txt'] }, e2 = { ponto: 'T', locais: ['Foto/a.jpg', 'b.txt'], enviando: ['c.txt'] };
  assert.strictEqual(perEsplora(e1), 'T:\\\nL Foto\\a.jpg\nE b.txt\n'); assert.strictEqual(perEsplora({ ponto: null, locais: [], enviando: [] }), '');
  assert.deepStrictEqual(mudados(e1, e2).sort(), ['b.txt', 'c.txt']);
  // envio direto: o cache antigo não conta, vale o que está sendo enviado agora
  const avisos = [], nv = new Nuvem({ engine: { mounter: { letter: 'T', cacheDir: path.join(tmp, 'c'), diretto: true }, _atividadeVisivel: () => [{ type: 'enviando', p: '/Foto/x.jpg' }, { type: 'baixando', p: '/y' }] }, arq: path.join(tmp, 'nuvem.json'), esplora: path.join(tmp, 'simboli.txt'), aoMudar: (x) => avisos.push(x) });
  await nv.atualizar(); nv.engine._atividadeVisivel = () => []; await nv.atualizar();
  assert.deepStrictEqual(avisos[1], { raiz: 'T:\\', caminhos: ['Foto\\x.jpg'] }); assert.strictEqual(fs.readFileSync(path.join(tmp, 'simboli.txt'), 'utf8'), 'T:\\\n');
  console.log('OK: situação dos arquivos (nuvem, local, enviando)');

  const dados = path.join(tmp, 'dados'), p = spawn(process.execPath, [path.join(__dirname, '..', 'nativo', 'nucleo.js')], { stdio: ['pipe', 'pipe', 'inherit'] });
  const esperas = new Map(), eventos = []; let resto = '', n = 0;
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (s) => { const l = (resto + s).split('\n'); resto = l.pop(); for (const y of l) { const m = JSON.parse(y); if (m.id) { esperas.get(m.id)(m); } else if (m.ev) eventos.push(m); else if (m.pede) p.stdin.write(JSON.stringify({ resposta: m.pede, data: ['/tmp/escolhida'] }) + '\n'); } });
  const chama = (m, ...a) => new Promise((ok) => { const id = ++n; esperas.set(id, ok); p.stdin.write(JSON.stringify({ id, m, a }) + '\n'); });
  assert.strictEqual((await chama('estado')).ok, false, 'antes do inicio nada funciona');
  const ini = await chama('inicio', { dados, vendor: path.join(__dirname, '..', 'vendor'), chave, idioma: 'it-IT', dev: true }); assert.ok(ini.ok && ini.data.versao);
  const e = (await chama('estado')).data; assert.strictEqual(e.status, 'desconectado'); assert.strictEqual(e.idioma, 'it');
  assert.ok(eventos.some((v) => v.ev === 'idioma' && v.data.textos['enviando']));
  assert.strictEqual((await chama('constructor')).ok, false);
  assert.ok((await chama('salvarOpcoes', { idioma: 'en', autoMount: false })).ok); const op = (await chama('opcoes')).data; assert.deepStrictEqual([op.idioma, op.autoMount], ['en', false]);
  if (process.platform === 'darwin') assert.strictEqual((await chama('pontoMontagem')).data, '/tmp/escolhida');
  await chama('bkAdicionar'); assert.deepStrictEqual((await chama('estado')).data.backup.pastas, ['/tmp/escolhida']);
  const saiu = new Promise((ok) => p.on('exit', ok)); p.stdin.end(); assert.strictEqual(await saiu, 0, 'sai sozinho quando o app fecha');
  console.log('OK: protocolo, janelas e saída junto com o app\nTUDO OK');
  fs.rmSync(tmp, { recursive: true, force: true });
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
