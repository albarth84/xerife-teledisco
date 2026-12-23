'use strict';
const { app, BrowserWindow, ipcMain, Tray, Menu, shell, safeStorage, nativeImage, dialog, Notification, powerSaveBlocker } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Engine } = require('./src/engine');
const { spawn } = require('child_process');
const { winfspInstalled } = require('./src/mount');
const i18n = require('./src/i18n');
const { t } = i18n;
const { Atualizador } = require('./src/atualizacao');
const { Backup } = require('./src/backup');

const MAC = process.platform === 'darwin';
const REPO = (/github\.com[/:]([^/]+\/[^/.#]+)/.exec(require('./package.json').repository?.url || '') || [])[1] || 'albarth84/xerife-teledisco';

// O app se chamava "Xerife TeleDisco": continua usando a mesma pasta de dados, para o login salvo não se perder.
if (app.isPackaged) app.setPath('userData', path.join(app.getPath('appData'), 'Xerife TeleDisco'));

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

// Versão portátil: guarda tudo ao lado do .exe
const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
const dataDir = portableDir ? path.join(portableDir, 'TeleDisco-dados') : path.join(app.getPath('userData'), 'dados');
fs.mkdirSync(dataDir, { recursive: true });
const configFile = path.join(dataDir, 'config.json');
const rcloneExe = MAC ? 'rclone' : 'rclone.exe';
const rclonePath = app.isPackaged ? path.join(process.resourcesPath, 'vendor', rcloneExe) : path.join(__dirname, 'vendor', rcloneExe);
const iconPath = path.join(__dirname, 'assets', MAC ? 'icon.png' : 'icon.ico');
const winfspMsi = app.isPackaged ? path.join(process.resourcesPath, 'vendor', 'winfsp.msi') : path.join(__dirname, 'vendor', 'winfsp.msi');

// ---------- Config com segredos cifrados (safeStorage / DPAPI do Windows) ----------
// Login salvo à prova de falhas:
//  - segredos cifrados pelo Windows (DPAPI, só este usuário deste PC abre);
//  - se o DPAPI não estiver disponível, cifra com uma chave local (AES-256-GCM) em vez de texto puro;
//  - se a decifragem falhar uma vez, o valor original é mantido no arquivo (o login não se perde);
//  - cópia de segurança (config.json.bak) usada se o config.json corromper (ex.: queda de energia).
const SECRET_KEYS = ['apiHash', 'session', 'chaveCifra', 'backupSenha'];
const naoLidos = {}; // segredos que não consegui decifrar: preservados como estavam
// Registro em arquivo (dados\registro.log) — ajuda a entender problemas sem precisar de console.
const arqRegistro = path.join(dataDir, 'registro.log');
function registrar(line) {
  try {
    const st = fs.statSync(arqRegistro);
    if (st.size > 1024 * 1024) fs.renameSync(arqRegistro, arqRegistro + '.1');
  } catch {}
  try { fs.appendFileSync(arqRegistro, line + (MAC ? '\n' : '\r\n')); } catch {}
}

function chaveLocal() {
  const p = path.join(dataDir, 'chave-local.bin');
  try { const k = fs.readFileSync(p); if (k.length === 32) return k; } catch {}
  const k = crypto.randomBytes(32);
  fs.writeFileSync(p, k);
  return k;
}
function cifrarSegredo(v) {
  if (safeStorage.isEncryptionAvailable()) return safeStorage.encryptString(v).toString('base64');
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', chaveLocal(), iv);
  const d = Buffer.concat([c.update(v, 'utf8'), c.final()]);
  return 'l1:' + Buffer.concat([iv, c.getAuthTag(), d]).toString('base64');
}
function decifrarSegredo(enc) {
  if (enc.startsWith('l1:')) {
    const b = Buffer.from(enc.slice(3), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', chaveLocal(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  }
  return safeStorage.decryptString(Buffer.from(enc, 'base64'));
}

function lerArquivoConfig() {
  for (const f of [configFile, configFile + '.bak']) {
    try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (f !== configFile) registrar('config.json illeggibile: uso la copia di sicurezza'); return j; }
    catch (e) { if (e.code !== 'ENOENT') registrar(`${path.basename(f)} illeggibile: ${e.message}`); }
  }
  return {};
}

function loadConfig() {
  const raw = lerArquivoConfig();
  const cfg = { ...raw };
  registrar(`--- Avvio v${app.getVersion()} (${app.isPackaged ? 'installata' : 'dev'}) dati=${dataDir} cifra=${safeStorage.isEncryptionAvailable()}`);
  for (const k of SECRET_KEYS) {
    if (raw[k + 'Enc']) {
      try { cfg[k] = decifrarSegredo(raw[k + 'Enc']); registrar(`${k}: letto (${cfg[k].length})`); }
      catch (e) { cfg[k] = ''; naoLidos[k] = raw[k + 'Enc']; registrar(`${k}: impossibile decifrare (lasciato nel file): ${e.message}`); }
      delete cfg[k + 'Enc'];
    } else if (raw[k]) registrar(`${k}: in chiaro (verrà cifrato)`);
  }
  return cfg;
}
function saveConfig(cfg) {
  const out = { ...cfg };
  for (const k of SECRET_KEYS) {
    if (out[k]) { out[k + 'Enc'] = cifrarSegredo(out[k]); delete naoLidos[k]; }
    else if (naoLidos[k]) out[k + 'Enc'] = naoLidos[k]; // não apaga o que não consegui ler
    delete out[k];
  }
  const txt = JSON.stringify(out, null, 2);
  const tmp = configFile + '.tmp';
  fs.writeFileSync(tmp, txt);
  fs.renameSync(tmp, configFile);
  try { fs.writeFileSync(configFile + '.bak', txt); } catch {}
}

let win = null;
let tray = null;
let engine = null;
let backup = null;
let quitting = false;
let config = {};
let atualizador = null;

// ---------- Idioma: automático (do sistema) ou escolhido em Opções ----------
function aplicarIdioma() {
  i18n.setIdioma(config.idioma && config.idioma !== 'auto' ? config.idioma : i18n.doSistema(app.getLocale()));
}

/** Onde a unidade aparece: letra no Windows (T:), pasta no Mac (~/T-Disk). */
const alvo = (m) => (MAC ? m.letter : `${m.letter}:\\`);
const nomeUnidade = (m) => (MAC ? m.letter : `${m.letter}:`);

function send(ch, data) { if (win && !win.isDestroyed()) win.webContents.send(ch, data); }

function createWindow() {
  win = new BrowserWindow({
    width: 1040, height: 700, minWidth: 760, minHeight: 540,
    backgroundColor: '#070b12',
    title: 'T-Disk',
    icon: iconPath,
    autoHideMenuBar: true,
    show: !(process.argv.includes('--oculto') || (MAC && app.getLoginItemSettings().wasOpenedAsHidden)),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  if (process.env.TELEDISCO_SHOT && !app.isPackaged) { // teste: salva print da janela e fecha
    win.webContents.on('did-finish-load', () => setTimeout(async () => {
      // TELEDISCO_TELA=telaOpcoes: mostra essa tela mesmo sem login (só para o print)
      const tela = JSON.stringify(process.env.TELEDISCO_TELA || '');
      if (process.env.TELEDISCO_TELA) await win.webContents.executeJavaScript(`setInterval(() => { document.querySelectorAll('.tela').forEach((s) => s.classList.toggle('oculto', s.id !== ${tela})); document.querySelector('nav').classList.remove('oculto'); }, 30); new Promise((r) => setTimeout(r, 800))`);
      fs.writeFileSync(process.env.TELEDISCO_SHOT, (await win.webContents.capturePage()).toPNG());
      quitting = true; app.exit(0);
    }, 2500));
  }
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
    if (!config.trayHintShown && tray) {
      const msg = MAC ? t('Resta attivo nella barra dei menu. L\'unità rimane montata.') : t('Resta attivo nell\'area di notifica. L\'unità rimane montata.');
      if (MAC) { if (Notification.isSupported()) new Notification({ title: 'T-Disk', body: msg }).show(); }
      else tray.displayBalloon({ title: 'T-Disk', content: msg, iconType: 'info' });
      config.trayHintShown = true; saveConfig(config);
    }
  });
}

function updateTray(state) {
  if (!tray) return;
  const m = state && state.mounted;
  tray.setToolTip(m ? t('T-Disk — unità {u} montata', { u: nomeUnidade(m) }) : 'T-Disk');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: t('Apri T-Disk'), click: () => { win.show(); win.focus(); } },
    m ? { label: MAC ? t('Apri l\'unità nel Finder') : t('Apri l\'unità {u}', { u: nomeUnidade(m) }), click: () => shell.openPath(alvo(m)) } : { label: t('Monta unità'), enabled: state && state.status === 'conectado', click: () => doMount() },
    m ? { label: t('Smonta'), click: () => engine.unmount() } : { type: 'separator' },
    { type: 'separator' },
    { label: t('Esci'), click: () => quitApp() },
  ]));
}

