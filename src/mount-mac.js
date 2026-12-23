'use strict';
// macOS: monta o servidor WebDAV local como uma pasta (padrão ~/T-Disk), que aparece no Finder.
// Modo principal: rclone mount + macFUSE/FUSE-T (envio direto, igual ao Windows com WinFsp).
// Modo sem driver: rclone nfsmount, usa o cliente NFS do próprio macOS (não precisa instalar nada nem
// senha de administrador). O NFS do rclone só grava com cache, então nesse modo a cópia passa pelo disco.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { t } = require('./i18n');

const FUSE = [
  '/Library/Filesystems/macfuse.fs', // macFUSE
  '/usr/local/lib/libfuse-t.dylib', // FUSE-T (instalador oficial)
  '/opt/homebrew/lib/libfuse-t.dylib', // FUSE-T (Homebrew)
];
/**
 * Il FUSE-T monta l'unità da un server locale e il Finder ne mostra il nome nella barra laterale ("fuse-t").
 * Con "T-Disk" in /etc/hosts si può usare quel nome; senza, macOS mostrerebbe "localhost".
 */
const NOME_SERVER = 'T-Disk';
function nomeServer() { try { return !fs.existsSync(FUSE[0]) && new RegExp(`^\\s*127\\.0\\.0\\.1\\s+(.*\\s)?${NOME_SERVER}(\\s|$)`, 'im').test(fs.readFileSync('/etc/hosts', 'utf8')); } catch { return false; } }
function fuseInstalled() { return FUSE.some((p) => fs.existsSync(p)); }

const pontoPadrao = () => path.join(os.homedir(), 'T-Disk');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// timeout: um umount numa montagem NFS morta pode ficar parado para sempre
const run = (cmd, args, timeout = 0) => new Promise((resolve) => execFile(cmd, args, { timeout, killSignal: 'SIGKILL' }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout) + String(stderr) })));

/**
 * Pasta montada agora? (pelo "mount", sem tocar na pasta: este processo serve a unidade, e uma montagem
 * NFS cujo rclone morreu trava qualquer leitura dela, até um realpath)
 */
async function estaMontado(p) {
  const r = await run('/sbin/mount', []);
  const real = (() => { try { return path.join(fs.realpathSync(path.dirname(p)), path.basename(p)); } catch { return p; } })();
  return r.out.split('\n').some((l) => l.includes(` on ${p} (`) || l.includes(` on ${real} (`));
}

/** Desmonta à força uma sobra de sessão anterior (o rclone já morreu, mas o macOS ainda mostra a pasta montada). */
async function desmontarSobra(p) {
  if (!(await estaMontado(p))) return;
  await run('/sbin/umount', ['-f', p], 15000);
  if (await estaMontado(p)) await run('/usr/sbin/diskutil', ['unmount', 'force', p], 15000);
  await sleep(500);
}

class Mounter {
  constructor({ rclonePath, cacheDir, log }) {
    this.rclonePath = rclonePath;
    this.cacheDir = cacheDir;
    this.log = log || (() => {});
    this.proc = null;
    this.mode = null; // 'rclone' (FUSE) | 'nfs'
    this.letter = null; // no Mac: a pasta onde a unidade está montada (mesmo papel da letra no Windows)
  }

  _emptyConf() { const p = path.join(this.cacheDir, 'rclone-vazio.conf'); if (!fs.existsSync(p)) fs.writeFileSync(p, ''); return p; }

  hasRclone() { return fs.existsSync(this.rclonePath); }

