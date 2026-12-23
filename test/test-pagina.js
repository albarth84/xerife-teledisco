'use strict';
// Página do T-Disk Server (motor falso): acesso, comandos e download. node test/test-pagina.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { IndexStore } = require('../src/index-store');
const { DriveServer } = require('../src/webdav');
const { Pagina } = require('../server/pagina');
const { CopiaProxmox } = require('../server/copia-proxmox');

const DEMO = !!process.env.PAGINA_DEMO; // deixa no ar com dados de exemplo (para olhar no navegador)
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tdisk-pag-'));
  const index = new IndexStore(path.join(tmp, 'i.json'));
  const dado = Buffer.from('conteudo do backup');
  const server = new DriveServer({ index, token: 'tok', log: () => {}, storage: { async *readRange(p, s, e) { yield dado.subarray(s, e + 1); } } });
  await server.listen(0);
  index.mkdirp('/Proxmox');
  const nome = 'vzdump-qemu-111-2026_12_23-02_13_04.vma.zst';
  index.putFile(`/Proxmox/${nome}`, { size: dado.length, parts: [{ msgId: 1, size: dado.length }] });
  fs.writeFileSync(path.join(tmp, `${nome}.notes`), 'immich-111');
  if (DEMO) for (const [n, s] of [['vzdump-qemu-111-2026_12_16-02_13_04.vma.zst', 18.6e9], ['vzdump-lxc-107-2026_12_23-02_09_04.tar.zst', 7.4e9]]) index.putFile(`/Proxmox/${n}`, { size: s, parts: [] });
  let chamou = null;
  const engine = {
    index, server, token: 'tok', status: 'conectado', config: {}, log: () => {},
    nomeDispositivo: () => 'T-Disk Server', setNomeDispositivo: async (n) => { chamou = ['nome', n]; }, ligarCifra: async (s) => { chamou = ['cifra', s]; }, logout: async () => { chamou = ['logout']; },
    state: () => ({ status: 'conectado', user: { name: 'Prova' }, stats: { files: 12, bytes: 45e9 }, activity: DEMO ? [{ type: 'enviando', name: nome, done: 6.2e9, total: 18.7e9, started: Date.now() - 1500e3 }] : [], cifra: { ligado: false, existe: false, desbloqueada: false }, log: ['[10:00:00] Proxmox: esempio'] }),
  };
  let est = {};
  const copia = new CopiaProxmox({ engine, origem: tmp, destino: '/Proxmox', manter: 4, dias: [0], hora: 6, lerEstado: () => est, salvarEstado: (e) => { est = e; } });
  if (DEMO) { copia.rodando = true; copia.progresso = { feitos: 5, total: 9 }; }
  const config = {};
  const pag = new Pagina({ engine, copia, config, salvarConfig: () => {}, token: 'segredo', versao: '0', unidade: {} });
  const porta = await pag.listen(DEMO ? 18093 : 0, '127.0.0.1');
  const base = `http://127.0.0.1:${porta}`;
  let cookie = '';
  const api = async (acao, corpo, h) => { const r = await fetch(`${base}/api/${acao}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie, ...h }, body: JSON.stringify(corpo || {}) }); const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0]; return { http: r.status, ...(await r.json()) }; };

  for (const a of ['stato', 'convite', 'copia-avvia', 'disconnetti']) assert.strictEqual((await api(a)).http, 401, `${a} sem senha`);
  assert.strictEqual((await fetch(`${base}/scarica?p=/Proxmox/${nome}`)).status, 401);
  assert.strictEqual((await fetch(`${base}/..%2fsrc/chave-api.dat`)).status, 404);
  assert.strictEqual((await api('entrar', { codigo: 'x', nova: 'senha-longa' })).ok, false, 'código inventado');
  const { codigo } = (await api('convite', {}, { Authorization: 'Bearer segredo' })).data;
  assert.strictEqual((await api('entrar', { codigo, nova: 'curta' })).ok, false);
  assert.strictEqual((await api('entrar', { codigo, nova: 'senha-longa' })).ok, true);
  assert.ok(!JSON.stringify(config).includes('senha-longa'), 'a senha não fica gravada');
  assert.strictEqual((await api('entrar', { codigo, nova: 'outra-senha' })).ok, false, 'o código só vale uma vez');
  console.log('OK: sem senha não entra; código de uso único');

  const s = (await api('stato')).data;
  assert.deepStrictEqual([s.proxmox.backups.find((b) => b.nome === nome).maquina, s.arquivos], ['immich', 12]);
  assert.ok(!JSON.stringify(s).includes('segredo') && !JSON.stringify(s).includes('"tok"'), 'o estado não mostra os tokens');
  assert.strictEqual((await api('convite')).http, 403, 'só a linha de comando cria códigos');
  assert.strictEqual((await api('dispositivo', { nome: 'X' }, { Origin: 'http://malvado.example' })).http, 403);
  assert.strictEqual(chamou, null);
  await api('dispositivo', { nome: 'Casa' }); assert.deepStrictEqual(chamou, ['nome', 'Casa']);
  assert.strictEqual((await api('copia-opzioni', { ligado: true, dias: [9], hora: 6, manter: 4 })).ok, false);
  assert.strictEqual((await api('copia-opzioni', { ligado: false, dias: [3, 1, 3], hora: 22, manter: 2 })).ok, true);
  assert.deepStrictEqual([copia.ligado, copia.dias, copia.manter, copia.proxima(), config.proxmoxOpcoes.hora], [false, [1, 3], 2, null, 22]);
  assert.strictEqual(await (await fetch(`${base}/scarica?p=${encodeURIComponent('/Proxmox/' + nome)}`, { headers: { cookie } })).text(), dado.toString());
  assert.strictEqual((await api('constructor')).http, 404);
  console.log('OK: estado, opções e download');

  const antigo = cookie;
  assert.strictEqual((await api('senha-pagina', { atual: 'errada', nova: 'nova-senha-1' })).ok, false);
  assert.strictEqual((await api('senha-pagina', { atual: 'senha-longa', nova: 'nova-senha-1' })).ok, true);
  const novo = cookie; cookie = antigo;
  assert.strictEqual((await api('stato')).http, 401, 'trocar a senha derruba as outras sessões'); cookie = novo;
  if (DEMO) { copia.ligado = true; copia.manter = 4; copia.dias = [0, 1, 2, 3, 4, 5, 6]; copia.hora = 6; console.log('demo', base, 'nova-senha-1'); return; }
  for (let i = 0; i < 5; i++) await api('entrar', { senha: 'chute' });
  assert.strictEqual((await api('entrar', { senha: 'nova-senha-1' })).ok, false, 'espera depois de 5 erros');
  console.log('OK: senha da página e limite de tentativas\nTUDO OK');
  process.exit(0);
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
