'use strict';
// Windows: "Iniciar com o Windows" precisa continuar marcado depois de salvar. Uso: npx electron test/electron-inicio.js
const { app } = require('electron');
app.whenReady().then(() => {
  const { INICIO, iniciaComSistema } = require('../src/inicio')(app);
  const antes = iniciaComSistema();
  app.setLoginItemSettings({ openAtLogin: true, ...INICIO }); const ligado = iniciaComSistema(), comoAntes = app.getLoginItemSettings().openAtLogin;
  app.setLoginItemSettings({ openAtLogin: false, ...INICIO }); const desligado = iniciaComSistema();
  require('fs').writeFileSync('inicio.json', JSON.stringify({ antes, ligado, desligado, semArgumentos: comoAntes }));
  app.exit(ligado === true && desligado === false ? 0 : 1);
});