// ---------- WinFsp (vem junto no app): sem ele a unidade fica limitada a arquivos de 50 MB ----------
let instalandoWinfsp = null;
function instalarWinfsp() {
  if (winfspInstalled()) return Promise.resolve(true);
  if (!fs.existsSync(winfspMsi)) return Promise.resolve(false);
  if (instalandoWinfsp) return instalandoWinfsp;
  engine.log(t('Installazione di WinFsp (componente dell\'unità). Conferma il permesso di Windows...'));
  instalandoWinfsp = new Promise((resolve) => {
    const p = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'msiexec.exe'), ['/i', winfspMsi, '/passive', '/norestart'], { windowsHide: false });
    p.on('error', () => resolve(-1));
    p.on('exit', (code) => resolve(code));
  }).then((code) => {
    const ok = winfspInstalled();
    engine.log(ok ? t('WinFsp installato: unità senza limiti di dimensione.') : t('WinFsp non è stato installato (codice {c}). L\'unità funzionerà in modalità limitata.', { c: code }));
    instalandoWinfsp = null;
    engine._emit();
    return ok;
  });
  return instalandoWinfsp;
}

async function doMount(letter) {
  if (engine.mounter.letter) return engine.state();
  // primeira montagem sem WinFsp: instala sozinho (uma vez; depois só pelo botão)
  if (!winfspInstalled() && !config.winfspPerguntado) {
    config.winfspPerguntado = true; saveConfig(config);
    await instalarWinfsp();
  }
  try { return await engine.mount(letter); }
  catch (e) { engine.log(t('Errore durante il montaggio:'), e.message); throw e; }
}

