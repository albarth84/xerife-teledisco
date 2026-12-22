// Mac sem conta de desenvolvedor Apple: assina o app "ad-hoc" (obrigatório para rodar em Apple Silicon).
// O electron-builder usa --timestamp, que não funciona com assinatura ad-hoc; por isso a assinatura é feita aqui.
'use strict';
const { execFileSync } = require('child_process');
const path = require('path');

exports.default = async function (ctx) {
  if (ctx.electronPlatformName !== 'darwin') return;
  const app = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`);
  execFileSync('xattr', ['-cr', app]); // atributos estendidos (ex.: quarentena) impedem a assinatura
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', app], { stdio: 'inherit' });
};
