#!/usr/bin/env node
'use strict';
// Aggiorna T-Disk Server all'ultima versione pubblicata su GitHub. Gira come root (tdisk-aggiorna.service), avviato dal file
// che la pagina web crea in /var/lib/tdisk/aggiorna: di quel file conta solo l'esistenza, mai il contenuto.
// installa.sh lo copia in /usr/lib/tdisk, fuori dalla cartella che sostituisce. Se la versione nuova non parte, torna la precedente.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const APP = process.env.TDISK_APP || '/opt/tdisk';
const DADOS = process.env.TDISK_DADOS || '/var/lib/tdisk';
const LAVORO = process.env.STATE_DIRECTORY || '/var/lib/tdisk-aggiorna';
const API = process.env.TDISK_API_GITHUB || 'https://api.github.com';
const PORTA = Number(process.env.TDISK_PAGINA_PORTA) || 8093;
const NUOVA = APP + '.nuova', PRIMA = APP + '.prima', PACCO = 'T-Disk-Server.tar.gz';
const attendi = (ms) => new Promise((r) => setTimeout(r, ms));
const versione = (d) => JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')).version;
const numeri = (v) => String(v).split('.').map(Number);
const piuNuova = (a, b) => { const x = numeri(a), y = numeri(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
const esegui = (c, a, o) => execFileSync(c, a, { stdio: ['ignore', 'inherit', 'inherit'], ...o });
const elimina = (d) => fs.rmSync(d, { recursive: true, force: true });

/** fase: scarica | installa | fatto | errore. La legge la pagina web. */
function stato(o) {
  const f = path.join(LAVORO, 'stato.json');
  fs.writeFileSync(f + '.tmp', JSON.stringify({ ...o, quando: Date.now() }), { mode: 0o644 }); fs.renameSync(f + '.tmp', f);
  console.log(JSON.stringify(o));
}

async function chiedi() {
  const token = JSON.parse(fs.readFileSync(path.join(DADOS, 'config.json'), 'utf8')).servidorToken;
  const r = await fetch(`http://127.0.0.1:${PORTA}/api/stato`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(8000) });
  return (await r.json()).data;
}
async function parte(v, sec = Number(process.env.TDISK_ATTESA) || 120) {
  for (let i = 0; i < sec / 3; i++) { await attendi(3000); try { if ((await chiedi()).versao === v) return true; } catch {} }
  return false;
}

async function scarica() {
  const pk = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8'));
  const repo = /github\.com[/:]([\w.-]+\/[\w-]+)/.exec(pk.repository.url)[1];
  const r = await fetch(`${API}/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'T-Disk-Server' }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`GitHub: HTTP ${r.status}`);
  const rel = await r.json(), v = String(rel.tag_name || '').replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(v)) throw new Error(`versione non valida: ${rel.tag_name}`);
  if (!piuNuova(v, pk.version)) return { v: pk.version, uguale: true };
  const a = (rel.assets || []).find((x) => x.name === PACCO), sha = a && /^sha256:([0-9a-f]{64})$/.exec(a.digest || '');
  if (!sha) throw new Error(`${PACCO}: pacchetto o SHA-256 mancante nella versione ${v}`);
  stato({ fase: 'scarica', versione: v });
  const d = await fetch(a.browser_download_url, { headers: { 'User-Agent': 'T-Disk-Server' }, signal: AbortSignal.timeout(600000) });
  if (!d.ok) throw new Error(`HTTP ${d.status}`);
  const dati = Buffer.from(await d.arrayBuffer());
  if (crypto.createHash('sha256').update(dati).digest('hex') !== sha[1]) throw new Error('SHA-256 non corrisponde');
  const f = path.join(LAVORO, PACCO); fs.writeFileSync(f, dati, { mode: 0o600 });
  elimina(NUOVA); fs.mkdirSync(NUOVA, { mode: 0o750 });
  esegui('tar', ['-xzf', f, '-C', NUOVA, '--no-same-owner']); fs.rmSync(f);
  if (versione(NUOVA) !== v) throw new Error('il pacchetto contiene un\'altra versione');
  for (const x of ['src/chave-api.dat', 'bin']) if (fs.existsSync(path.join(APP, x))) fs.cpSync(path.join(APP, x), path.join(NUOVA, x), { recursive: true });
  // le dipendenze si scaricano adesso, con il servizio ancora acceso
  esegui('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--silent'], { cwd: NUOVA });
  return { v };
}

const installa = () => esegui('sh', [path.join(APP, 'server', 'installa.sh')], { env: { ...process.env, TDISK_NPM: 'fatto' } });

(async () => {
  fs.rmSync(path.join(DADOS, 'aggiorna'), { force: true });
  process.umask(0o022);
  const { v, uguale } = await scarica();
  if (uguale) return stato({ fase: 'fatto', versione: v });
  if (((await chiedi().catch(() => null)) || {}).proxmoxInCorso) throw new Error('PROXMOX');
  const vecchia = versione(APP);
  stato({ fase: 'installa', versione: v });
  esegui('systemctl', ['stop', 'tdisk']);
  elimina(PRIMA); fs.renameSync(APP, PRIMA); fs.renameSync(NUOVA, APP);
  try {
    installa();
    if (!(await parte(v))) throw new Error('la versione nuova non si avvia');
  } catch (e) {
    try { esegui('systemctl', ['stop', 'tdisk']); } catch {}
    elimina(APP); fs.renameSync(PRIMA, APP); installa();
    throw new Error(`${e.message} (rimessa la ${vecchia})`);
  }
  elimina(PRIMA);
  stato({ fase: 'fatto', versione: v });
})().catch((e) => { elimina(NUOVA); stato({ fase: 'errore', errore: e.message }); process.exit(1); });