  async mount({ letter, port, token, label, cacheSizeGB, comCache }) {
    const alvo = letter && path.isAbsolute(letter) ? letter : pontoPadrao();
    if (!this.hasRclone()) throw new Error(t('rclone non trovato in {p}.', { p: this.rclonePath }));
    await desmontarSobra(alvo);
    if (await estaMontado(alvo)) throw new Error(t('Nella cartella {p} c\'è già qualcosa di montato. Scegline un\'altra.', { p: alvo }));
    // assíncrono: se a pasta ainda estiver presa, trava só uma thread de fundo, não o app
    await fs.promises.mkdir(alvo, { recursive: true });
    if ((await fs.promises.readdir(alvo)).filter((n) => n !== '.DS_Store').length) throw new Error(t('La cartella {p} non è vuota. Scegli una cartella vuota per montare l\'unità.', { p: alvo }));
    await fs.promises.mkdir(this.cacheDir, { recursive: true });
    // o rclone cria uma pasta de cache nova a cada montagem: guarda as que já existiam para achar a desta
    this._cacheAntigo = new Set(await fs.promises.readdir(path.join(this.cacheDir, 'vfsMeta')).catch(() => []));
    const fuse = fuseInstalled();
    // NFS só grava com cache: no "envio direto" usa o modo writes (só o que está sendo copiado vai para o disco)
    const cache = comCache ? 'full' : (fuse ? 'off' : 'writes');
    const args = [
      fuse ? 'mount' : 'nfsmount', ':webdav:', alvo,
      `--webdav-url=http://127.0.0.1:${port}/`,
      `--webdav-bearer-token=${token}`,
      '--webdav-vendor=rclone', // não usar 'other': sem envio em fluxo, o rclone guarda o arquivo inteiro na pasta temporária antes
      `--vfs-cache-mode=${cache}`,
      ...(cache !== 'off' ? [`--vfs-cache-max-size=${cacheSizeGB || 10}G`, '--vfs-cache-max-age=168h', '--vfs-write-back=3s'] : []),
      '--vfs-read-chunk-size=16M',
      '--vfs-read-chunk-size-limit=256M',
      '--buffer-size=1M',
      '--dir-cache-time=10s',
      '--poll-interval=0',
      '--timeout=2h',
      '--contimeout=30s',
      '--low-level-retries=20',
      '--transfers=2',
      `--cache-dir=${this.cacheDir}`,
      `--volname=${label || 'T-Disk'}`,
      // NFS: travas (locks) locais, senão apps como o Office não abrem os arquivos
      // intr + deadtimeout: se o rclone morrer, o macOS desmonta sozinho em vez de travar o Finder e o app
      ...(fuse ? ['--noappledouble', '--noapplexattr', ...(nomeServer() ? ['-o', `location=${NOME_SERVER}`] : [])] : ['-o', 'locallocks', '-o', 'intr', '-o', 'deadtimeout=30']),
      '--log-level=NOTICE',
      '--no-checksum',
      `--config=${this._emptyConf()}`,
    ];
    this.log(t('Montaggio con rclone in'), alvo, fuse ? '(FUSE)' : t('(NFS, senza driver)'), cache === 'off' ? t('(invio diretto, senza cache su disco)') : t('(con cache su disco)'));
    const proc = spawn(this.rclonePath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc = proc;
    let lastErr = '';
    const RUIDO = /can't change size without --vfs-cache-mode|is recommended for this remote|symlinks not supported|have no hashes in common|NFS Server running/i;
    const onData = (d) => { for (const s of d.toString().split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) { if (RUIDO.test(s)) continue; lastErr = s; this.log('[rclone]', s); } };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    let exited = false;
    proc.on('exit', (code) => { exited = true; this.log(t('rclone terminato con codice'), code); if (this.proc === proc) { this.proc = null; this.mode = null; this.letter = null; if (this.onUnexpectedExit) this.onUnexpectedExit(code); } });
    for (let i = 0; i < 60; i++) {
      if (exited) throw new Error(t('rclone non è riuscito a montare: ') + lastErr);
      if (await estaMontado(alvo)) { this.mode = fuse ? 'rclone' : 'nfs'; this.letter = alvo; return { mode: this.mode, letter: alvo }; }
      await sleep(500);
    }
    await this.unmount();
    throw new Error(t('Tempo scaduto in attesa che l\'unità compaia. ') + lastErr);
  }

  /** Arquivos que o rclone ainda não enviou (marcados "Dirty" no cache desta montagem). */
  async _pendentes() {
    const meta = path.join(this.cacheDir, 'vfsMeta');
    let n = 0;
    for (const d of await fs.promises.readdir(meta).catch(() => [])) {
      if (this._cacheAntigo && this._cacheAntigo.has(d)) continue;
      for (const e of await fs.promises.readdir(path.join(meta, d), { withFileTypes: true, recursive: true }).catch(() => [])) {
        if (!e.isFile()) continue;
        const txt = await fs.promises.readFile(path.join(e.parentPath || e.path, e.name), 'utf8').catch(() => '');
        if (/"Dirty":\s*true/.test(txt)) n++;
      }
    }
    return n;
  }

  /** Espera o rclone terminar de enviar o que está no cache (senão esses arquivos ficariam para trás). */
  async esperarEnvios(maxMs = 10 * 60 * 1000) {
    const fim = Date.now() + maxMs;
    let n = await this._pendentes();
    if (n) this.log(t('Attendo l\'invio di {n} file prima di smontare...', { n }));
    while (n && Date.now() < fim && this.proc) { await sleep(1000); n = await this._pendentes(); }
    if (n) this.log(t('{n} file non hanno finito l\'invio e sono rimasti nella cache del disco.', { n }));
    return n;
  }

  async unmount() {
    if (this.proc) await this.esperarEnvios();
    const alvo = this.letter;
    const p = this.proc;
    this.proc = null; this.mode = null; this.letter = null;
    if (alvo) {
      // desmonta antes de matar o rclone: senão o Finder fica com a pasta "presa"
      let r = await run('/sbin/umount', [alvo], 30000);
      if (!r.ok) r = await run('/usr/sbin/diskutil', ['unmount', 'force', alvo], 30000);
      if (!r.ok) this.log(t('Impossibile smontare {p}: {e}', { p: alvo, e: r.out.trim() }));
    }
    if (p) {
      try { p.kill('SIGTERM'); } catch {}
      const saiu = await Promise.race([new Promise((r) => p.once('exit', () => r(true))), sleep(5000).then(() => false)]);
      if (!saiu) { try { p.kill('SIGKILL'); } catch {} }
    }
  }
}

async function freeLetters() { return []; }

module.exports = { nomeServer, NOME_SERVER, Mounter, fuseInstalled, freeLetters, pontoPadrao, estaMontado };