async function quitApp() {
  // o backup em andamento não segura a saída: ele continua de onde parou na próxima vez
  const busy = engine && engine.server && !(backup && backup.rodando) && [...engine.server.active.values()].some((a) => a.type === 'enviando' || a.type === 'recebendo');
  if (busy) {
    const r = await dialog.showMessageBox(win, { type: 'warning', buttons: [t('Aspetta'), t('Esci comunque')], defaultId: 0, cancelId: 0, title: t('Invio in corso'), message: MAC ? t('Ci sono file in invio a Telegram. Se esci, queste copie vengono interrotte e il Finder avviserà che non sono terminate: basterà copiarle di nuovo.') : t('Ci sono file in invio a Telegram. Se esci, queste copie vengono interrotte e Windows avviserà che non sono terminate: basterà copiarle di nuovo.') });
    if (r.response === 0) return;
  }
  quitting = true;
  try { if (backup) await backup.parar(true); await engine.shutdown(); } catch {}
  app.quit();
}

app.whenReady().then(async () => {
  app.setAppUserModelId('tech.xerife.teledisco');
  config = loadConfig();
  aplicarIdioma();
  engine = new Engine({
    dataDir, rclonePath, config,
    saveConfig: (c) => { config = c; saveConfig(c); },
    log: (line) => { console.log(line); registrar(line); },
    onState: (s) => { send('estado', { ...s, atualizacao: atualizador && atualizador.info(), backup: backup && backup.estado() }); updateTray(s); },
  });
  let acordado = null; // durante um backup ou uma restauração o computador não dorme sozinho
  backup = new Backup({
    engine, resticPath: rclonePath.replace(/rclone(\.exe)?$/, 'restic$1'), rclonePath, dirDados: dataDir, log: engine.log,
    config, saveConfig: (c) => saveConfig(c),
    onChange: () => {
      if (backup.rodando && acordado === null) acordado = powerSaveBlocker.start('prevent-app-suspension');
      else if (!backup.rodando && acordado !== null) { powerSaveBlocker.stop(acordado); acordado = null; }
      engine._emit();
    },
    avisar: (msg) => { if (Notification.isSupported()) new Notification({ title: 'T-Disk', body: msg }).show(); },
  });
  backup.iniciar();
  atualizador = new Atualizador({
    repo: REPO, versao: app.getVersion(), pasta: app.getPath('downloads'), portatil: !!portableDir,
    log: engine.log, onChange: () => engine._emit(),
  });
  // confere sozinho ao abrir (depois de 1 minuto) e a cada 6 horas, se a pessoa não desligou
  const conferir = () => { if (config.atualizarAuto !== false && app.isPackaged) atualizador.verificar().catch(() => {}); };
  setTimeout(conferir, 60 * 1000);
  setInterval(conferir, 6 * 3600 * 1000);
  // depois de qualquer login (QR, telefone ou reconexão) monta a unidade sozinho
  engine.onLoggedIn = () => { if (config.autoMount !== false) doMount().then(() => engine.refreshLetters()).catch(() => {}); };
  createWindow();
  // Mac: ícone pequeno na barra de menus (o clique abre o menu, como os outros apps de lá)
  tray = new Tray(MAC ? nativeImage.createFromPath(iconPath).resize({ width: 18, height: 18 }) : nativeImage.createFromPath(iconPath));
  if (!MAC) tray.on('click', () => { win.show(); win.focus(); });
  updateTray(engine.state());
  engine.refreshLetters();

  // reconecta sozinho e monta se estava configurado
  try {
    await engine.resume();
  } catch (e) { engine.log('Riconnessione non riuscita:', e.message); }
  engine.refreshLetters();
});

