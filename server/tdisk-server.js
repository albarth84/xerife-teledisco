#!/usr/bin/env node
'use strict';
// T-Disk Server: o mesmo motor do app, sem janela, para servidores Linux (contêiner LXC no Proxmox, Docker).
// Serve a unidade por WebDAV (token obrigatório): o host do Proxmox monta a pasta /Proxmox como storage de backup
// (server/host) e o vzdump grava direto no Telegram. Login, criptografia e o resto ficam na página web.
//
//   tdisk-server          serviço (systemd)
//   tdisk-server pagina   endereço da página, com um código para criar (ou trocar) a senha dela
//   tdisk-server stato    o que o serviço está fazendo
//   tdisk-server accesso <nome> <ip>   deixa um computador da rede gravar backups em /Backup/<nome> (e só ali)
//   tdisk-server token    endereço e token da unidade (WebDAV)
//
// Variáveis: TDISK_DADOS (/var/lib/tdisk), TDISK_IDIOMA (it/en/pt), TDISK_PORTA (8092) e TDISK_ENDERECO (127.0.0.1) da
// unidade, TDISK_SOCKET (socket Unix da unidade, para o host do Proxmox), TDISK_PAGINA_PORTA (8093) e
// TDISK_PAGINA_ENDERECO (0.0.0.0), TELEDISCO_API_ID e TELEDISCO_API_HASH (se não houver src/chave-api.dat).
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const i18n = require('../src/i18n');
const { t } = i18n;
const { Engine } = require('../src/engine');
const { Navegador } = require('./navegador');
const { Pagina } = require('./pagina');
const { Agentes } = require('./agentes');
const { Aggiornamento } = require('./aggiornamento');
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
function pedir(acao, dados) {
  return new Promise((ok, falha) => {
    const req = http.request({ host: '127.0.0.1', port: PAGINA_PORTA, method: 'POST', path: `/api/${acao}`, headers: { Authorization: `Bearer ${config.servidorToken}`, 'Content-Type': 'application/json' } }, (res) => {
      let s = ''; res.on('data', (d) => { s += d; }); res.on('end', () => { const r = JSON.parse(s); if (r.ok) ok(r.data); else falha(new Error(r.error)); });
    });
    req.on('error', () => falha(new Error(t('Il servizio non risponde: systemctl status tdisk'))));
    req.end(JSON.stringify(dados || {}));
  });
}

async function servico() {
  const engine = new Engine({
    dataDir: DADOS, rclonePath: '', config,
    saveConfig: (c) => salvarConfig(c),
    log: (linha) => console.log(linha), onState: () => {},
  });
  engine.nomePadrao = 'T-Disk Server';
  config.acessos = config.acessos || [];
  // i backup che Proxmox elimina per la conservazione non passano dal cestino
  engine.opcoesServidor = { semCestino: (p) => /^\/Proxmox\/dump\/./.test(p), acessos: config.acessos, host: ENDERECO, port: PORTA, socket: process.env.TDISK_SOCKET, token: config.servidorToken };
  engine.log(`T-Disk Server ${VERSAO} (${DADOS})`);

  const agentes = new Agentes({ config, salvarConfig: () => salvarConfig(config), log: engine.log, avisar: (txt) => engine.tg.client.sendMessage('me', { message: txt }) }); // Mensagens Salvas da própria conta
  agentes.iniciar();
  const bin = (n) => [`/opt/tdisk/bin/${n}`, path.join(__dirname, '..', 'vendor', n)].find((p) => fs.existsSync(p)) || n;
  const navegador = new Navegador({ engine, resticPath: bin('restic'), rclonePath: bin('rclone'), dirCache: path.join(DADOS, 'cache-restic') });
  const aggiornamento = new Aggiornamento({ engine, dados: DADOS, config, salvarConfig: () => salvarConfig(config) }); aggiornamento.iniciar();
  const pagina = new Pagina({ aggiornamento, engine, agentes, navegador, config, salvarConfig: () => salvarConfig(config), token: config.servidorToken, versao: VERSAO, unidade: { endereco: ENDERECO, porta: PORTA } });
  await pagina.listen(PAGINA_PORTA, PAGINA_ENDERECO);
  engine.log(t('Pagina di T-Disk Server: http://{h}:{p}/', { h: visivel(PAGINA_ENDERECO), p: PAGINA_PORTA }));

  let saindo = false;
  const sair = async () => { if (saindo) return; saindo = true; engine.log(t('Chiusura in corso...')); agentes.parar(); aggiornamento.parar(); pagina.close(); navegador.fecharTudo(); await engine.shutdown().catch(() => {}); process.exit(0); };
  process.on('SIGTERM', sair);
  process.on('SIGINT', sair);
  await engine.resume(); // sem login salvo: entra pela página
}

const comandos = {
  avvia: servico,
  async pagina() {
    const { codigo } = await pedir('convite');
    console.log(t('Apri nel browser (vale 1 ora, una volta sola):') + `\n\n   http://${visivel(PAGINA_ENDERECO)}:${PAGINA_PORTA}/#codice=${codigo}\n`);
  },
  async accesso() {
    const { token, raiz } = await pedir('accesso', { nome: process.argv[3], ip: process.argv[4] });
    console.log(`url = http://${visivel(ENDERECO)}:${PORTA}${raiz}\nbearer_token = ${token}\n# pagina = http://${visivel(PAGINA_ENDERECO)}:${PAGINA_PORTA}`);
  },
  async stato() { console.log(JSON.stringify(await pedir('stato'), null, 2)); },
  token() {
    console.log(t('Indirizzo: {u}', { u: `http://${visivel(ENDERECO)}:${PORTA}` }));
    console.log(t('Token: {k}', { k: config.servidorToken }));
  },
};
const cmd = process.argv[2] || 'avvia';
if (!Object.hasOwn(comandos, cmd)) { console.error('tdisk-server [avvia|pagina|stato|accesso|token]'); process.exit(1); }
Promise.resolve(comandos[cmd]()).catch((e) => { console.error(e.message || e); process.exit(1); });
