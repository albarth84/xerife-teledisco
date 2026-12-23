'use strict';
// Mac: baixa e instala o FUSE-T, que permite o envio direto (sem cache no disco) com o rclone.
// O pacote oficial vem dos Releases do GitHub e só é instalado se estiver assinado pelo desenvolvedor
// do FUSE-T e notarizado pela Apple. A instalação pede a senha do Mac (janela do próprio macOS).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { t } = require('./i18n');
const { fuseInstalled, nomeServer, NOME_SERVER } = require('./mount-mac');

/** Riga per /etc/hosts: aggiunta in fondo, senza toccare il resto. */
const COMANDO_NOME = `/usr/bin/printf '\\n127.0.0.1 ${NOME_SERVER}\\n' >> /etc/hosts`;
const perScript = (s) => JSON.stringify(s); // testo tra virgolette per AppleScript

const REPO = 'macos-fuse-t/fuse-t';
const TIME_FUSE_T = '6DY7Z4SVDZ'; // "Developer ID Installer: alex fishman", quem assina o FUSE-T

const run = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout) + String(stderr) })));

async function baixar(log) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'T-Disk' } });
  if (!r.ok) throw new Error(`GitHub: HTTP ${r.status}`);
  const rel = await r.json();
  const pkg = (rel.assets || []).find((a) => /\.pkg$/i.test(a.name));
  if (!pkg) throw new Error(t('Programma di installazione di FUSE-T non trovato su GitHub.'));
  log(t('Download di FUSE-T {v}...', { v: rel.tag_name }));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't-disk-fuse-t-'));
  const arq = path.join(dir, path.basename(pkg.name));
  const d = await fetch(pkg.browser_download_url, { headers: { 'User-Agent': 'T-Disk' }, redirect: 'follow' });
  if (!d.ok || !d.body) throw new Error(`HTTP ${d.status}`);
  const out = fs.createWriteStream(arq);
  for await (const pedaco of d.body) { if (!out.write(pedaco)) await new Promise((res) => out.once('drain', res)); }
  await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res())));
  return arq;
}

/** Só aceita o pacote assinado pelo desenvolvedor do FUSE-T e notarizado pela Apple. */
async function conferirAssinatura(arq) {
  const assinatura = await run('/usr/sbin/pkgutil', ['--check-signature', arq]);
  const gatekeeper = await run('/usr/sbin/spctl', ['-a', '-vv', '-t', 'install', arq]);
  return assinatura.ok && assinatura.out.includes(`(${TIME_FUSE_T})`) && /Notarization: trusted/.test(assinatura.out) && gatekeeper.ok && /accepted/.test(gatekeeper.out);
}

/** Instala o FUSE-T se ainda não estiver instalado. Devolve true quando ele está pronto para uso. */
async function instalarFuseT({ log = () => {} } = {}) {
  if (fuseInstalled()) return true;
  const arq = await baixar(log);
  try {
    log(t('Verifica della firma di FUSE-T...'));
    if (!(await conferirAssinatura(arq))) throw new Error(t('Il pacchetto di FUSE-T non ha la firma prevista: non è stato installato.'));
    const aviso = t('T-Disk installerà FUSE-T, che permette l\'invio diretto a Telegram senza cache sul disco.');
    const script = `do shell script "/usr/sbin/installer -pkg " & quoted form of ${perScript(arq)} & " -target /" & ${perScript(nomeServer() ? '' : ` && ${COMANDO_NOME}`)} with prompt ${perScript(aviso)} with administrator privileges`;
    const r = await run('/usr/bin/osascript', ['-e', script]);
    if (!r.ok) {
      if (/-128|User cancel/i.test(r.out)) throw new Error(t('Installazione di FUSE-T annullata.'));
      throw new Error(t('Installazione di FUSE-T non riuscita: {e}', { e: r.out.trim() }));
    }
  } finally {
    fs.rm(path.dirname(arq), { recursive: true, force: true }, () => {});
  }
  const ok = fuseInstalled();
  if (ok) log(t('FUSE-T installato.'));
  return ok;
}

/** Fa comparire "T-Disk" al posto di "fuse-t" nella barra laterale del Finder (macOS chiede la password). */
async function usaNomeTDisk() {
  if (nomeServer()) return true;
  const r = await run('/usr/bin/osascript', ['-e', `do shell script ${perScript(COMANDO_NOME)} with prompt ${perScript(t('T-Disk aggiunge il proprio nome a quelli conosciuti dal Mac, per mostrarlo nella barra laterale del Finder.'))} with administrator privileges`]);
  if (!r.ok && !/-128|User cancel/i.test(r.out)) throw new Error(r.out.trim());
  return nomeServer();
}

module.exports = { usaNomeTDisk, instalarFuseT, conferirAssinatura };
