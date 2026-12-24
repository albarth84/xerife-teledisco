'use strict';
// Motor do T-Disk para os apps nativos (Swift no Mac, C# no Windows). O app abre este processo e conversa por
// linhas JSON na entrada e na saída padrão; se o app fechar, o motor desmonta a unidade e sai sozinho.
//   app -> motor  { id, m, a: [...] }          resposta { id, ok, data | error }
//   motor -> app  { ev, data }                 estado, erro, notificacao
//   motor -> app  { pede, m, a }               o app responde { resposta, data } (janelas de escolher pasta etc.)
// A primeira mensagem é "inicio", com a chave guardada no sistema.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
// a saída padrão é só do protocolo: bibliotecas que escrevem no console vão para a de erros
for (const k of ['log', 'info', 'warn', 'debug']) console[k] = (...a) => process.stderr.write(a.join(' ') + '\n');

const i18n = require('../src/i18n');
const { t } = i18n;
const { Engine } = require('../src/engine');
const { Atualizador } = require('../src/atualizacao');
const { Backup } = require('../src/backup');
const { Nuvem } = require('../src/nuvem');
const { winfspInstalled } = require('../src/mount');
const { Config } = require('./segredos');
const pacote = require('../package.json');

const MAC = process.platform === 'darwin';
const REPO = (/github\.com[/:]([^/]+\/[^/.#]+)/.exec(pacote.repository?.url || '') || [])[1] || 'albarth84/xerife-teledisco';
const enviar = (o) => { try { process.stdout.write(JSON.stringify(o) + '\n'); } catch {} };
const evento = (ev, data) => enviar({ ev, data });
let nPede = 0; const pedidos = new Map();
const pedir = (m, ...a) => new Promise((ok) => { const n = ++nPede; pedidos.set(n, ok); enviar({ pede: n, m, a }); });

let o, cfg, config, engine, backup, atualizador, nuvem, saindo = false;
const vendor = (n) => path.join(o.vendor, n + (MAC ? '' : '.exe'));

function registrar(linha) {
  const arq = path.join(o.dados, 'registro.log');
  try { if (fs.statSync(arq).size > 1024 * 1024) fs.renameSync(arq, arq + '.1'); } catch {}
  try { fs.appendFileSync(arq, linha + (MAC ? '\n' : '\r\n')); } catch {}
}
function aplicarIdioma() {
  const l = i18n.setIdioma(config.idioma && config.idioma !== 'auto' ? config.idioma : i18n.doSistema(o.idioma || 'it'));
  evento('idioma', { idioma: l, textos: require(`../src/idiomas/${l}`) });
}
const ocupado = () => !!(engine.server && [...engine.server.active.values()].some((a) => a.type === 'enviando'));
const estado = () => ({ ...engine.state(), atualizacao: atualizador && atualizador.info(), backup: backup && backup.estado(), dispositivo: engine.nomeDispositivo() });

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

let instalandoWinfsp = null;
function instalarWinfsp() {
  const msi = path.join(o.vendor, 'winfsp.msi');
  if (winfspInstalled()) return Promise.resolve(true);
  if (!fs.existsSync(msi)) return Promise.resolve(false);
  if (instalandoWinfsp) return instalandoWinfsp;
  engine.log(t('Installazione di WinFsp (componente dell\'unità). Conferma il permesso di Windows...'));
  instalandoWinfsp = new Promise((resolve) => {
    const p = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'msiexec.exe'), ['/i', msi, '/passive', '/norestart'], { windowsHide: false });
    p.on('error', () => resolve(-1)); p.on('exit', resolve);
  }).then((c) => {
    const ok = winfspInstalled();
    engine.log(ok ? t('WinFsp installato: unità senza limiti di dimensione.') : t('WinFsp non è stato installato (codice {c}). L\'unità funzionerà in modalità limitata.', { c }));
    instalandoWinfsp = null; engine._emit();
    return ok;
  });
  return instalandoWinfsp;
}
async function montar(letra) {
  if (engine.mounter.letter) return;
  if (!MAC && !winfspInstalled() && !config.winfspPerguntado) { config.winfspPerguntado = true; cfg.salvar(config); await instalarWinfsp(); }
  try { await engine.mount(letra); } catch (e) { engine.log(t('Errore durante il montaggio:'), e.message); throw e; }
}
async function remontar() {
  if (ocupado()) return 'depois';
  const l = engine.mounter.letter;
  await engine.unmount(); await montar(l);
  return 'feito';
}

async function encerrar() {
  if (saindo) return; saindo = true;
  // nunca fica preso: se algo travar ao desmontar, sai assim mesmo
  setTimeout(() => process.exit(1), 60000).unref();
  try { if (nuvem) nuvem.parar(); if (backup) await backup.parar(true); if (engine) await engine.shutdown(); } catch {}
  process.exit(0);
}

const acoes = {
  async inicio(op) {
    o = op;
    fs.mkdirSync(o.dados, { recursive: true });
    registrar(`--- Avvio v${pacote.version} (nativa ${process.platform}-${process.arch}) dati=${o.dados}`);
    cfg = new Config(o.dados, { chave: o.chave, antiga: o.chaveAntiga, log: registrar });
    if (!o.chaveAntiga && !o.semChaveAntiga && cfg.precisaChaveAntiga()) return { precisaChaveAntiga: true };
    config = cfg.ler();
    aplicarIdioma();
    engine = new Engine({ dataDir: o.dados, rclonePath: vendor('rclone'), config, saveConfig: (c) => cfg.salvar(c), log: registrar, onState: () => evento('estado', estado()) });
    atualizador = new Atualizador({ repo: REPO, versao: pacote.version, pasta: o.downloads || path.join(os.homedir(), 'Downloads'), portatil: !!o.portatil, log: engine.log, onChange: () => engine._emit() });
    backup = new Backup({ engine, resticPath: vendor('restic'), rclonePath: vendor('rclone'), dirDados: o.dados, config, saveConfig: (c) => cfg.salvar(c), log: engine.log, onChange: () => engine._emit(), avisar: (msg) => evento('notificacao', msg) });
    backup.iniciar();
    nuvem = new Nuvem({ engine, arq: path.join(o.dados, 'nuvem.json'), ...(process.platform === 'win32' && { esplora: path.join(o.dados, 'simboli.txt'), aoMudar: (x) => evento('simboli', x) }) }); nuvem.iniciar();
    engine.codaInvii = () => nuvem.coda;
    engine.backupInCorso = () => { const b = backup.estado(), p = b.progresso; return b.emCurso === 'backup' && p && p.totali ? { nome: b.nome, fatti: p.fatti, totali: p.totali, inizio: backup.op.tentativa } : null; };
    engine.onLoggedIn = () => { if (config.autoMount !== false) montar().then(() => engine.refreshLetters()).catch((e) => evento('erro', traduz(e))); };
    const conferir = () => { if (config.atualizarAuto !== false && !o.dev) atualizador.verificar().catch(() => {}); };
    setTimeout(conferir, 60000).unref(); setInterval(conferir, 6 * 3600000).unref();
    engine.refreshLetters();
    engine.resume().catch((e) => engine.log('Riconnessione non riuscita:', e.message)).then(() => engine.refreshLetters());
    return { versao: pacote.version };
  },
  estado,
  fechar: () => { encerrar(); },
  ocupado: () => ocupado() && !backup.rodando,

  enviarCodigo: (tel) => engine.sendCode(tel),
  entrar: (cod) => engine.signIn(cod),
  senha: (s) => engine.checkPassword(s),
  qrIniciar: () => { engine.startQr().catch((e) => evento('erro', traduz(e))); },
  qrCancelar: () => engine.cancelQr(),
  pararReconexao: () => engine.pararReconexao(),
  sair: () => engine.logout(),

  montar: (l) => montar(l),
  desmontar: () => engine.unmount(),
  letras: () => engine.refreshLetters(),
  async instalarWinfsp() {
    if (!(await instalarWinfsp())) throw new Error(t('WinFsp non è stato installato. Riprova e fai clic su "Sì" quando Windows chiede il permesso.'));
  },
  async instalarFuse() {
    if (!(await require('../src/fuse-mac').instalarFuseT({ log: engine.log }))) throw new Error(t('FUSE-T non è stato installato.'));
    return engine.mounter.mode === 'nfs' ? remontar() : 'nao';
  },
  async nomeFinder() {
    if (!(await require('../src/fuse-mac').usaNomeTDisk())) return 'annullato';
    return engine.mounter.letter ? remontar() : 'feito';
  },
  salvarIndice: () => engine.backupNow(),
  buscarMudancas: () => engine.buscarMudancas(),
  limparPrevias: () => engine.limparPrevias(),
  async pontoMontagem() {
    const [p] = await pedir('escolherPastas', { titulo: t('Cartella dell\'unità T-Disk'), mensagem: t('Scegli una cartella vuota: l\'unità apparirà al suo interno.'), criar: true }) || [];
    if (!p) return null;
    if (engine.mounter.letter) throw new Error(t('Smonta l\'unità prima di cambiare cartella.'));
    config.pontoMontagem = p; cfg.salvar(config); engine._emit();
    return p;
  },

  conversas: () => engine.listarConversas(),
  salvarSync: (x) => engine.salvarSync(x),
  sincronizar: () => { engine.sincronizar().catch((e) => evento('erro', traduz(e))); },
  cestinoLista: (p) => engine.cestino.lista(p),
  cestinoRipristina: (x) => engine.cestinoRipristina(x),
  cestinoElimina: (x) => engine.cestinoElimina(x),
  cestinoSvuota: () => engine.cestinoSvuota(),

  opcoes: () => ({
    autoMount: config.autoMount !== false, idioma: config.idioma || 'auto', idiomas: i18n.IDIOMAS, dispositivo: engine.nomeDispositivo(), atualizarAuto: config.atualizarAuto !== false,
    cacheSizeGB: config.cacheSizeGB || 10, miniaturas: config.miniaturas !== false, modoEnvio: config.modoEnvio === 'cache' ? 'cache' : 'direto', cachePreviasMB: engine._limitePrevias(), pastaCache: engine._pastaCache(),
  }),
  async salvarOpcoes(x) {
    if ('autoMount' in x) config.autoMount = !!x.autoMount;
    if ('atualizarAuto' in x) config.atualizarAuto = !!x.atualizarAuto;
    if ('cacheSizeGB' in x) engine.setCacheSize(x.cacheSizeGB);
    if ('miniaturas' in x) engine.setMiniaturas(x.miniaturas);
    if ('idioma' in x && x.idioma !== (config.idioma || 'auto')) { config.idioma = x.idioma; aplicarIdioma(); engine._emit(); }
    if ('dispositivo' in x) await engine.setNomeDispositivo(x.dispositivo);
    cfg.salvar(config);
    if ('modoEnvio' in x || 'cachePreviasMB' in x || 'pastaCache' in x) { if (engine.setOpcoesCache({ modoEnvio: x.modoEnvio, cachePreviasMB: x.cachePreviasMB, pastaCache: x.pastaCache })) return remontar(); }
    return 'salvo';
  },
  async escolherPastaCache() {
    const [p] = await pedir('escolherPastas', { titulo: t('Cartella della cache di T-Disk'), criar: true, inicio: engine._pastaCache() }) || [];
    if (!p) return null;
    const l = engine.mounter.letter;
    if (l && (MAC ? (p + '/').startsWith(l + '/') : p.toUpperCase().startsWith(l + ':'))) throw new Error(t('La cache non può stare dentro l\'unità di T-Disk.'));
    return path.join(p, 'TeleDisco-cache');
  },
  cifraLigar: (s) => engine.ligarCifra(s),
  cifraDesligar: () => engine.desligarCifra(),
  cifraDesbloquear: (s) => engine.desbloquearCifra(s),
  cifraTrocar: (a, n) => engine.trocarSenhaCifra(a, n),

  bkSenha: (s, nome) => backup.definirSenha(s, nome),
  bkConfigurar: (x) => { backup.configurar(x); },
  bkAdicionar: async (lista) => backup.adicionarPastas(lista || await pedir('escolherPastas', { titulo: t('Cartelle per il backup'), varias: true }) || []),
  bkTirar: (p) => backup.tirarPasta(p),
  bkFazer: () => { if (!['conectado', 'montado'].includes(engine.status)) throw new Error(t('Connettiti prima a Telegram.')); backup.fazer().catch((e) => evento('erro', e.message)); },
  bkParar: () => backup.parar(),
  bkVersoes: () => backup.versoes(),
  bkListar: (id, p) => backup.listar(id, p),
  bkBuscar: (id, q) => backup.buscar(id, q),
  bkPrevia(id, caminho, tam) { if (tam > 1e9) throw new Error(t('File troppo grande per l\'anteprima: usa Ripristina.')); return backup.extrairPrevia(id, caminho); },
  /** grupos: [[cartella del backup, [nomi]]]; dove: 'originale' oppure 'scegli'. */
  async bkRestaurar(id, grupos, dove) {
    let scelta = null;
    if (dove !== 'originale') { [scelta] = await pedir('escolherPastas', { titulo: t('Dove mettere i file ripristinati'), botao: t('Ripristina qui'), criar: true }) || []; if (!scelta) return null; }
    const dest = (pasta) => scelta || backup.origine(pasta);
    const gia = grupos.flatMap(([pasta, nomes]) => backup.esistenti(nomes, dest(pasta)));
    const conflitto = gia.length ? await pedir('conflitto', { n: gia.length, nomi: gia.slice(0, 5) }) : 'salta';
    if (!conflitto) return null;
    let arquivos = 0;
    for (const [pasta, nomes] of grupos) arquivos += (await backup.restaurar(id, pasta, nomes, dest(pasta), conflitto)).arquivos;
    return { arquivos, destino: dest(grupos[0][0]) };
  },

  atualizacaoVerificar: () => atualizador.verificar(),
  atualizacaoPagina: () => { const n = atualizador.info().nova; return n ? n.pagina : `https://github.com/${REPO}/releases`; },
  atualizacaoBaixar: async () => atualizador.info().baixado || atualizador.baixar(),
};

async function tratar(linha) {
  let msg; try { msg = JSON.parse(linha); } catch { return; }
  if ('resposta' in msg) { const r = pedidos.get(msg.resposta); pedidos.delete(msg.resposta); if (r) r(msg.data); return; }
  try {
    if (!Object.hasOwn(acoes, msg.m)) throw new Error(`? ${msg.m}`);
    if (!engine && !['inicio', 'fechar'].includes(msg.m)) throw new Error('motore non avviato');
    const data = await acoes[msg.m](...(msg.a || []));
    enviar({ id: msg.id, ok: true, data: data === undefined ? null : data });
  } catch (e) { const error = traduz(e); if (engine) engine.log('Errore:', error); enviar({ id: msg.id, ok: false, error }); }
}

if (require.main === module) {
  let resto = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => { const l = (resto + d).split('\n'); resto = l.pop(); for (const x of l) if (x.trim()) tratar(x); });
  process.stdin.on('end', encerrar);
  process.stdout.on('error', encerrar); // o app fechou
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, encerrar);
  process.on('unhandledRejection', (e) => { if (o) registrar(`Erro: ${e && e.stack || e}`); });
}
module.exports = { acoes };
