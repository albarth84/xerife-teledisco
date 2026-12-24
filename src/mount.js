'use strict';
// Monta o servidor WebDAV local como letra de unidade, com rclone + WinFsp.
// Não há modo reserva: o "net use" do Windows não envia o token do servidor local e só pedia usuário e senha.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { t } = require('./i18n');

function winfspInstalled() {
  // pastas de programas pelo ambiente (o Windows pode estar em outro disco que não o C:)
  const raizes = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, 'C:\\Program Files (x86)', 'C:\\Program Files'];
  return [...new Set(raizes.filter(Boolean))].some((r) => fs.existsSync(path.join(r, 'WinFsp', 'bin', 'winfsp-x64.dll')));
}

// IMPORTANTE: nunca usar fs.*Sync em letras de unidade — este mesmo processo serve
// os arquivos da unidade montada e uma chamada síncrona trava tudo (deadlock).
const driveExists = (L) => new Promise((resolve) => {
  let done = false;
  const finish = (v) => { if (!done) { done = true; clearTimeout(t); resolve(v); } };
  const t = setTimeout(() => finish(true), 3000); // sem resposta = considera ocupada
  fs.promises.access(`${L}:\\`).then(() => finish(true), (e) => finish(e.code !== 'ENOENT'));
});

async function freeLetters(skip) {
  const letters = [];
  for (let c = 68; c <= 90; c++) letters.push(String.fromCharCode(c));
  const used = await Promise.all(letters.map((L) => (L === skip ? true : driveExists(L))));
  return letters.filter((L, i) => !used[i]);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * O rclone cria uma pasta de cache por montagem (o endereço muda a cada vez), e as antigas nunca eram
 * reaproveitadas: em versões anteriores isso enchia o disco C:. Apaga as pastas antigas que não têm
 * nenhum envio pendente ("Dirty"). Devolve {apagados, bytes, mantidas}.
 */
async function limparCacheAntigo(cacheDir, manter) {
  const fsp = fs.promises;
  const r = { apagados: 0, bytes: 0, mantidas: 0 };
  const meta = path.join(cacheDir, 'vfsMeta'), dados = path.join(cacheDir, 'vfs');
  let pastas = [];
  try { pastas = await fsp.readdir(dados); } catch { return r; }
  const tamanho = async (d) => { let t = 0; try { for (const e of await fsp.readdir(d, { withFileTypes: true, recursive: true })) if (e.isFile()) { try { t += (await fsp.stat(path.join(e.parentPath || e.path, e.name))).size; } catch {} } } catch {} return t; };
  const temPendente = async (d) => {
    try {
      for (const e of await fsp.readdir(d, { withFileTypes: true, recursive: true })) {
        if (!e.isFile()) continue;
        const txt = await fsp.readFile(path.join(e.parentPath || e.path, e.name), 'utf8').catch(() => '');
        if (/"Dirty":\s*true/.test(txt)) return true;
      }
    } catch {}
    return false;
  };
  for (const p of pastas) {
    if (manter && p === manter) continue;
    if (await temPendente(path.join(meta, p))) { r.mantidas++; continue; }
    r.bytes += await tamanho(path.join(dados, p));
    await fsp.rm(path.join(dados, p), { recursive: true, force: true }).catch(() => {});
    await fsp.rm(path.join(meta, p), { recursive: true, force: true }).catch(() => {});
    r.apagados++;
  }
  return r;
}

class Mounter {
  constructor({ rclonePath, cacheDir, log }) {
    this.rclonePath = rclonePath;
    this.cacheDir = cacheDir;
    this.log = log || (() => {});
    this.proc = null;
    this.mode = null;
    this.letter = null;
  }

  _emptyConf() { const p = path.join(this.cacheDir, 'rclone-vazio.conf'); if (!fs.existsSync(p)) fs.writeFileSync(p, ''); return p; }

  hasRclone() { return fs.existsSync(this.rclonePath); }

  async mount({ letter, port, token, label, cacheSizeGB, comCache }) {
    letter = String(letter || 'T').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 1) || 'T';
    if (await driveExists(letter)) throw new Error(t('La lettera {l}: è già in uso. Scegline un\'altra.', { l: letter }));
    const rclone = this.hasRclone(), winfsp = winfspInstalled();
    this.log('rclone:', this.rclonePath, rclone ? 'ok' : t('non trovato'), '· WinFsp:', winfsp ? 'ok' : t('non trovato'));
    if (!rclone) throw new Error(t('Manca il componente rclone ({p}). Scarica di nuovo T-Disk; se l\'antivirus l\'ha rimosso, ripristina il file.', { p: this.rclonePath }));
    if (!winfsp) throw new Error(t('Manca WinFsp, che crea l\'unità in Windows. Fai clic su "Installa WinFsp" nella schermata Unità.'));
    return this._mountRclone({ letter, port, token, label, cacheSizeGB, comCache });
  }

  async _mountRclone({ letter, port, token, label, cacheSizeGB, comCache }) {
    fs.mkdirSync(this.cacheDir, { recursive: true });
    const args = [
      'mount', ':webdav:', `${letter}:`,
      `--webdav-url=http://127.0.0.1:${port}/`,
      `--webdav-bearer-token=${token}`,
      '--webdav-vendor=rclone', // não usar 'other': sem envio em fluxo, o rclone guarda o arquivo inteiro na pasta temporária antes
      // Padrão: envio direto (cache desligado). A cópia do Windows vai direto para o Telegram, sem gravar
      // nada no disco local. "Com cache" (opção) guarda cópias no disco e permite editar arquivos na unidade.
      ...(comCache ? ['--vfs-cache-mode=full', `--vfs-cache-max-size=${cacheSizeGB || 10}G`, '--vfs-cache-max-age=168h', '--vfs-write-back=3s'] : ['--vfs-cache-mode=off']),
      '--vfs-read-chunk-size=16M',
      '--vfs-read-chunk-size-limit=256M',
      '--buffer-size=1M', // ícones/miniaturas leem pouco: não puxar 16 MB adiantados de cada arquivo
      '--dir-cache-time=10s',
      '--poll-interval=0',
      '--timeout=2h',
      '--contimeout=30s',
      '--low-level-retries=20',
      '--transfers=2',
      `--cache-dir=${this.cacheDir}`,
      `--volname=${label || 'T-Disk'}`,
      '-o', 'FileSystemName=T-Disk',
      '--log-level=NOTICE',
      '--no-checksum',
      `--config=${this._emptyConf()}`,
    ];
    this.log(t('Montaggio con rclone in'), `${letter}:`, comCache ? t('(con cache su disco)') : t('(invio diretto, senza cache su disco)'));
    const proc = spawn(this.rclonePath, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc = proc;
    let lastErr = '';
    // avisos normais do modo direto (o Windows tenta reservar o tamanho do arquivo antes de copiar)
    const RUIDO = /can't change size without --vfs-cache-mode|is recommended for this remote|symlinks not supported|have no hashes in common/i;
    const onData = (d) => { for (const s of d.toString().split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) { if (RUIDO.test(s)) continue; lastErr = s; this.log('[rclone]', s); } };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    let exited = false;
    proc.on('exit', (code) => { exited = true; this.log(t('rclone terminato con codice'), code); if (this.proc === proc) { this.proc = null; this.mode = null; this.letter = null; if (this.onUnexpectedExit) this.onUnexpectedExit(code); } });
    for (let i = 0; i < 60; i++) {
      if (exited) throw new Error(t('rclone non è riuscito a montare: ') + lastErr);
      if (await driveExists(letter)) { this.mode = 'rclone'; this.letter = letter; this.diretto = !comCache; return { mode: 'rclone', letter }; }
      await sleep(500);
    }
    this.unmount();
    throw new Error(t('Tempo scaduto in attesa che l\'unità compaia. ') + lastErr);
  }

  _run(cmd, args) {
    return new Promise((resolve) => execFile(cmd, args, { windowsHide: true }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout) + String(stderr) })));
  }

  async unmount() {
    if (this.proc) {
      const p = this.proc;
      this.proc = null;
      try { p.kill(); } catch {}
      // garante que o processo saiu (o WinFsp desmonta junto)
      await this._run('taskkill', ['/PID', String(p.pid), '/T', '/F']);
    }
    this.mode = null; this.letter = null;
  }
}

// No Mac a montagem é outra (pasta + FUSE ou NFS): ver mount-mac.js. A limpeza do cache é a mesma.
if (process.platform === 'darwin') {
  const mac = require('./mount-mac');
  module.exports = { Mounter: mac.Mounter, winfspInstalled: () => true, fuseInstalled: mac.fuseInstalled, freeLetters: mac.freeLetters, driveExists, limparCacheAntigo };
} else module.exports = { Mounter, winfspInstalled, fuseInstalled: () => false, freeLetters, driveExists, limparCacheAntigo };
