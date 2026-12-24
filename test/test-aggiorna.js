'use strict';
// Aggiornamento di T-Disk Server con GitHub, systemd e npm finti: installa, rifiuta pacchetti alterati, torna indietro. node test/test-aggiorna.js
if (process.platform === 'win32') { console.log('SALTATO: T-Disk Server gira su Linux'); process.exit(0); }
const assert = require('assert'), crypto = require('crypto'), fs = require('fs'), http = require('http'), os = require('os'), path = require('path');
const { spawn, execFileSync } = require('child_process');
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tdisk-agg-')), app = path.join(tmp, 'app'), dados = path.join(tmp, 'dados'), lav = path.join(tmp, 'lavoro'), bin = path.join(tmp, 'bin');
  for (const d of [dados, lav, bin]) fs.mkdirSync(d);
  for (const c of ['systemctl', 'npm']) fs.writeFileSync(path.join(bin, c), `#!/bin/sh\necho "${c} $*" >> ${tmp}/comandi\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dados, 'config.json'), '{"servidorToken":"segreto"}');
  const progetto = (d, v) => { fs.mkdirSync(path.join(d, 'server'), { recursive: true }); fs.mkdirSync(path.join(d, 'src'), { recursive: true }); fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ version: v, repository: { url: 'https://github.com/a/b.git' } })); fs.writeFileSync(path.join(d, 'server', 'installa.sh'), `echo "installa ${v} $TDISK_NPM" >> ${tmp}/comandi\n`); };
  const versione = () => JSON.parse(fs.readFileSync(path.join(app, 'package.json'))).version;
  let rel = {}, pacco = null, guasta = null, proxmox = false;
  const srv = http.createServer((q, r) => {
    if (q.url === '/repos/a/b/releases/latest') return r.end(JSON.stringify(rel));
    if (q.url === '/pacco') return r.end(pacco);
    if (q.url === '/api/stato' && q.headers.authorization === 'Bearer segreto' && versione() !== guasta) return r.end(JSON.stringify({ ok: true, data: { versao: versione(), proxmoxInCorso: proxmox } }));
    r.writeHead(500); r.end('{}');
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const pubblica = (v, dentro = v, sha) => {
    const d = path.join(tmp, 'pk'); fs.rmSync(d, { recursive: true, force: true }); progetto(d, dentro);
    pacco = execFileSync('tar', ['-czf', '-', '-C', d, 'package.json', 'server', 'src']);
    rel = { tag_name: 'v' + v, assets: [{ name: 'T-Disk-Server.tar.gz', digest: 'sha256:' + (sha || crypto.createHash('sha256').update(pacco).digest('hex')), browser_download_url: base + '/pacco' }] };
  };
  const vai = () => new Promise((ok) => {
    fs.writeFileSync(path.join(dados, 'aggiorna'), 'ignorato'); fs.writeFileSync(path.join(tmp, 'comandi'), '');
    const p = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'aggiorna.js')], { stdio: 'ignore', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TDISK_APP: app, TDISK_DADOS: dados, STATE_DIRECTORY: lav, TDISK_API_GITHUB: base, TDISK_PAGINA_PORTA: String(srv.address().port), TDISK_ATTESA: '6' } });
    p.on('exit', (c) => { assert.ok(!fs.existsSync(path.join(dados, 'aggiorna')), 'la richiesta si toglie sempre'); for (const x of ['.nuova', '.prima']) assert.ok(!fs.existsSync(app + x), x); ok([c, JSON.parse(fs.readFileSync(path.join(lav, 'stato.json'))), fs.readFileSync(path.join(tmp, 'comandi'), 'utf8')]); });
  });
  progetto(app, '1.0.0'); fs.writeFileSync(path.join(app, 'src', 'chave-api.dat'), 'chiave');
  pubblica('1.0.0'); let [c, s, cmd] = await vai(); assert.deepStrictEqual([c, s.fase, cmd], [0, 'fatto', ''], 'già aggiornato: non riavvia');
  pubblica('1.0.1', '1.0.1', '0'.repeat(64)); [c, s, cmd] = await vai(); assert.deepStrictEqual([c, s.fase, versione(), cmd], [1, 'errore', '1.0.0', ''], 'SHA-256 sbagliato');
  pubblica('1.0.1', '3.0.0'); [c, s] = await vai(); assert.deepStrictEqual([c, versione()], [1, '1.0.0']);
  pubblica('1.0.1'); proxmox = true; [c, s, cmd] = await vai(); assert.deepStrictEqual([s.errore, versione(), cmd.includes('systemctl')], ['PROXMOX', '1.0.0', false]); proxmox = false;
  [c, s, cmd] = await vai(); assert.deepStrictEqual([c, s.fase, s.versione, versione()], [0, 'fatto', '1.0.1', '1.0.1']); assert.ok(/npm ci[^]*systemctl stop tdisk\ninstalla 1\.0\.1 fatto/.test(cmd), cmd);
  assert.strictEqual(fs.readFileSync(path.join(app, 'src', 'chave-api.dat'), 'utf8'), 'chiave');
  console.log('OK: aggiorna, verifica il pacchetto e aspetta Proxmox');
  pubblica('1.1.0'); guasta = '1.1.0'; [c, s, cmd] = await vai(); assert.deepStrictEqual([c, s.fase, versione()], [1, 'errore', '1.0.1']); assert.ok(cmd.trim().endsWith('installa 1.0.1 fatto'), cmd);
  console.log('OK: se la versione nuova non parte torna la precedente\nTUDO OK');
  srv.close(); srv.closeAllConnections();
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
