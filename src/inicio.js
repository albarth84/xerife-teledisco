'use strict';
/** Abrir junto com o sistema (usado pelo main.js e pelo teste no Windows). */
module.exports = (app) => {
  const INICIO = process.platform === 'darwin' ? { openAsHidden: true } : { path: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath, args: ['--oculto'] };
  return { INICIO, iniciaComSistema: () => app.getLoginItemSettings(process.platform === 'darwin' ? {} : INICIO).openAtLogin };
};