app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });
app.on('activate', () => { if (win) { win.show(); win.focus(); } }); // Mac: clique no ícone do Dock
app.on('before-quit', (e) => { if (!quitting) { e.preventDefault(); quitApp(); } });

// ---------- IPC (só invoke; o renderer não tem Node) ----------
const wrap = (fn) => async (_e, ...args) => {
  try { return { ok: true, data: await fn(...args) }; }
  catch (e) { const m = traduz(e); if (engine) engine.log('Errore:', m); return { ok: false, error: m }; }
};
function traduz(e) {
  const m = e.errorMessage || e.message || String(e);
  const map = {
    PHONE_NUMBER_INVALID: 'Numero di telefono non valido. Inseriscilo con il prefisso, es.: +39 333 123 4567',
    PHONE_CODE_INVALID: 'Codice errato.',
    PHONE_CODE_EXPIRED: 'Il codice è scaduto. Richiedine un altro.',
    PASSWORD_HASH_INVALID: 'Password della verifica in due passaggi errata.',
    API_ID_INVALID: 'Questa copia di T-Disk ha una chiave dell\'app non valida. Scarica la versione più recente.',
    FLOOD_WAIT: 'Troppi tentativi. Attendi qualche minuto.',
    PHONE_NUMBER_BANNED: 'Questo numero è stato bloccato da Telegram.',
  };
  for (const k of Object.keys(map)) if (m.includes(k)) return t(map[k]);
  return m;
}

