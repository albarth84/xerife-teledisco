'use strict';
// Página do T-Disk Server (motor falso): acesso, comandos e download. node test/test-pagina.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { IndexStore } = require('../src/index-store');
const { DriveServer } = require('../src/webdav');
const { Pagina } = require('../server/pagina');
const { Navegador } = require('../server/navegador');
const { Backup } = require('../src/backup');
const { Agentes } = require('../server/agentes');
const { Aggiornamento } = require('../server/aggiornamento');
const { marcado } = require('../src/horario');

const DEMO = !!process.env.PAGINA_DEMO; // deixa no ar com dados de exemplo (para olhar no navegador)
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tdisk-pag-'));
  const index = new IndexStore(path.join(tmp, 'i.json'));
  const dado = Buffer.from('conteudo do backup');
  const msgs = new Map(); let seq = 100;
  const storage = { novoEnvio() { const c = []; return { async escrever(b) { c.push(Buffer.from(b)); }, async concluir() { const d = Buffer.concat(c); msgs.set(seq, d); return { msgId: seq++, size: d.length }; }, cancelar() {} }; }, async deleteMessages() {}, async *readRange(p, s, e) { yield (msgs.get(p.msgId) || dado).subarray(s, e + 1); } };
  const server = new DriveServer({ index, token: 'tok', log: () => {}, storage });
  await server.listen(0);
  index.mkdirp('/Proxmox/dump');
  const nome = 'vzdump-qemu-111-2026_12_23-02_13_04.vma.zst';
  index.putFile(`/Proxmox/dump/${nome}`, { size: dado.length, parts: [{ msgId: 1, size: dado.length }] });
  if (DEMO) for (const [n, s] of [['vzdump-qemu-111-2026_12_16-02_13_04.vma.zst', 18.6e9], ['vzdump-lxc-107-2026_12_23-02_09_04.tar.zst', 7.4e9]]) index.putFile(`/Proxmox/dump/${n}`, { size: s, parts: [] });
  const { Cestino } = require('../src/cestino');
  const pastas = { mapa: () => ({}), topo: () => null, entrada: () => null, pendentes: new Set() }, cestino = new Cestino({ index, pastas, tg: {}, log: () => {}, apagarOrfas: async () => {} });
  let chamou = null;
  const engine = {
    cestino, cestinoRipristina: async (x) => cestino.ripristina(x), cestinoElimina: (x) => cestino.elimina(x), cestinoSvuota: () => cestino.svuota(), index, server, token: 'tok', status: 'conectado', config: {}, log: () => {},
    nomeDispositivo: () => 'T-Disk Server', setNomeDispositivo: async (n) => { chamou = ['nome', n]; }, ligarCifra: async (s) => { chamou = ['cifra', s]; }, logout: async () => { chamou = ['logout']; },
    state: () => ({ status: 'conectado', user: { name: 'Prova' }, stats: { files: 12, bytes: 45e9 }, trasferimenti: DEMO ? { qui: { nome: 'T-Disk Server', corso: [{ tipo: 'enviando', nome: 'vzdump-qemu-101.vma.zst', fatto: 6.2e9, totale: 18.7e9, da: Date.now() - 1500e3 }], codaN: 0, codaByte: 0, coda: [] }, altri: [{ nome: 'Mac di Alberto', corso: [{ tipo: 'baixando', nome: 'Foto estate.zip', fatto: 3e8, totale: 9e8, da: Date.now() - 6e4 }], codaN: 14, codaByte: 8.4e9, coda: [{ nome: 'Matrimonio.mp4', s: 6.1e9 }] }] } : { qui: { nome: 'T-Disk Server', corso: [], codaN: 0, codaByte: 0, coda: [] }, altri: [] }, cestino: cestino.info(), activity: DEMO ? [{ type: 'enviando', name: nome, done: 6.2e9, total: 18.7e9, started: Date.now() - 1500e3 }] : [], cifra: { ligado: false, existe: false, desbloqueada: false }, log: ['[10:00:00] Proxmox: esempio'] }),
  };
  const config = {}, avisos = [];
  const agentes = new Agentes({ config, salvarConfig: () => {}, avisar: (m) => { avisos.push(m); } });
  const novita = { versao: '9.9.9', notas: '- **Esempio** di novità', pagina: 'https://example.com', arquivo: {} };
  const aggiornamento = new Aggiornamento({ engine, dados: tmp, config, salvarConfig: () => {}, statoFile: path.join(tmp, 'stato.json'), unita: __filename, atualizador: { nova: DEMO ? novita : null, info() { return { versao: '0', nova: this.nova, ultima: DEMO ? Date.now() : null, erro: null, verificando: false }; }, async verificar() { this.nova = novita; } } });
  const pag = new Pagina({ aggiornamento, engine, agentes, navegador: new Navegador({ engine, resticPath: path.join(__dirname, '..', 'vendor', 'restic'), rclonePath: path.join(__dirname, '..', 'vendor', 'rclone'), dirCache: path.join(tmp, 'cr') }), config, salvarConfig: () => {}, token: 'segredo', versao: '0', unidade: {} });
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

  // aggiornamento dalla pagina: solo se c'è, e mai durante un backup di Proxmox
  const agg = () => api('aggiorna-installa'), rich = path.join(tmp, 'aggiorna');
  if (!DEMO) {
    assert.strictEqual((await agg()).ok, false); assert.strictEqual((await api('aggiorna-cerca')).data.nova.versao, '9.9.9');
    const at = server._track('enviando', 'x', 1, '/Proxmox/dump/x.tmp'); assert.strictEqual((await api('stato')).data.proxmoxInCorso, true); assert.strictEqual((await agg()).ok, false); assert.ok(!fs.existsSync(rich)); server._untrack(at);
    const im = server._track('enviando', 'x', 1, '/Backup/immich/repo/data/x'); assert.strictEqual((await agg()).ok, true); server._untrack(im);
    assert.ok(fs.existsSync(rich)); assert.strictEqual((await api('stato')).data.aggiornamento.inCorso, true); assert.strictEqual((await agg()).ok, false, 'una volta sola'); fs.rmSync(rich);
    fs.writeFileSync(path.join(tmp, 'stato.json'), JSON.stringify({ fase: 'errore', errore: 'prova', quando: Date.now() })); assert.ok((await api('stato')).data.aggiornamento.erro.includes('prova'));
    assert.ok(Object.keys(config.sessoes).length && !JSON.stringify(config.sessoes).includes(cookie.split('=')[1].slice(0, 64)), 'le sessioni restano, senza salvare il cookie');
    console.log('OK: aggiornamento dalla pagina');
  }

  // cestino dalla pagina
  cestino.aggiungi([{ path: '/Vecchi/a.txt', size: 3, mtime: 1, parts: [{ msgId: 50, size: 3 }] }, { path: '/b.txt', size: 1, mtime: 1, parts: [{ msgId: 51, size: 1 }] }]);
  assert.strictEqual((await api('stato')).data.cestino.file, 2); assert.deepStrictEqual((await api('cestino-elenco')).data.map((x) => x.nome), ['Vecchi', 'b.txt']);
  assert.strictEqual((await api('cestino-ripristina', { scelte: [{ p: '/Vecchi' }] })).data, 1); assert.ok(index.get('/Vecchi/a.txt'));
  if (!DEMO) { assert.strictEqual((await api('cestino-svuota')).data.file, 1); assert.strictEqual((await api('cestino-elenco')).data.length, 0); }
  console.log('OK: cestino dalla pagina');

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

  // agente do computador com backup: programação, comandos e avisos
  server.acessos[0].ip = '127.0.0.1';
  const agente = async (o, token = ac.token) => (await api('agente', o, { Authorization: `Bearer ${token}`, cookie: '' }));
  assert.strictEqual((await agente({}, 'errado')).http, 401);
  assert.strictEqual((await agente({ cartelle: ['/foto'] })).data.fai, null, 'novo computador começa desligado');
  assert.strictEqual((await api('backup-avvia', { nome: 'nessuno' })).ok, false);
  await api('backup-avvia', { nome: 'immich' });
  assert.strictEqual((await agente({})).data.fai, 'avvia'); assert.strictEqual((await agente({ emCurso: true, progresso: { percento: 0.5, fatti: 1, totali: 2 } })).data.fai, null);
  assert.strictEqual((await api('stato')).data.computadores[0].progresso.percento, 0.5);
  await api('backup-ferma', { nome: 'immich' }); assert.strictEqual((await agente({ emCurso: true })).data.fai, 'ferma');
  await agente({ ultimo: { ok: false, interrotto: true, fim: 5 } }); assert.strictEqual(avisos.length, 0, 'parar não é falha');
  await agente({ ultimo: { ok: false, fim: 6, mensagem: 'sem espaço' } }); await agente({ ultimo: { ok: false, fim: 6, mensagem: 'sem espaço' } });
  assert.ok(avisos.length === 1 && avisos[0].includes('sem espaço'));
  assert.strictEqual((await api('backup-opzioni', { nome: 'immich', attivo: true, giorni: [], ora: 4, tieni: [7, 5, 12] })).ok, false);
  assert.strictEqual((await api('backup-opzioni', { nome: 'immich', attivo: true, giorni: [0, 1, 2, 3, 4, 5, 6], ora: 4, tieni: [7, 5, 12] })).ok, true);
  assert.strictEqual((await agente({})).data.fai, null, 'ligar a programação não dispara na hora');
  const d = config.agentes.immich, amanha = marcado(d, new Date(), 1) + 60000;
  assert.strictEqual(agentes.contato('immich', {}, amanha).fai, 'avvia'); assert.strictEqual(agentes.contato('immich', {}, amanha + 60000).fai, null, 'uma vez por horário');
  assert.strictEqual(marcado({ giorni: [3], ora: 6 }, new Date(2026, 11, 23, 5)), new Date(2026, 11, 16, 6).getTime());
  avisos.length = 0; agentes.vigiar(Date.now() + 2 * 864e5); assert.strictEqual(avisos.length, 0);
  agentes.vigiar(Date.now() + 5 * 864e5); agentes.vigiar(Date.now() + 6 * 864e5); await new Promise((r) => setTimeout(r, 10)); assert.strictEqual(avisos.length, 1);
  console.log('OK: programação, comandos e avisos do backup dos computadores');
  if (DEMO) { d.ultimo = null; const bate = () => agentes.contato('immich', { emCurso: true, progresso: { percento: 0.34, fatti: 67e9, totali: 197e9 }, cartelle: ['/mnt/foto/Photos/Immich/library', '/mnt/foto/Photos/iCloud'] }); bate(); setInterval(bate, 5000); }

  // navegar em um backup de verdade: a senha é por sessão, busca, prévia, download e pasta em zip
  if (fs.existsSync(path.join(__dirname, '..', 'vendor', 'restic'))) {
    const fotos = path.join(tmp, 'Foto'); fs.mkdirSync(path.join(fotos, '2026', 'Dicembre'), { recursive: true });
    fs.writeFileSync(path.join(fotos, '2026', 'Dicembre', 'IMG_1 [a].png'), Buffer.from('89504e47', 'hex')); fs.writeFileSync(path.join(fotos, '2026', 'pagina.html'), '<script>1</script>'); fs.writeFileSync(path.join(fotos, 'vuoto.txt'), '');
    const bk = new Backup({ engine: { ...engine, index, server, token: 'tok', status: 'conectado' }, resticPath: path.join(__dirname, '..', 'vendor', 'restic'), rclonePath: path.join(__dirname, '..', 'vendor', 'rclone'), dirDados: path.join(tmp, 'bk'), config: {}, saveConfig: () => {} });
    if (DEMO && process.env.DEMO_FOTO) fs.cpSync(process.env.DEMO_FOTO, path.join(fotos, '2026', 'Dicembre'), { recursive: true });
    await bk.definirSenha('senha-das-fotos', 'Mac'); bk.adicionarPastas([fotos]); assert.ok((await bk.fazer()).ok);
    assert.deepStrictEqual((await api('stato')).data.sfogliabili, ['Mac']);
    assert.strictEqual((await api('sfoglia-versioni', { nome: 'Mac' })).data, null);
    assert.strictEqual((await api('sfoglia-elenco', { nome: 'Mac', id: 'a'.repeat(64), pasta: '/' })).ok, false, 'sem a senha do backup não lista');
    assert.strictEqual((await api('sfoglia-apri', { nome: 'Mac', senha: 'errada' })).ok, false); assert.strictEqual((await api('sfoglia-apri', { nome: '../Proxmox', senha: 'x' })).ok, false);
    const v = (await api('sfoglia-apri', { nome: 'Mac', senha: 'senha-das-fotos' })).data[0], raiz = fotos;
    assert.deepStrictEqual((await api('sfoglia-elenco', { nome: 'Mac', id: v.id, pasta: raiz })).data.map((x) => x.nome), ['2026', 'vuoto.txt']);
    const achou = (await api('sfoglia-cerca', { nome: 'Mac', id: v.id, testo: 'img_1 [A' })).data;
    assert.strictEqual(achou.total, 1); assert.ok(achou.itens[0].caminho.endsWith('/2026/Dicembre/IMG_1 [a].png'));
    const pega = (p, q = '') => fetch(`${base}/estrai?nome=Mac&id=${v.id}&p=${encodeURIComponent(p)}${q}`, { headers: { cookie } });
    let x = await pega(achou.itens[0].caminho, '&vedi=1'); assert.strictEqual(x.headers.get('content-type'), 'image/png'); assert.strictEqual(Buffer.from(await x.arrayBuffer()).toString('hex'), '89504e47');
    x = await pega(`${raiz}/2026/pagina.html`, '&vedi=1'); assert.strictEqual(x.headers.get('content-type'), 'text/plain; charset=utf-8', 'html só como texto'); assert.strictEqual(await x.text(), '<script>1</script>');
    x = await fetch(x.url, { headers: { cookie, Range: 'bytes=1-6' } }); assert.deepStrictEqual([x.status, await x.text(), x.headers.get('content-range')], [206, 'script', 'bytes 1-6/18']);
    x = await pega(`${raiz}/2026/Dicembre/programma.exe`, '&vedi=1'); assert.strictEqual(x.status, 400);
   
    x = await pega(`${raiz}/vuoto.txt`); assert.strictEqual(x.status, 200); assert.strictEqual((await x.arrayBuffer()).byteLength, 0);
    x = await pega(`${raiz}/2026`, '&dir=1'); assert.strictEqual(Buffer.from(await x.arrayBuffer()).subarray(0, 2).toString(), 'PK');
    assert.strictEqual((await pega(`${raiz}/nao-existe`)).status, 502);
    assert.strictEqual((await fetch(`${base}/estrai?nome=Mac&id=${v.id}&p=/`)).status, 401);
    console.log('OK: navegar no backup, buscar, ver e baixar');
  }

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
