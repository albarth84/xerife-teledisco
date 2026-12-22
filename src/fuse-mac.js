'use strict';
// Mac: baixa e instala o FUSE-T, que permite o envio direto (sem cache no disco) com o rclone.
// O pacote oficial vem dos Releases do GitHub e só é instalado se estiver assinado pelo desenvolvedor
// do FUSE-T e notarizado pela Apple. A instalação pede a senha do Mac (janela do próprio macOS).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { t } = require('./i18n');
const { fuseInstalled } = require('./mount-mac');

const REPO = 'macos-fuse-t/fuse-t';
const TIME_FUSE_T = '6DY7Z4SVDZ'; // "Developer ID Installer: alex fishman", quem assina o FUSE-T

const run = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout) + String(stderr) })));

async function baixar(log) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'T-Disk' } });
  if (!r.ok) throw new Error(`GitHub: HTTP ${r.status}`);
  const rel = await r.json();
  const pkg = (rel.assets || []).find((a) => /\.pkg$/i.test(a.name));
  if (!pkg) throw new Error(t('Não achei o instalador do FUSE-T no GitHub.'));
  log(t('Baixando o FUSE-T {v}...', { v: rel.tag_name }));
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
    log(t('Conferindo a assinatura do FUSE-T...'));
    if (!(await conferirAssinatura(arq))) throw new Error(t('O pacote do FUSE-T não tem a assinatura esperada: não foi instalado.'));
    const aviso = t('O T-Disk vai instalar o FUSE-T, que permite o envio direto ao Telegram sem cache no disco.');
    const script = `do shell script "/usr/sbin/installer -pkg " & quoted form of ${JSON.stringify(arq)} & " -target /" with prompt ${JSON.stringify(aviso)} with administrator privileges`;
    const r = await run('/usr/bin/osascript', ['-e', script]);
    if (!r.ok) {
      if (/-128|User cancel/i.test(r.out)) throw new Error(t('Instalação do FUSE-T cancelada.'));
      throw new Error(t('A instalação do FUSE-T falhou: {e}', { e: r.out.trim() }));
    }
  } finally {
    fs.rm(path.dirname(arq), { recursive: true, force: true }, () => {});
  }
  const ok = fuseInstalled();
  if (ok) log(t('FUSE-T instalado.'));
  return ok;
}

module.exports = { instalarFuseT, conferirAssinatura };