ipcMain.handle('estado', wrap(async () => ({ ...engine.state(), atualizacao: atualizador.info(), backup: backup.estado() })));
// ---------- backup deste computador ----------
ipcMain.handle('bkSenha', wrap((senha, nome) => backup.definirSenha(senha, nome)));
ipcMain.handle('bkConfigurar', wrap((o) => backup.configurar(o)));
ipcMain.handle('bkSugeridas', wrap(() => backup.adicionarPastas(['desktop', 'documents', 'pictures'].map((k) => app.getPath(k)).filter((p) => fs.existsSync(p)))));
ipcMain.handle('bkAdicionar', wrap(async () => {
  const r = await dialog.showOpenDialog(win, { title: t('Cartelle per il backup'), properties: ['openDirectory', 'multiSelections'] });
  if (!r.canceled) backup.adicionarPastas(r.filePaths);
}));
ipcMain.handle('bkTirar', wrap((p) => backup.tirarPasta(p)));
ipcMain.handle('bkFazer', wrap(() => { if (engine.status !== 'conectado' && engine.status !== 'montado') throw new Error(t('Connettiti prima a Telegram.')); backup.fazer().catch((e) => { engine.log(e.message); send('erro', e.message); }); }));
ipcMain.handle('bkParar', wrap(() => backup.parar()));
ipcMain.handle('bkVersoes', wrap(() => backup.versoes()));
ipcMain.handle('bkListar', wrap((id, pasta) => backup.listar(id, pasta)));
// prévia: no Mac o Quick Look do sistema; no Windows abre no programa padrão, só tipos que não executam nada
const VER_WIN = /\.(jpe?g|png|gif|bmp|webp|tiff?|hei[cf]|avif|mp4|mov|m4v|avi|mkv|mp3|m4a|wav|flac|pdf|txt|md|csv|log|rtf|docx?|xlsx?|pptx?|odt|ods)$/i;
ipcMain.handle('bkVer', wrap(async (id, caminho, tam) => {
  if (tam > 1e9) throw new Error(t('File troppo grande per l\'anteprima: usa Ripristina.'));
  if (!MAC && !VER_WIN.test(caminho)) throw new Error(t('Questo tipo di file non ha un\'anteprima: usa Ripristina.'));
  const arq = await backup.extrairPrevia(id, caminho);
  if (MAC) win.previewFile(arq, path.basename(arq)); else { const e = await shell.openPath(arq); if (e) throw new Error(e); }
}));
ipcMain.handle('bkBuscar', wrap((id, texto) => backup.buscar(id, texto)));
ipcMain.handle('bkRestaurar', wrap(async (id, grupos) => { // grupos: [[pasta, [nomes]]]
  const r = await dialog.showOpenDialog(win, { title: t('Dove mettere i file ripristinati'), buttonLabel: t('Ripristina qui'), properties: ['openDirectory', 'createDirectory'], defaultPath: app.getPath('desktop') });
  if (r.canceled) return null;
  let arquivos = 0;
  for (const [pasta, nomes] of grupos) arquivos += (await backup.restaurar(id, pasta, nomes, r.filePaths[0])).arquivos;
  shell.openPath(r.filePaths[0]);
  return { arquivos, destino: r.filePaths[0] };
}));
ipcMain.handle('enviarCodigo', wrap((phone) => engine.sendCode(phone)));
ipcMain.handle('entrar', wrap((code) => engine.signIn(code)));
ipcMain.handle('senha', wrap((pw) => engine.checkPassword(pw)));
ipcMain.handle('qrIniciar', wrap(() => { engine.startQr().catch((e) => send('erro', traduz(e))); return true; }));
ipcMain.handle('qrCancelar', wrap(() => engine.cancelQr()));
ipcMain.handle('pararReconexao', wrap(() => engine.pararReconexao()));
ipcMain.handle('limparPrevias', wrap(() => engine.limparPrevias()));
ipcMain.handle('montar', wrap((letter) => doMount(letter)));
ipcMain.handle('desmontar', wrap(() => engine.unmount()));
ipcMain.handle('instalarWinfsp', wrap(async () => {
  const ok = await instalarWinfsp();
  if (!ok) throw new Error(t('WinFsp non è stato installato. Riprova e fai clic su "Sì" quando Windows chiede il permesso.'));
  // estava no modo limitado: remonta no modo completo
  if (!MAC && engine.mounter.letter && engine.mounter.mode !== 'rclone') { const L = engine.mounter.letter; await engine.unmount(); await doMount(L); }
  return true;
}));
// Mac: instala o FUSE-T e, se a unidade estava no modo NFS, monta de novo com o envio direto
ipcMain.handle('instalarFuse', wrap(async () => {
  if (!MAC) return { remontado: false };
  const ok = await require('./src/fuse-mac').instalarFuseT({ log: engine.log });
  if (!ok) throw new Error(t('FUSE-T non è stato installato.'));
  if (engine.mounter.mode !== 'nfs') return { remontado: false };
  const ocupado = engine.server && [...engine.server.active.values()].some((a) => a.type === 'enviando');
  if (ocupado) return { remontado: 'depois' };
  await engine.unmount();
  await doMount();
  return { remontado: true };
}));
ipcMain.handle('abrirUnidade', wrap(() => { if (engine.mounter.letter) shell.openPath(alvo(engine.mounter)); }));
ipcMain.handle('letras', wrap(() => engine.refreshLetters()));
ipcMain.handle('backup', wrap(() => engine.backupNow()));
ipcMain.handle('conversas', wrap(() => engine.listarConversas()));
ipcMain.handle('salvarSync', wrap((o) => engine.salvarSync(o)));
ipcMain.handle('sincronizar', wrap(() => { engine.sincronizar().catch((e) => send('erro', traduz(e))); return true; }));
ipcMain.handle('buscarMudancas', wrap(() => engine.buscarMudancas()));
ipcMain.handle('eliminaCanale', wrap((k) => engine.eliminaCanale(k)));
ipcMain.handle('reativarPasta', wrap((k) => engine.reativarPasta(k)));
ipcMain.handle('sair', wrap(async () => { await engine.logout(); }));
ipcMain.handle('abrirDados', wrap(() => shell.openPath(dataDir)));
// No Windows é preciso perguntar com o mesmo caminho e argumentos usados ao ligar: sem eles o Electron responde
// sempre "desligado", a opção aparece desmarcada e o próximo Salvar desliga de verdade.
const { INICIO, iniciaComSistema } = require('./src/inicio')(app);
ipcMain.handle('opcoes', wrap(() => ({
  autoMount: config.autoMount !== false,
  autoStart: iniciaComSistema(),
  idioma: config.idioma || 'auto',
  idiomas: i18n.IDIOMAS,
  nomeDispositivo: engine.nomeDispositivo(),
  atualizarAuto: config.atualizarAuto !== false,
  pontoMontagem: MAC ? (config.pontoMontagem || require('./src/mount-mac').pontoPadrao()) : null,
  cacheSizeGB: config.cacheSizeGB || 10,
  miniaturas: config.miniaturas !== false,
  modoEnvio: config.modoEnvio === 'cache' ? 'cache' : 'direto',
  cachePreviasMB: engine._limitePrevias(),
  pastaCache: engine._pastaCache(),
  pastaCachePadrao: !config.pastaCache,
  portable: !!portableDir,
})));
ipcMain.handle('salvarOpcoes', wrap(async (o) => {
  if ('autoMount' in o) config.autoMount = !!o.autoMount;
  if ('cacheSizeGB' in o) engine.setCacheSize(o.cacheSizeGB);
  if ('miniaturas' in o) engine.setMiniaturas(o.miniaturas);
  if ('autoStart' in o) app.setLoginItemSettings({ openAtLogin: !!o.autoStart, ...INICIO });
  if ('atualizarAuto' in o) config.atualizarAuto = !!o.atualizarAuto;
  if ('idioma' in o && o.idioma !== (config.idioma || 'auto')) { config.idioma = o.idioma; aplicarIdioma(); updateTray(engine.state()); engine._emit(); }
  if ('nomeDispositivo' in o) return engine.setNomeDispositivo(o.nomeDispositivo);
  saveConfig(config);
  const remontar = engine.setOpcoesCache({ modoEnvio: o.modoEnvio, cachePreviasMB: o.cachePreviasMB, pastaCache: o.pastaCache });
  if (remontar) {
    const ocupado = engine.server && [...engine.server.active.values()].some((a) => a.type === 'enviando');
    if (ocupado) return { remontar: 'depois' };
    const L = engine.mounter.letter;
    await engine.unmount();
    await doMount(L);
    return { remontar: 'feito' };
  }
  return true;
}));
ipcMain.handle('escolherPastaCache', wrap(async () => {
  const r = await dialog.showOpenDialog(win, { title: t('Cartella della cache di T-Disk'), properties: ['openDirectory', 'createDirectory'], defaultPath: engine._pastaCache() });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0];
  const dentro = MAC ? engine.mounter.letter && (p + '/').startsWith(engine.mounter.letter + '/') : engine.mounter.letter && p.toUpperCase().startsWith(engine.mounter.letter + ':');
  if (dentro) throw new Error(t('La cache non può stare dentro l\'unità di T-Disk.'));
  return path.join(p, 'TeleDisco-cache');
}));
ipcMain.handle('cifraLigar', wrap((senha) => engine.ligarCifra(senha)));
ipcMain.handle('cifraDesligar', wrap(() => engine.desligarCifra()));
ipcMain.handle('cifraDesbloquear', wrap((senha) => engine.desbloquearCifra(senha)));
ipcMain.handle('cifraTrocar', wrap((atual, nova) => engine.trocarSenhaCifra(atual, nova)));

