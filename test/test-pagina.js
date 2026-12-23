'use strict';
// Página do T-Disk Server (motor falso): acesso, comandos e download. node test/test-pagina.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { IndexStore } = require('../src/index-store');
const { DriveServer } = require('../src/webdav');
const { Pagina } = require('../server/pagina');
const { Relatorios } = require('../server/relatorios');

const DEMO = !!process.env.PAGINA_DEMO; // deixa no ar com dados de exemplo (para olhar no navegador)
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tdisk-pag-'));
  const index = new IndexStore(path.join(tmp, 'i.json'));
  const dado = Buffer.from('conteudo do backup');
  const server = new DriveServer({ index, token: 'tok', log: () => {}, storage: { async *readRange(p, s, e) { yield dado.subarray(s, e + 1); } } });
  await server.listen(0);
  index.mkdirp('/Proxmox/dump');
  const nome = 'vzdump-qemu-111-2026_12_23-02_13_04.vma.zst';
  index.putFile(`/Proxmox/dump/${nome}`, { size: dado.length, parts: [{ msgId: 1, size: dado.length }] });
  if (DEMO) for (const [n, s] of [['vzdump-qemu-111-2026_12_16-02_13_04.vma.zst', 18.6e9], ['vzdump-lxc-107-2026_12_23-02_09_04.tar.zst', 7.4e9]]) index.putFile(`/Proxmox/dump/${n}`, { size: s, parts: [] });
  let chamou = null;
  const engine = {
    index, server, token: 'tok', status: 'conectado', config: {}, log: () => {},
    nomeDispositivo: () => 'T-Disk Server', setNomeDispositivo: async (n) => { chamou = ['nome', n]; }, ligarCifra: async (s) => { chamou = ['cifra', s]; }, logout: async () => { chamou = ['logout']; },
    state: () => ({ status: 'conectado', user: { name: 'Prova' }, stats: { files: 12, bytes: 45e9 }, activity: DEMO ? [{ type: 'enviando', name: nome, done: 6.2e9, total: 18.7e9, started: Date.now() - 1500e3 }] : [], cifra: { ligado: false, existe: false, desbloqueada: false }, log: ['[10:00:00] Proxmox: esempio'] }),
  };
  const config = {};
  const pag = new Pagina({ engine, config, salvarConfig: () => {}, token: 'segredo', versao: '0', unidade: {} });
  const porta = await pag.listen(DEMO ? 18093 : 0, '127.0.0.1');
  const base = `http://127.0.0.1:${porta}`;
  let cookie = '';
  const api = async (acao, corpo, h) => { const r = await fetch(`${base}/api/${acao}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie, ...h }, body: JSON.stringify(corpo || {}) }); const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0]; return { http: r.status, ...(await r.json()) }; };

  for (const a of ['stato', 'convite', 'cifra-liga', 'disconnetti']) assert.strictEqual((await api(a)).http, 401, `${a} sem senha`);
  assert.strictEqual((await fetch(`${base}/scarica?p=/Proxmox/dump/${nome}`)).status, 401);
  assert.strictEqual((await fetch(`${base}/..%2fsrc/chave-api.dat`)).status, 404);
  assert.strictEqual((await api('entrar', { codigo: 'x', nova: 'senha-longa' })).ok, false, 'código inventado');
  const { codigo } = (await api('convite', {}, { Authorization: 'Bearer segredo' })).data;
  assert.strictEqual((await api('entrar', { codigo, nova: 'curta' })).ok, false);
  assert.strictEqual((await api('entrar', { codigo, nova: 'senha-longa' })).ok, true);
  assert.ok(!JSON.stringify(config).includes('senha-longa'), 'a senha não fica gravada');
  assert.strictEqual((await api('entrar', { codigo, nova: 'outra-senha' })).ok, false, 'o código só vale uma vez');
  console.log('OK: sem senha não entra; código de uso único');

  const s = (await api('stato')).data;
  assert.deepStrictEqual([s.backups[s.backups.length - 1].id, s.arquivos], [111, 12]);
  assert.ok(!JSON.stringify(s).includes('segredo') && !JSON.stringify(s).includes('"tok"'), 'o estado não mostra os tokens');
  assert.strictEqual((await api('convite')).http, 403, 'só a linha de comando cria códigos');
  assert.strictEqual((await api('dispositivo', { nome: 'X' }, { Origin: 'http://malvado.example' })).http, 403);
  assert.strictEqual(chamou, null);
  await api('dispositivo', { nome: 'Casa' }); assert.deepStrictEqual(chamou, ['nome', 'Casa']);
  assert.strictEqual(await (await fetch(`${base}/scarica?p=${encodeURIComponent('/Proxmox/dump/' + nome)}`, { headers: { cookie } })).text(), dado.toString());
  assert.strictEqual((await api('constructor')).http, 404);
  console.log('OK: estado, opções e download');

  // computador da rede: só entra pelo próprio IP e só na própria pasta
  config.acessos = server.acessos;
  assert.strictEqual((await api('accesso', { nome: 'immich', ip: '127.0.0.1' })).http, 403, 'só pela linha de comando');
  const ac = (await api('accesso', { nome: 'immich', ip: '127.0.0.1' }, { Authorization: 'Bearer segredo' })).data;
  const dav = async (metodo, p, h) => (await fetch(`http://127.0.0.1:${server.port}${p}`, { method: metodo, headers: { Authorization: `Bearer ${ac.token}`, ...h } })).status;
  assert.strictEqual(await dav('MKCOL', '/Backup/immich/repo'), 201);
  assert.strictEqual(await dav('PROPFIND', '/Backup/immich', { Depth: '1' }), 207);
  for (const [m, p, h] of [['GET', `/Proxmox/dump/${nome}`], ['DELETE', '/Proxmox'], ['PROPFIND', '/'], ['PROPFIND', '/Backup/immich-altro'], ['PUT', '/Backup/immich/../../x'], ['PUT', '/Backup/immich/%2e%2e/%2e%2e/x'], ['MOVE', '/Backup/immich/repo', { Destination: '/Proxmox/repo' }], ['COPY', `/Proxmox/dump/${nome}`, { Destination: '/Backup/immich/x' }]]) assert.strictEqual(await dav(m, p, h), 403, `${m} ${p}`);
  server.acessos[0].ip = '192.168.1.9';
  assert.strictEqual(await dav('PROPFIND', '/Backup/immich'), 401, 'outro IP');
  console.log('OK: acesso limitado à pasta e ao IP');

  // relatório do backup: aviso único quando falha ou para
  const avisos = [], rel = new Relatorios({ engine, avisar: (m) => { avisos.push(m); } });
  let rj = { ok: false, fim: 1, mensagem: 'sem espaço' };
  server.storage.readRange = async function* () { yield Buffer.from(JSON.stringify(rj)); };
  const grava = (mtime) => { const n = Buffer.byteLength(JSON.stringify(rj)); index.putFile('/Backup/immich/stato.json', { size: n, parts: [{ msgId: 9, size: n }], mtime }); };
  grava(1000); await rel.verificar(2000); await rel.verificar(3000);
  assert.ok(avisos.length === 1 && avisos[0].includes('sem espaço'));
  rj = { ok: true, fim: 2, arquivos: 3 }; grava(5000); await rel.verificar(6000); assert.strictEqual(avisos.length, 1); assert.strictEqual(rel.estado()[0].ok, true);
  await rel.verificar(5000 + 4 * 24 * 3600e3); await rel.verificar(5000 + 5 * 24 * 3600e3); assert.strictEqual(avisos.length, 2);
  console.log('OK: aviso quando um backup falha ou para');

  const antigo = cookie;
  assert.strictEqual((await api('senha-pagina', { atual: 'errada', nova: 'nova-senha-1' })).ok, false);
  assert.strictEqual((await api('senha-pagina', { atual: 'senha-longa', nova: 'nova-senha-1' })).ok, true);
  const novo = cookie; cookie = antigo;
  assert.strictEqual((await api('stato')).http, 401, 'trocar a senha derruba as outras sessões'); cookie = novo;
  if (DEMO) { console.log('demo', base, 'nova-senha-1'); return; }
  for (let i = 0; i < 5; i++) await api('entrar', { senha: 'chute' });
  assert.strictEqual((await api('entrar', { senha: 'nova-senha-1' })).ok, false, 'espera depois de 5 erros');
  console.log('OK: senha da página e limite de tentativas\nTUDO OK');
  process.exit(0);
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
