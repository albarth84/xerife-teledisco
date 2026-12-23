#!/usr/bin/env node
'use strict';
// T-Disk Server: o mesmo motor do app, sem janela, para servidores Linux (contêiner LXC no Proxmox, Docker).
// Copia toda semana os backups do Proxmox para a unidade e serve a unidade por WebDAV (token obrigatório).
//
//   tdisk-server login   entra no Telegram (QR Code no terminal) e desbloqueia a criptografia, se houver
//   tdisk-server         serviço (systemd): entra com o login salvo e serve a unidade
//   tdisk-server stato   mostra o que o serviço está fazendo
//   tdisk-server copia   começa agora a cópia dos backups do Proxmox
//   tdisk-server token   mostra o endereço e o token da unidade (WebDAV)
//
// Variáveis: TDISK_DADOS (padrão /var/lib/tdisk), TDISK_PORTA (8092), TDISK_ENDERECO (127.0.0.1), TDISK_IDIOMA (it/en/pt),
// TDISK_PVE_DUMP (pasta dump do Proxmox), TDISK_PVE_DESTINO (/Proxmox), TDISK_PVE_MANTER (4), TDISK_PVE_DIA (0 = domingo), TDISK_PVE_HORA (6),
// TELEDISCO_API_ID e TELEDISCO_API_HASH (chave do app em my.telegram.org; nunca vai no pacote).
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const QRCode = require('qrcode');
const i18n = require('../src/i18n');
const { t } = i18n;
const { Engine } = require('../src/engine');
const http = require('http');
const { CopiaProxmox } = require('./copia-proxmox');
const VERSAO = require('../package.json').version;

const DADOS = process.env.TDISK_DADOS || '/var/lib/tdisk';
const PORTA = Number(process.env.TDISK_PORTA) || 8092;
const ENDERECO = process.env.TDISK_ENDERECO || '127.0.0.1';
const ARQ = path.join(DADOS, 'config.json');
i18n.setIdioma(process.env.TDISK_IDIOMA || i18n.doSistema(process.env.LANG || 'it'));

fs.mkdirSync(DADOS, { recursive: true, mode: 0o700 });
// a config tem a sessão do Telegram e a chave da criptografia: só o dono do serviço lê
const lerConfig = () => { try { return JSON.parse(fs.readFileSync(ARQ, 'utf8')); } catch { return {}; } };
function salvarConfig(c) {
  const tmp = ARQ + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(c, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, ARQ);
}

let config = lerConfig();
if (!config.servidorToken) { config.servidorToken = crypto.randomBytes(24).toString('hex'); salvarConfig(config); }

const log = (linha) => console.log(linha);

let copia = null; // cópia dos backups do Proxmox

/** API em /.tdisk/ (mesmo token da unidade). */
async function api(engine, req, res, p) {
  const json = (codigo, obj) => { res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  if (req.method === 'GET' && p === '/stato') {
    const s = engine.state();
    return json(200, { versione: VERSAO, stato: s.status, utente: s.user, file: s.stats.files, byte: s.stats.bytes, attivita: s.activity, cifra: s.cifra.ligado, proxmox: copia ? { inCorso: !!copia.rodando, ...copia.lerEstado() } : null });
  }
  if (req.method === 'POST' && p === '/copia') {
    if (!copia) return json(404, { errore: t('Defina TDISK_PVE_DUMP para copiar os backups do Proxmox.') });
    copia.copiar().catch((e) => log(e.message));
    return json(202, { avviata: true });
  }
  return json(404, { errore: 'API?' });
}

function novoMotor() {
  const engine = new Engine({
    dataDir: DADOS, rclonePath: '', config,
    saveConfig: (c) => { config = c; salvarConfig(c); },
    log, onState: () => {},
  });
  engine.opcoesServidor = { host: ENDERECO, port: PORTA, token: config.servidorToken, api: (req, res, p) => api(engine, req, res, p) };
  return engine;
}

function perguntar(texto, oculto) {
  return new Promise((ok) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (oculto) rl._writeToOutput = (s) => { if (s.startsWith(texto)) rl.output.write(texto); };
    rl.question(texto, (r) => { rl.close(); if (oculto) process.stdout.write('\n'); ok(r); });
  });
}

const esperar = (cond, ms = 500) => new Promise((ok) => { const i = setInterval(() => { if (cond()) { clearInterval(i); ok(); } }, ms); });