// ---------- Mac: pasta onde a unidade aparece ----------
ipcMain.handle('escolherPontoMontagem', wrap(async () => {
  const r = await dialog.showOpenDialog(win, { title: t('Cartella dell\'unità T-Disk'), message: t('Scegli una cartella vuota: l\'unità apparirà al suo interno.'), properties: ['openDirectory', 'createDirectory'], defaultPath: config.pontoMontagem || app.getPath('home') });
  if (r.canceled || !r.filePaths[0]) return null;
  if (engine.mounter.letter) throw new Error(t('Smonta l\'unità prima di cambiare cartella.'));
  config.pontoMontagem = r.filePaths[0];
  saveConfig(config);
  return config.pontoMontagem;
}));

// ---------- Atualizações (Releases do GitHub) ----------
ipcMain.handle('atualizacaoVerificar', wrap(() => atualizador.verificar()));
ipcMain.handle('atualizacaoPagina', wrap(() => { const n = atualizador.info().nova; shell.openExternal(n ? n.pagina : `https://github.com/${REPO}/releases`); }));
ipcMain.handle('atualizacaoInstalar', wrap(async () => {
  const arq = atualizador.info().baixado || await atualizador.baixar();
  if (MAC) {
    // abre o .dmg: a pessoa arrasta o app para Aplicativos e abre de novo
    await shell.openPath(arq);
    return { feito: 'dmg' };
  }
  if (portableDir) { shell.showItemInFolder(arq); return { feito: 'pasta' }; } // portátil: só troca o .exe
  const r = await dialog.showMessageBox(win, { type: 'question', buttons: [t('Installa ora'), t('Più tardi')], defaultId: 0, cancelId: 1, title: t('Aggiornamento pronto'), message: t('T-Disk verrà chiuso (l\'unità viene smontata) e si aprirà il programma di installazione della nuova versione.') });
  if (r.response !== 0) return { feito: 'adiado' };
  spawn(arq, [], { detached: true, stdio: 'ignore' }).unref();
  setTimeout(() => { quitting = true; Promise.resolve(backup && backup.parar(true)).then(() => engine.shutdown()).catch(() => {}).finally(() => app.quit()); }, 500);
  return { feito: 'instalando' };
}));
