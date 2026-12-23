#!/usr/bin/env node
'use strict';
// T-Disk Server: o mesmo motor do app, sem janela, para servidores Linux (contêiner LXC no Proxmox, Docker).
// Copia nos dias marcados os backups do Proxmox para a unidade e serve a unidade por WebDAV (token obrigatório).
// Tudo se configura na página web (login no Telegram, cópias, criptografia...).
//
//   tdisk-server          serviço (systemd)
//   tdisk-server pagina   endereço da página, com um código para criar (ou trocar) a senha dela
//   tdisk-server stato    o que o serviço está fazendo
//   tdisk-server token    endereço e token da unidade (WebDAV)
//
// Variáveis: TDISK_DADOS (/var/lib/tdisk), TDISK_IDIOMA (it/en/pt), TDISK_PORTA (8092) e TDISK_ENDERECO (127.0.0.1) da
// unidade, TDISK_PAGINA_PORTA (8093) e TDISK_PAGINA_ENDERECO (0.0.0.0), TDISK_PVE_DUMP (pasta dump do Proxmox),
// TDISK_PVE_DESTINO (/Proxmox), TELEDISCO_API_ID e TELEDISCO_API_HASH (se não houver src/chave-api.dat).
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const i18n = require('../src/i18n');
const { t } = i18n;
const { Engine } = require('../src/engine');
const { CopiaProxmox } = require('./copia-proxmox');
const { Pagina } = require('./pagina');
const VERSAO = require('../package.json').version;

const DADOS = process.env.TDISK_DADOS || '/var/lib/tdisk';
const PORTA = Number(process.env.TDISK_PORTA) || 8092;
const ENDERECO = process.env.TDISK_ENDERECO || '127.0.0.1';
const PAGINA_PORTA = Number(process.env.TDISK_PAGINA_PORTA) || 8093;
const PAGINA_ENDERECO = process.env.TDISK_PAGINA_ENDERECO || '0.0.0.0';
const ARQ = path.join(DADOS, 'config.json');

fs.mkdirSync(DADOS, { recursive: true, mode: 0o700 });
// a config tem a sessão do Telegram e a chave da criptografia: só o dono do serviço lê
const lerConfig = () => { try { return JSON.parse(fs.readFileSync(ARQ, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; } };
function salvarConfig(c) {
  const tmp = ARQ + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(c, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, ARQ);
}

const config = lerConfig();
if (!config.servidorToken) { config.servidorToken = crypto.randomBytes(24).toString('hex'); salvarConfig(config); }
i18n.setIdioma(config.idioma || process.env.TDISK_IDIOMA || i18n.doSistema(process.env.LANG || 'it'));

const ipLocal = () => (Object.values(os.networkInterfaces()).flat().find((x) => x && x.family === 'IPv4' && !x.internal) || {}).address || '127.0.0.1';
const visivel = (host) => (host === '0.0.0.0' ? ipLocal() : host);

/** Fala com o serviço que está rodando (ele é o dono da config). */
function pedir(acao) {
  return new Promise((ok, falha) => {
    const req = http.request({ host: '127.0.0.1', port: PAGINA_PORTA, method: 'POST', path: `/api/${acao}`, headers: { Authorization: `Bearer ${config.servidorToken}`, 'Content-Type': 'application/json' } }, (res) => {
      let s = ''; res.on('data', (d) => { s += d; }); res.on('end', () => { const r = JSON.parse(s); if (r.ok) ok(r.data); else falha(new Error(r.error)); });
    });
    req.on('error', () => falha(new Error(t('O serviço não está respondendo: systemctl status tdisk'))));
    req.end('{}');
  });
}

async function servico() {
  const engine = new Engine({
    dataDir: DADOS, rclonePath: '', config,
    saveConfig: (c) => salvarConfig(c),
    log: (linha) => console.log(linha), onState: () => {},
  });
  engine.nomePadrao = 'T-Disk Server';
  engine.opcoesServidor = { host: ENDERECO, port: PORTA, token: config.servidorToken };
  engine.log(`T-Disk Server ${VERSAO} (${DADOS})`);

  let copia = null;
  if (process.env.TDISK_PVE_DUMP) {
    const o = { ligado: true, dias: [0], hora: 6, manter: 4, ...config.proxmoxOpcoes };
    copia = new CopiaProxmox({
      engine, log: engine.log, origem: process.env.TDISK_PVE_DUMP, destino: process.env.TDISK_PVE_DESTINO || '/Proxmox', ...o,
      lerEstado: () => config.proxmox || {}, salvarEstado: (e) => { config.proxmox = e; salvarConfig(config); },
      avisar: (txt) => engine.tg.client.sendMessage('me', { message: txt }), // Mensagens Salvas da própria conta
    });
    copia.iniciar();
  }
  const pagina = new Pagina({ engine, copia, config, salvarConfig: () => salvarConfig(config), token: config.servidorToken, versao: VERSAO, unidade: { endereco: ENDERECO, porta: PORTA } });
  await pagina.listen(PAGINA_PORTA, PAGINA_ENDERECO);
  engine.log(t('Página do T-Disk Server: http://{h}:{p}/', { h: visivel(PAGINA_ENDERECO), p: PAGINA_PORTA }));

  let saindo = false;
  const sair = async () => { if (saindo) return; saindo = true; engine.log(t('Encerrando...')); if (copia) copia.parar(); pagina.close(); await engine.shutdown().catch(() => {}); process.exit(0); };
  process.on('SIGTERM', sair);
  process.on('SIGINT', sair);
  await engine.resume(); // sem login salvo: entra pela página
}

const comandos = {
  avvia: servico,
  async pagina() {
    const { codigo } = await pedir('convite');
    console.log(t('Abra no navegador (vale por 1 hora, uma vez só):') + `\n\n   http://${visivel(PAGINA_ENDERECO)}:${PAGINA_PORTA}/#codice=${codigo}\n`);
  },
  async stato() { console.log(JSON.stringify(await pedir('stato'), null, 2)); },
  token() {
    console.log(t('Endereço: {u}', { u: `http://${visivel(ENDERECO)}:${PORTA}` }));
    console.log(t('Token: {k}', { k: config.servidorToken }));
  },
};
const cmd = process.argv[2] || 'avvia';
if (!Object.hasOwn(comandos, cmd)) { console.error('tdisk-server [avvia|pagina|stato|token]'); process.exit(1); }
Promise.resolve(comandos[cmd]()).catch((e) => { console.error(e.message || e); process.exit(1); });