/** Página temporária com o QR (só durante o login, em um endereço que não dá para adivinhar). */
function paginaQr(lerQr) {
  const chave = '/' + crypto.randomBytes(9).toString('base64url');
  const srv = http.createServer((req, res) => {
    if (req.url !== chave) { res.writeHead(404); return res.end(); }
    const qr = lerQr();
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' });
    // recarrega a cada 3 s: o Telegram troca o código a cada 30 s
    res.end(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>T-Disk</title><body style="font:18px system-ui;text-align:center;margin-top:8vh;background:#fff;color:#111">${qr ? `<img src="${qr.dataUrl}" width="360" height="360" alt="QR">` : ''}<p>${t('Telegram > Configurações > Dispositivos > Conectar dispositivo')}</p><p>${t('Quando esta página parar de responder, o código foi aceito: volte ao terminal.')}</p>`);
  });
  return new Promise((ok, falha) => {
    srv.on('error', falha);
    srv.listen(PORTA + 1, '0.0.0.0', () => ok({ url: `http://${ipLocal()}:${PORTA + 1}${chave}`, fechar: () => { srv.close(); srv.closeAllConnections(); } }));
  });
}

const ipLocal = () => (Object.values(os.networkInterfaces()).flat().find((x) => x && x.family === 'IPv4' && !x.internal) || {}).address || '127.0.0.1';

async function login() {
  if (!require('../src/chave-api').lerChaveEmbutida()) throw new Error(t('Defina TELEDISCO_API_ID e TELEDISCO_API_HASH (my.telegram.org) em /etc/tdisk/tdisk.env.'));
  const engine = novoMotor();
  let ultimo = null;
  const pagina = await paginaQr(() => engine.qr);
  console.log('\n' + t('Abra esta página no navegador e leia o QR Code com o celular (Telegram > Configurações > Dispositivos > Conectar dispositivo):') + `\n\n   ${pagina.url}\n`);
  // também no terminal, se couber: dois espaços coloridos por quadrado (com os meios blocos, a fonte de alguns terminais deixa frestas)
  engine.onState = async (s) => {
    if (s.qr && s.qr.url !== ultimo) {
      ultimo = s.qr.url;
      const qr = await QRCode.toString(s.qr.url, { type: 'terminal' });
      if ((process.stdout.columns || 0) >= qr.split('\n').length * 2) console.log('\n' + qr);
    }
  };
  const r = await engine.startQr();
  pagina.fechar();
  if (r && r.needPassword) {
    for (;;) {
      try { await engine.checkPassword(await perguntar(t('Senha da verificação em duas etapas do Telegram: '), true)); break; } catch (e) { console.log(e.message); }
    }
  }
  await esperar(() => engine.status === 'conectado');
  // contas com criptografia: o servidor precisa da senha para abrir os arquivos e enviar os backups cifrados
  if (engine.index.meta.cifra) {
    for (;;) {
      try { await engine.ligarCifra(await perguntar(t('Senha da criptografia do T-Disk: '), true)); break; } catch (e) { console.log(e.message); }
    }
  }
  await engine.backupNow().catch(() => {});
  await engine.shutdown();
  console.log('\n' + t('Pronto. Inicie o serviço: systemctl enable --now tdisk'));
  process.exit(0);
}

function mostrarToken() {
  console.log(t('Endereço: {u}', { u: `http://${ENDERECO === '0.0.0.0' ? ipLocal() : ENDERECO}:${PORTA}` }));
  console.log(t('Token: {k}', { k: config.servidorToken }));
}

/** Fala com o serviço que está rodando. */
function pedir(method, p) {
  return new Promise((ok, falha) => {
    const req = http.request({ host: '127.0.0.1', port: PORTA, method, path: `/.tdisk${p}`, headers: { Authorization: `Bearer ${config.servidorToken}` } }, (res) => {
      let s = ''; res.on('data', (d) => { s += d; }); res.on('end', () => { console.log(JSON.stringify(JSON.parse(s), null, 2)); ok(); });
    });
    req.on('error', () => falha(new Error(t('O serviço não está respondendo: systemctl status tdisk'))));
    req.end();
  });
}

async function servico() {
  if (!config.session) { console.error(t('Sem login: rode "tdisk-server login" primeiro.')); process.exit(2); }
  const engine = novoMotor();
  log(`T-Disk Server ${VERSAO} (${DADOS})`);
  if (!(await engine.resume())) { console.error(t('O Telegram encerrou a sessão: rode "tdisk-server login" de novo.')); process.exit(2); }
  log(t('Unidade na rede: http://{h}:{p}/ (WebDAV, token obrigatório)', { h: ENDERECO, p: PORTA }));
  if (process.env.TDISK_PVE_DUMP) {
    const num = (k, padrao) => (process.env[k] === undefined || process.env[k] === '' ? padrao : Number(process.env[k]));
    copia = new CopiaProxmox({
      engine, log, origem: process.env.TDISK_PVE_DUMP, destino: process.env.TDISK_PVE_DESTINO || '/Proxmox',
      manter: num('TDISK_PVE_MANTER', 4), dia: num('TDISK_PVE_DIA', 0), hora: num('TDISK_PVE_HORA', 6),
      lerEstado: () => config.proxmox || {}, salvarEstado: (e) => { config.proxmox = e; salvarConfig(config); },
      avisar: (txt) => engine.tg.client.sendMessage('me', { message: txt }), // Mensagens Salvas da própria conta
    });
    copia.iniciar();
  }
  let saindo = false;
  const sair = async () => { if (saindo) return; saindo = true; log(t('Encerrando...')); if (copia) copia.parar(); await engine.shutdown().catch(() => {}); process.exit(0); };
  process.on('SIGTERM', sair);
  process.on('SIGINT', sair);
}

const cmd = process.argv[2] || 'avvia';
const comandos = { login, token: () => mostrarToken(), stato: () => pedir('GET', '/stato'), copia: () => pedir('POST', '/copia'), avvia: servico, start: servico };
if (!comandos[cmd]) { console.error('tdisk-server [login|stato|copia|token|avvia]'); process.exit(1); }
Promise.resolve(comandos[cmd]()).catch((e) => { console.error(e.message || e); process.exit(1); });
