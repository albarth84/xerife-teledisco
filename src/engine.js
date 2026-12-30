'use strict';
// Liga tudo: Telegram + índice + servidor local + montagem da unidade.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { IndexStore } = require('./index-store');
const { TelegramStorage } = require('./telegram');
const { DriveServer, ehBackup } = require('./webdav');
const { Mounter, winfspInstalled, fuseInstalled, freeLetters, limparCacheAntigo } = require('./mount');
const { lerChaveEmbutida } = require('./chave-api');
const QRCode = require('qrcode');
const { importarConversas, mesclarIndices } = require('./sync');
const { Attivita } = require('./attivita');
const { Cestino } = require('./cestino');
const { Pastas } = require('./pastas');
const { Miniaturas } = require('./miniaturas');
const cifra = require('./cifra');
const { t, idioma } = require('./i18n');

const MAC = process.platform === 'darwin';

function normalizaTelefone(p) {
  let s = String(p || '').trim();
  const temMais = s.startsWith('+') || s.startsWith('00');
  let d = s.replace(/[^0-9]/g, '');
  if (s.startsWith('00')) d = d.slice(2);
  // sem código do país: Brasil com o app em português, Itália com o app em italiano
  if (!temMais && idioma() === 'it' && d.length <= 10) d = '39' + d;
  // Brasil: tira o 0 antes do DDD (+55 0 92 ...) e confere o formato
  if (d.startsWith('55')) {
    d = '55' + d.slice(2).replace(/^0+/, '');
    const resto = d.slice(2);
    if (resto.length !== 10 && resto.length !== 11) throw new Error(t('Numero incompleto. Inserisci prefisso + numero, es.: +39 333 123 4567'));
  }
  if (d.length < 8) throw new Error(t('Numero incompleto. Inserisci prefisso + numero, es.: +39 333 123 4567'));
  return '+' + d;
}

const comTempo = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(t('tempo scaduto'))), ms))]);

class Engine {
  /**
   * @param {object} o
   * @param {string} o.dataDir  pasta de dados (índice, cache, temporários)
   * @param {string} o.rclonePath
   * @param {(cfg:object)=>void} o.saveConfig  persiste config (segredos já cifrados pelo main)
   * @param {object} o.config   config atual {apiId, apiHash, session, channel, letter, cacheSizeGB, lastBackupMsgId}
   */
  constructor({ dataDir, rclonePath, config, saveConfig, log, onState }) {
    this.dataDir = dataDir;
    this.config = config || {};
    this.saveConfig = saveConfig || (() => {});
    this.logLines = [];
    this.log = (...a) => {
      const line = `[${new Date().toLocaleTimeString(t.locale())}] ` + a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
      this.logLines.push(line); if (this.logLines.length > 300) this.logLines.shift();
      if (log) log(line);
      this._emit();
    };
    this.onState = onState || (() => {});
    this.tg = null;
    this.index = new IndexStore(path.join(dataDir, 'indice.json'));
    this.server = null;
    this.mounter = new Mounter({ rclonePath, cacheDir: path.join(this._pastaCache(), 'cache'), log: this.log });
    this.mounter.onUnexpectedExit = () => { this.miniaturas.parar(); this.log(t('L\'unità è stata smontata inaspettatamente.')); this._emit(); };
    // miniaturas: só no Windows (o pré-carregador usa o thumbcache do Explorador)
    this.miniaturas = new Miniaturas({ dir: dataDir, index: this.index, letra: () => (!MAC && this.mounter.mode === 'rclone' ? this.mounter.letter : null), log: this.log, onChange: () => this._emit() });
    this.user = null;
    // reconectando | desconectado | aguardando-qr | aguardando-codigo | aguardando-senha | conectado | montado
    this.status = this.config.session && this._api() ? 'reconectando' : 'desconectado';
    this._backupTimer = null;
    this._backingUp = false;
    this.index.onChange = () => { this._scheduleBackup(); this._emit(); };
    this.pastas = new Pastas(this);
    this.cestino = new Cestino(this);
    this.attivita = new Attivita({ engine: this, coda: () => (this.codaInvii ? this.codaInvii() : []) });
  }

  /** Onde ficam os caches (padrão: pasta de dados; a pessoa pode escolher outro disco em Opções). */
  _pastaCache() { return this.config.pastaCache || this.dataDir; }
  _limitePrevias() { const mb = this.config.cachePreviasMB; return mb === undefined || mb === null ? 1024 : Math.max(0, Number(mb) || 0); }

  async refreshLetters() { this._letters = await freeLetters(this.mounter.letter); this._emit(); return this._letters; }

  _emit() { clearTimeout(this._emitT); this._emitT = setTimeout(() => this.onState(this.state()), 100); }

  state() {
    const s = this.index.stats();
    return {
      status: this.status,
      plataforma: process.platform,
      idioma: idioma(),
      semRede: !!this._semRede,
      user: this.user,
      hasApi: !!this._api(),
      phone: this._phone || '',
      qr: this.qr,
      channel: this.config.channel ? { title: this.config.channel.title } : null,
      mounted: this.mounter.letter ? { letter: this.mounter.letter, mode: this.mounter.mode } : null,
      letter: this.config.letter || 'T',
      pontoMontagem: MAC ? (this.config.pontoMontagem || require('./mount-mac').pontoPadrao()) : null,
      cacheSizeGB: this.config.cacheSizeGB || 10,
      modoEnvio: this.config.modoEnvio === 'cache' ? 'cache' : 'direto',
      pastaCache: this._pastaCache(),
      cachePreviasMB: this._limitePrevias(),
      cifra: this._cifraInfo(),
      freeLetters: this._letters || [],
      winfsp: winfspInstalled(),
      fuse: fuseInstalled(),
      nomeFinder: MAC && fuseInstalled() ? require('./mount-mac').nomeServer() : null, // falso = la barra laterale mostra "fuse-t"
      rclone: this.mounter.hasRclone(),
      stats: s,
      cestino: this.cestino.info(),
      trasferimenti: this.attivita.tutti(),
      activity: this._atividadeVisivel(),
      log: this.logLines.slice(-80),
      dataDir: this.dataDir,
      sync: this._syncInfo(),
      previas: this.tg && this.tg.previas ? this.tg.previas.info() : null,
      miniaturas: { ...this.miniaturas.info(), ligado: this.config.miniaturas !== false },
    };
  }

  /**
   * Transferências mostradas na tela. Leituras pequenas (o Windows montando ícones/miniaturas e o
   * pré-carregador) ficam ocultas: só aparece download de verdade (cópia, abrir arquivo grande).
   */
  _atividadeVisivel() {
    if (!this.server) return [];
    const mini = this.miniaturas.atual ? this.miniaturas.atual.split('/').pop() : null;
    return [...this.server.active.values()].filter((a) => a.type !== 'baixando' || (a.name !== mini && a.done >= 8 * 1024 * 1024));
  }

  _newClient(session) {
    if (this.tg) this.tg.disconnect();
    const k = this._api();
    if (!k) throw new Error(t('Chiave dell\'app non configurata.'));
    const lim = this._limitePrevias();
    this.tg = new TelegramStorage({ apiId: k.apiId, apiHash: k.apiHash, session: session === undefined ? this.config.session : session, dispositivo: this.nomeDispositivo(), log: this.log, cacheDir: lim > 0 ? path.join(this._pastaCache(), 'previas') : null });
    if (this.tg.previas) this.tg.previas.limite = lim * 1024 * 1024;
    this.tg.cede = () => this._cede();
    this._carregarChave();
  }

  /** Qualcuno, qui o su un altro computer, sta caricando i suoi file: i backup gli lasciano quasi tutta la linea. */
  _cede(adesso = Date.now()) {
    if (this._cedeAl > adesso) return this._cedeOra;
    const mio = !!this.server && [...this.server.active.values()].some((a) => a.type === 'enviando' && !ehBackup(a.p));
    this._cedeOra = mio || this.attivita.altriCaricano(adesso); this._cedeAl = adesso + 1000;
    return this._cedeOra;
  }

  /** Como este computador aparece em Telegram > Dispositivos. */
  nomeDispositivo() { return this.config.nomeDispositivo || this.nomePadrao || 'T-Disk'; }
  async setNomeDispositivo(nome) {
    this.config.nomeDispositivo = String(nome || '').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 40);
    this.saveConfig(this.config);
    if (this.tg && this.tg.peer) await this.tg.renomearDispositivo(this.nomeDispositivo());
    this._emit();
    return this.nomeDispositivo();
  }

  // ---------- Criptografia opcional dos arquivos ----------
  _carregarChave() {
    if (!this.tg) return;
    this.tg.chave = null;
    if (!this.config.chaveCifra) return;
    try {
      const k = Buffer.from(this.config.chaveCifra, 'base64');
      const cofre = this.index.meta.cifra;
      if (k.length === 32 && (!cofre || !cofre.id || cofre.id === cifra.idChave(k))) this.tg.chave = k;
    } catch {}
  }

  _cifraInfo() {
    const cofre = this.index.meta.cifra;
    const temChave = !!(this.tg && this.tg.chave);
    return { ligado: !!this.config.cifrar && temChave, existe: !!cofre, desbloqueada: temChave, precisaSenha: !!cofre && !temChave };
  }

  _guardarChave(k) {
    this.config.chaveCifra = k.toString('base64');
    if (this.tg) this.tg.chave = k;
  }

  /** Liga a criptografia dos próximos envios. 1ª vez cria a chave; depois só confere a senha. */
  async ligarCifra(senha) {
    if (!this.tg) throw new Error(t('Connettiti prima a Telegram.'));
    await this.buscarMudancas().catch(() => {}); // outro PC pode já ter criado a chave
    let k;
    if (this.index.meta.cifra && this.tg.chave && !senha) k = this.tg.chave; // já desbloqueada neste PC
    else if (this.index.meta.cifra) k = cifra.abrirCofre(this.index.meta.cifra, senha);
    else {
      const r = cifra.criarCofre(senha);
      k = r.chave;
      this.index.meta.cifra = r.cofre;
      this.index.changed();
      this.log(t('Chiave di crittografia creata. Conserva la password: senza di essa nessuno può aprire i file cifrati.'));
    }
    this._guardarChave(k);
    this.config.cifrar = true;
    this.saveConfig(this.config);
    this.log(t('Crittografia attivata: i prossimi file inviati saranno cifrati.'));
    this._emit();
    return this._cifraInfo();
  }

  desligarCifra() {
    this.config.cifrar = false;
    this.saveConfig(this.config);
    this.log(t('Crittografia disattivata per i prossimi invii (i file già cifrati continuano ad aprirsi).'));
    this._emit();
    return this._cifraInfo();
  }

  /** Outro computador: digita a senha para abrir os arquivos cifrados. */
  desbloquearCifra(senha) {
    if (!this.index.meta.cifra) throw new Error(t('Nessun file cifrato in questo account.'));
    this._guardarChave(cifra.abrirCofre(this.index.meta.cifra, senha));
    this.saveConfig(this.config);
    this.log(t('Password di crittografia accettata: i file cifrati ora si aprono su questo computer.'));
    this._emit();
    return this._cifraInfo();
  }

  trocarSenhaCifra(atual, nova) {
    if (!this.index.meta.cifra) throw new Error(t('La crittografia non è ancora stata attivata.'));
    const k = cifra.abrirCofre(this.index.meta.cifra, atual);
    this.index.meta.cifra = cifra.embrulhar(k, nova);
    this.index.changed();
    this._guardarChave(k);
    this.saveConfig(this.config);
    this.log(t('Password di crittografia cambiata.'));
    this._emit();
    return this._cifraInfo();
  }

  /** Chave própria (avançado) tem prioridade; senão usa a embutida no app. */
  _api() {
    if (this.config.apiId && this.config.apiHash) return { apiId: this.config.apiId, apiHash: this.config.apiHash };
    return lerChaveEmbutida();
  }

  // ---------- Login por QR Code ----------
  async startQr() {
    if (this._qrCancel) return; // já rodando
    if (this.status === 'reconectando') return; // ainda entrando com o login salvo
    const cancel = { cancelled: false };
    this._qrCancel = cancel;
    try {
      this._newClient('');
      await this.tg.connect();
      this.status = 'aguardando-qr';
      this._emit();
      const r = await this.tg.qrLogin(async (url, expires) => {
        if (cancel.cancelled) return;
        const dataUrl = await QRCode.toDataURL(url, { margin: 1, width: 320, color: { dark: '#04121a', light: '#ffffff' } });
        this.qr = { dataUrl, expires, url }; // url: o T-Disk Server desenha o QR no terminal
        this._emit();
      }, cancel);
      this.qr = null;
      if (r.needPassword) { this.status = 'aguardando-senha'; this._emit(); return r; }
      await this._afterLogin();
      return r;
    } catch (e) {
      this.qr = null;
      if (e.cancelled) return { cancelled: true };
      if (this.status === 'aguardando-qr') this.status = 'desconectado';
      this._emit();
      throw e;
    } finally {
      if (this._qrCancel === cancel) this._qrCancel = null;
    }
  }

  cancelQr() {
    const c = this._qrCancel;
    if (!c) return;
    c.cancelled = true;
    if (c.wake) c.wake();
    this._qrCancel = null;
    this.qr = null;
    if (this.status === 'aguardando-qr') this.status = 'desconectado';
    this._emit();
  }

  /**
   * Ao abrir o app: entra com o login salvo. Sem internet (PC acabou de ligar), tenta de novo sozinho
   * até conseguir. Só pede login de novo se o Telegram disser que a sessão foi encerrada.
   */
  async resume() {
    if (!this._api() || !this.config.session) { this.log(t('Nessun accesso salvato (chiave: {a}, sessione: {b}). Mostro la schermata di accesso.', { a: this._api() ? 'ok' : t('mancante'), b: this.config.session ? 'ok' : t('vuota') })); this.status = 'desconectado'; this._emit(); return false; }
    this.log(t('Accesso con le credenziali salvate...'));
    this.status = 'reconectando';
    this._emit();
    for (let tent = 0; this.status === 'reconectando'; tent++) {
      try {
        this._newClient();
        await comTempo(this.tg.connect(), 25000);
        const r = await comTempo(this.tg.sessaoValida(), 25000);
        if (r === false) {
          this.log(t('Telegram ha chiuso questa sessione (rimossa in Dispositivi?). Accedi di nuovo.'));
          this.config.session = ''; this.saveConfig(this.config);
          this.status = 'desconectado'; this._emit();
          return false;
        }
        if (this.status !== 'reconectando') return false;
        await this._afterLogin();
        return true;
      } catch (e) {
        if (this.status !== 'reconectando') return false;
        const seg = Math.min(5 * (tent + 1), 30);
        this._semRede = true;
        this.log(t('Nessuna connessione a Telegram ({a}). Nuovo tentativo tra {b}s...', { a: e.errorMessage || e.message, b: seg }));
        this._emit();
        await new Promise((res) => { this._acordar = res; setTimeout(res, seg * 1000); });
      } finally { this._semRede = this.status === 'reconectando' && this._semRede; }
    }
    return false;
  }

  /** "Entrar com outra conta" enquanto reconecta. */
  pararReconexao() {
    if (this.status !== 'reconectando') return;
    this.status = 'desconectado';
    if (this._acordar) this._acordar();
    if (this.tg) this.tg.disconnect();
    this._emit();
  }

  async sendCode(phone) {
    phone = normalizaTelefone(phone);
    this.cancelQr();
    this._newClient('');
    await this.tg.connect();
    const r = await this.tg.sendCode(phone);
    this.status = 'aguardando-codigo';
    this.log(t('Codice inviato a'), phone, r.viaApp ? t('(nell\'app di Telegram)') : t('(via SMS)'));
    this._emit();
    return r;
  }

  async signIn(code) {
    const r = await this.tg.signIn(code);
    if (r.needPassword) { this.status = 'aguardando-senha'; this._emit(); return r; }
    await this._afterLogin();
    return r;
  }

  async checkPassword(pw) {
    await this.tg.checkPassword(pw);
    await this._afterLogin();
    return { ok: true };
  }

  async _afterLogin() {
    this.qr = null;
    this.config.session = this.tg.sessionString();
    // com tempo limite: se o Telegram não responder (ex.: app fechado à força há pouco), tenta de novo
    this.user = await comTempo(this.tg.me(), 30000);
    this.log(t('Connesso come'), this.user.name || this.user.phone);
    const ch = await comTempo(this.tg.ensureChannel(this.config.channel), 60000);
    if (ch.created) this.log(t('Canale privato creato:'), ch.title);
    else this.log(t('Uso il canale:'), ch.title || this.config.channel?.title);
    this.config.channel = { id: ch.id, hash: ch.hash, title: ch.title || this.config.channel?.title || 'Xerife TeleDisco' };
    this.saveConfig(this.config);
    await this._loadIndex(ch.created);
    this._carregarChave();
    if (this.index.meta.cifra && !this.tg.chave) this.log(t('Questo account ha file cifrati: inserisci la password in Impostazioni > Crittografia per aprirli su questo computer.'));
    this.status = 'conectado';
    await this._startServer();
    this._iniciarTimers();
    this._emit();
    if (this.onLoggedIn) this.onLoggedIn();
  }

  async _loadIndex(fresh) {
    const hasLocal = this.index.load();
    if (fresh) { if (!hasLocal) this.index.saveNow(); return; }
    try {
      const remoto = await this.tg.findLatestIndex(hasLocal ? this.config.lastBackupMsgId : null);
      if (remoto && !remoto.igual) {
        if (!hasLocal) {
          this.index.fromJSON(remoto.data);
          this.index.saveNow();
          this._gravarBase(remoto.data);
          this.config.lastBackupMsgId = remoto.msgId;
          this.saveConfig(this.config);
          this.log(t('Indice ripristinato da Telegram ({a} file).', { a: this.index.stats().files }));
        } else this._aplicarRemoto(remoto);
      }
    } catch (e) { this.log(t('Impossibile leggere l\'indice del canale:'), e.message); }
    this.log(t('Indice: {a} file, {b} cartelle.', { a: this.index.stats().files, b: this.index.stats().dirs }));
  }

  // ---------- Vários computadores: o índice no canal é mesclado com o local ----------
  _arqBase() { return path.join(this.dataDir, 'indice-base.json'); }
  _lerBase() { try { return JSON.parse(fs.readFileSync(this._arqBase(), 'utf8')); } catch { return null; } }
  _gravarBase(json) { try { fs.writeFileSync(this._arqBase(), JSON.stringify(json)); } catch {} }

  /** Junta o índice que outro computador salvou no canal com o deste computador. */
  _aplicarRemoto(remoto) {
    // Só vale o que o outro computador apagou se o índice dele foi feito a partir do último que este conhece.
    // Senão (os dois salvaram quase juntos), junta tudo sem apagar nada: melhor um arquivo voltar que sumir.
    const descende = !!this.config.lastBackupMsgId && remoto.data && remoto.data.baseId === this.config.lastBackupMsgId;
    const { json, igualAoRemoto } = mesclarIndices(descende ? this._lerBase() : null, this.index.toJSON(), remoto.data);
    const antes = this.index.stats().files;
    // registra quais arquivos entraram e saíram (ajuda a achar quem apagou o quê entre os computadores)
    const caminhos = (nodes) => new Set(nodes.filter((n) => n.type === 'file').map((n) => n.path));
    const eram = caminhos([...this.index.nodes.values()]), ficam = caminhos(json.nodes);
    const sairam = [...eram].filter((p) => !ficam.has(p)), entraram = [...ficam].filter((p) => !eram.has(p));
    const lista = (ps) => ps.slice(0, 10).join(', ') + (ps.length > 10 ? ` (+${ps.length - 10})` : '');
    if (sairam.length) this.log(t('Eliminati su un altro computer: {l}', { l: lista(sairam) }));
    if (entraram.length) this.log(t('Nuovi da un altro computer: {l}', { l: lista(entraram) }));
    this.index.fromJSON(json);
    this.index.saveNow();
    this._gravarBase(remoto.data);
    this.config.lastBackupMsgId = remoto.msgId;
    this.saveConfig(this.config);
    if (!igualAoRemoto) this.index.changed(); // envia a versão juntada
    this._carregarChave();
    const depois = this.index.stats().files;
    this.log(t('Modifiche di un altro computer applicate ({a}{b} file).', { a: depois - antes >= 0 ? '+' : '', b: depois - antes }));
    this._emit();
  }

  _serial(fn) {
    const r = (this._fila || Promise.resolve()).then(fn, fn);
    this._fila = r.catch(() => {});
    return r;
  }

  /** Procura no canal um índice mais novo salvo por outro computador. */
  buscarMudancas() {
    return this._serial(async () => {
      if (!this.tg || !this.tg.peer) return false;
      const remoto = await this.tg.findLatestIndex(this.config.lastBackupMsgId);
      this._ultimaBusca = Date.now();
      if (!remoto || remoto.igual) { this._emit(); return false; }
      this._aplicarRemoto(remoto);
      return true;
    });
  }

  // ---------- Sincronização com as conversas do Telegram ----------
  _syncInfo() {
    const sy = this.index.meta.sync || {};
    const chats = Object.values(sy.chats || {});
    return {
      rodando: !!this._sync, progresso: this._syncProg || null, ultimo: sy.ultimo || null,
      marcadas: chats.filter((c) => c.on).length, auto: this.config.syncAuto !== false, ultimaBusca: this._ultimaBusca || null,
      modo: this.config.syncModo === 'horario' ? 'horario' : 'intervalo', intervaloMin: this._intervaloSync(), horario: this.config.syncHorario || '03:00',
      proxima: this._proximaSync(),
      pastas: this.pastas.lista(),
    };
  }

  async listarConversas() {
    if (!this.tg) throw new Error(t('Connettiti prima a Telegram.'));
    const pastaIds = new Set(Object.values(this.index.meta.pastas || {}).map((e) => String(e.ref.id)));
    const lista = (await this.tg.listarConversas()).filter((c) => !(c.ref.type === 'channel' && (pastaIds.has(String(c.ref.id)) || (c.kind === 'canal' && c.criador && c.privado))));
    const salvas = this.index.meta.sync?.chats;
    for (const c of lista) {
      const s = salvas?.[c.key];
      c.on = s ? !!s.on : (!salvas && (c.kind === 'salvas' || c.criador)); // 1ª vez: Mensagens Salvas + o que é seu
      c.jaSincronizada = !!(s && s.lastId);
    }
    return lista;
  }

  _intervaloSync() { return Math.max(5, Math.min(24 * 60, Number(this.config.syncIntervaloMin) || 15)); }

  /** Quando será a próxima sincronização automática (ms), ou null se desligada. */
  _proximaSync() {
    if (this.config.syncAuto === false) return null;
    const ultimo = this._ultimaAuto || this.index.meta.sync?.ultimo || 0;
    if (this.config.syncModo === 'horario') {
      const [h, m] = String(this.config.syncHorario || '03:00').split(':').map(Number);
      const hoje = new Date(); hoje.setHours(h || 0, m || 0, 0, 0);
      let alvo = hoje.getTime();
      if (ultimo >= alvo || Date.now() - alvo > 6 * 3600 * 1000) alvo += 24 * 3600 * 1000; // já feita hoje (ou muito atrasada: amanhã)
      return alvo;
    }
    return Math.max(ultimo + this._intervaloSync() * 60 * 1000, this._inicioTimers ? this._inicioTimers + 20 * 1000 : 0);
  }

  salvarSync({ conversas, auto, modo, intervaloMin, horario }) {
    if (modo !== undefined) this.config.syncModo = modo === 'horario' ? 'horario' : 'intervalo';
    if (intervaloMin !== undefined) this.config.syncIntervaloMin = Math.max(5, Math.min(24 * 60, Number(intervaloMin) || 15));
    if (horario !== undefined && /^\d{1,2}:\d{2}$/.test(String(horario))) this.config.syncHorario = String(horario).padStart(5, '0');
    if (modo !== undefined || intervaloMin !== undefined || horario !== undefined) this.saveConfig(this.config);
    const meta = this.index.meta;
    meta.sync = meta.sync || {};
    meta.sync.chats = meta.sync.chats || {};
    for (const c of conversas || []) {
      const old = meta.sync.chats[c.key];
      if (old && !!old.on === !!c.on && old.title === c.title) continue;
      if (!old && !c.on) continue;
      meta.sync.chats[c.key] = { ...(old || {}), key: c.key, title: c.title, kind: c.kind, ref: c.ref, on: !!c.on, at: Date.now() };
    }
    if (auto !== undefined) { this.config.syncAuto = !!auto; this.saveConfig(this.config); }
    this.index.changed();
    return this._syncInfo();
  }

  /** Traz para a unidade os arquivos novos das conversas marcadas. */
  sincronizar() {
    if (this._sync) return this._sync;
    this._sync = (async () => {
      try {
        await this.buscarMudancas().catch((e) => this.log(t('Impossibile cercare modifiche:'), e.message));
        await this.cicloPastas(true).catch((e) => this.log(t('Cartelle:'), e.errorMessage || e.message));
        const chats = Object.values(this.index.meta.sync?.chats || {}).filter((c) => c.on);
        if (!chats.length) { this.index.meta.sync = this.index.meta.sync || {}; this.index.meta.sync.ultimo = Date.now(); this.index.changed(); return 0; }
        this.log(t('Sincronizzazione di {a} chat...', { a: chats.length }));
        this._emit();
        const n = await importarConversas(this.tg, this.index, chats, {
          log: this.log,
          progresso: (pr) => { this._syncProg = pr; this._emit(); },
          cancelado: () => this._parando,
        });
        this.index.meta.sync.ultimo = Date.now();
        this.index.changed();
        this.log(t('Sincronizzazione completata: {a} file nuovi nell\'unità (cartella Telegram).', { a: n }));
        return n;
      } catch (e) {
        this.log(t('Sincronizzazione non riuscita:'), e.errorMessage || e.message);
        throw e;
      } finally { this._sync = null; this._syncProg = null; this._emit(); }
    })();
    return this._sync;
  }

  _iniciarTimers() {
    this._pararTimers();
    this.attivita.iniciar();
    this._parando = false;
    // outro computador salvou o índice: o Telegram avisa na hora; a busca a cada 20 s é só a reserva
    const buscar = () => { if (!this._sync && !this._backingUp) this.buscarMudancas().catch((e) => this.log(t('Ricerca modifiche non riuscita:'), e.message)); };
    this._tBusca = setInterval(buscar, 20 * 1000);
    if (this.tg) this._pararAvisoIndice = this.tg.aoNovoIndice((id) => { if (id !== this.config.lastBackupMsgId) setTimeout(buscar, 1000); });
    // sincronização automática: a cada X minutos ou todo dia num horário (Sincronizar > agenda)
    this._inicioTimers = Date.now();
    const auto = () => {
      const prox = this._proximaSync();
      if (prox === null || Date.now() < prox || this._sync || !this._syncInfo().marcadas) return;
      this._ultimaAuto = Date.now();
      this.sincronizar().catch(() => {});
    };
    this._tSync = setInterval(auto, 30 * 1000);
    this._tSync1 = setTimeout(auto, 21 * 1000);
    const pastas = () => { if (!this._sync) this.cicloPastas(false).catch((e) => this.log(t('Cartelle:'), e.errorMessage || e.message)); };
    this._tPastas = setInterval(pastas, 2 * 60 * 1000);
    this._tPastas1 = setTimeout(pastas, 10 * 1000);
  }

  /** Pastas = canais: cria canais de pastas novas, detecta canais novos, traz o que chegou nos canais. */
  cicloPastas(completo) {
    return this._serial(async () => {
      if (!this.tg || !this.tg.peer) return;
      const meta = this.index.meta;
      if (!meta.pastasMigradas) { // versões antigas: as pastas que já existiam também ganham canal
        for (const n of this.index.list('/')) if (n.type === 'dir') { const t = this.pastas.topo(n.path); if (t) this.pastas.pendentes.add(t); }
        meta.pastasMigradas = true;
        this.index.changed();
      }
      await this.pastas.processarPendentes();
      await this.pastas.detectar();
      await this.cestino.adotta();
      await this.cestino.scaduti();
      await this.pastas.importar();
      if (completo) await this.pastas.verificarApagados();
      this._emit();
    });
  }

  // ---------- cestino ----------
  cestinoRipristina(scelte) { return this._serial(async () => { const n = this.cestino.ripristina(scelte); this._emit(); this.cicloPastas(false).catch(() => {}); return n; }); }
  cestinoElimina(scelte) { return this._serial(async () => { const n = await this.cestino.elimina(scelte); this._emit(); return n; }); }
  cestinoSvuota() { return this._serial(async () => { const n = await this.cestino.svuota(); this._emit(); return n; }); }

  /** Apaga do Telegram as mensagens que nenhum arquivo usa mais (só nos canais do T-Disk). */
  async apagarOrfas(partes) { if (this.server && partes && partes.length) await this.server._deleteOrphans(partes); }

  _pararTimers() {
    this.attivita.parar();
    this._parando = true;
    if (this._pararAvisoIndice) { this._pararAvisoIndice(); this._pararAvisoIndice = null; }
    clearInterval(this._tBusca); clearInterval(this._tSync); clearTimeout(this._tSync1); clearInterval(this._tPastas); clearTimeout(this._tPastas1);
  }

  async _startServer() {
    if (this.server) return;
    // T-Disk Server: porta, endereço e token fixos (os scripts do Proxmox/Immich usam sempre os mesmos)
    const o = this.opcoesServidor || {};
    this.token = o.token || crypto.randomBytes(24).toString('hex');
    // il backup di questo computer elimina da sé i suoi blocchi vecchi: con questo token non passano dal cestino
    this.tokenBackup = crypto.randomBytes(24).toString('hex');
    const pa = this.pastas;
    this.server = new DriveServer({
      index: this.index, storage: this.tg, token: this.token, tokenBackup: this.tokenBackup, acessos: o.acessos, log: this.log, onActivity: () => this._emit(),
      ganchos: { raggruppa: (p) => /^\/Backup\//i.test(p), cestino: (nodi) => this.cestino.aggiungi(nodi), semCestino: o.semCestino, chaveCifra: () => (this.config.cifrar && this.tg && this.tg.chave) || null, podeAbrirCifrado: () => !!(this.tg && this.tg.chave), canalPara: (p) => pa.canalPara(p), aoCriarPasta: (p) => pa.aoCriarPasta(p), aoMover: (a, b, c) => pa.aoMover(a, b, c), antesDeApagar: (p) => pa.antesDeApagar(p), aoListar: (arqs) => { if (this.tg) this.tg.preaquecer(arqs); this.miniaturas.priorizar(arqs); } },
    });
    await this.server.listen(o.port || 0, o.host);
    if (o.socket) await this.server.listenSocket(o.socket);
    this.log(t('Server locale pronto sulla porta'), this.server.port);
  }

  async mount(letter) {
    if (!this.server) throw new Error(t('Connettiti prima a Telegram.'));
    if (this.mounter.letter) return this.state();
    if (MAC) { /* no Mac a unidade vira uma pasta (config.pontoMontagem, padrão ~/T-Disk) */ }
    else if (letter) { this.config.letter = letter; this.saveConfig(this.config); }
    else {
      // automático: usa a letra salva (padrão T) ou a primeira livre a partir do fim
      const livres = await freeLetters();
      const pref = this.config.letter || 'T';
      if (!livres.includes(pref) && livres.length) { this.config.letter = livres.includes('T') ? 'T' : livres[livres.length - 1]; this.saveConfig(this.config); }
    }
    const r = await this.mounter.mount({ letter: MAC ? this.config.pontoMontagem : (this.config.letter || 'T'), port: this.server.port, token: this.token, label: 'T-Disk', cacheSizeGB: this.config.cacheSizeGB, comCache: this.config.modoEnvio === 'cache' });
    this.status = 'montado';
    if (!MAC && r.mode === 'rclone' && this.config.miniaturas !== false) this.miniaturas.iniciar();
    this._limparDisco(r.mode === 'nfs' || (r.mode === 'rclone' && this.config.modoEnvio === 'cache'));
    const modo = r.mode === 'rclone' ? t('modalità completa') : r.mode === 'nfs' ? t('modalità NFS') : t('modalità nativa');
    this.log(MAC ? t('Unità montata in {a} ({b}).', { a: r.letter, b: modo }) : t('Unità {a}: montata ({b}).', { a: r.letter, b: modo }));
    this._emit();
    return this.state();
  }

  /** Libera espaço: caches antigos do rclone e arquivos temporários de versões anteriores. */
  async _limparDisco(emUso) {
    try {
      // no modo com cache, a pasta da montagem atual é a mais nova: mantém só ela
      let manter = null;
      if (emUso) {
        const d = path.join(this.mounter.cacheDir, 'vfs');
        const ps = await fs.promises.readdir(d).catch(() => []);
        let maior = 0;
        for (const p of ps) { const st = await fs.promises.stat(path.join(d, p)).catch(() => null); if (st && st.mtimeMs > maior) { maior = st.mtimeMs; manter = p; } }
      }
      const dirs = new Set([path.join(this.mounter.cacheDir), path.join(this.dataDir, 'cache')]);
      let total = { apagados: 0, bytes: 0, mantidas: 0 };
      for (const d of dirs) { const r = await limparCacheAntigo(d, manter); total.apagados += r.apagados; total.bytes += r.bytes; total.mantidas += r.mantidas; }
      if (total.apagados) this.log(t('Spazio liberato sul disco: eliminati {a} GB di cache vecchia.', { a: t.num(total.bytes / 1073741824, 1) }));
      if (total.mantidas) this.log(t('Ci sono {a} cartelle di cache vecchia con invii non terminati; mantenute sul disco.', { a: total.mantidas }));
      await fs.promises.rm(path.join(this.dataDir, 'temp'), { recursive: true, force: true }).catch(() => {});
    } catch (e) { this.log(t('Impossibile pulire la cache vecchia:'), e.message); }
  }

  async unmount() {
    this.miniaturas.parar();
    await this.mounter.unmount();
    if (this.status === 'montado') this.status = 'conectado';
    this.log(t('Unità smontata.'));
    this._emit();
  }


  async limparPrevias() {
    if (this.tg && this.tg.previas) await this.tg.previas.limpar();
    this.log(t('Cache di caricamento svuotata.'));
    this._emit();
  }

  /** Liga/desliga o pré-carregamento de ícones e miniaturas. */
  setMiniaturas(ligado) {
    this.config.miniaturas = !!ligado;
    this.saveConfig(this.config);
    if (!ligado) this.miniaturas.parar();
    else if (!MAC && this.mounter.mode === 'rclone') this.miniaturas.iniciar(2000);
    this._emit();
  }

  setCacheSize(gb) {
    this.config.cacheSizeGB = Math.max(1, Math.min(500, Number(gb) || 10));
    this.saveConfig(this.config);
    this._emit();
  }

  /**
   * Opções de cache/envio. Devolve true se a unidade precisa ser remontada para valer.
   * modoEnvio: 'direto' (padrão, nada no disco) | 'cache' (cópia rápida, guarda no disco).
   */
  setOpcoesCache({ modoEnvio, cachePreviasMB, pastaCache }) {
    let remontar = false;
    if (modoEnvio !== undefined) {
      const m = modoEnvio === 'cache' ? 'cache' : 'direto';
      if ((this.config.modoEnvio === 'cache' ? 'cache' : 'direto') !== m) remontar = true;
      this.config.modoEnvio = m;
    }
    if (pastaCache !== undefined) {
      const nova = pastaCache ? String(pastaCache) : '';
      if ((this.config.pastaCache || '') !== nova) {
        if (nova) fs.mkdirSync(nova, { recursive: true });
        this.config.pastaCache = nova || undefined;
        this.mounter.cacheDir = path.join(this._pastaCache(), 'cache');
        if (this.tg && this.tg.previas) { this.tg.previas.limpar().catch(() => {}); }
        remontar = remontar || this.config.modoEnvio === 'cache';
        this._trocarPrevias = true;
      }
    }
    if (cachePreviasMB !== undefined) {
      this.config.cachePreviasMB = Math.max(0, Math.min(100 * 1024, Math.round(Number(cachePreviasMB) || 0)));
      this._trocarPrevias = true;
    }
    this.saveConfig(this.config);
    if (this._trocarPrevias && this.tg) {
      this._trocarPrevias = false;
      const { Previas } = require('./previas');
      const lim = this._limitePrevias();
      if (lim <= 0) { if (this.tg.previas) this.tg.previas.limpar().catch(() => {}); this.tg.previas = null; }
      else {
        const dir = path.join(this._pastaCache(), 'previas');
        if (!this.tg.previas || this.tg.previas.dir !== dir) this.tg.previas = new Previas(dir, lim * 1024 * 1024);
        else { this.tg.previas.limite = lim * 1024 * 1024; this.tg.previas.pronto.then(() => this.tg.previas.total > this.tg.previas.limite && this.tg.previas._enxugar()).catch(() => {}); }
      }
    }
    this._emit();
    return remontar && !!this.mounter.letter;
  }

  /**
   * Salva o índice no canal poucos segundos depois da última mudança, para os outros computadores verem logo.
   * Numa cópia longa (mudanças sem parar), salva pelo menos a cada 30 s.
   */
  _scheduleBackup() {
    clearTimeout(this._backupTimer);
    if (!this._primeiraMudanca) this._primeiraMudanca = Date.now();
    // sul server, con decine di migliaia di blocchi l'indice pesa molti MB: rimandarlo ogni 30 s rubava la linea ai backup
    const minimo = this.opcoesServidor ? Math.min(300, Math.max(0, (this._pesoIndice || 0) / 1048576 - 1) * 15) * 1000 : 0;
    const espera = Math.max(0, Math.min(4000, this._primeiraMudanca + 30000 - Date.now()), (this._ultimoIndice || 0) + minimo - Date.now());
    this._backupTimer = setTimeout(() => { this._primeiraMudanca = null; this.backupNow().catch((e) => this.log(t('Backup dell\'indice non riuscito:'), e.message)); }, espera);
  }

  backupNow() {
    if (!this.tg || !this.tg.peer || this._backingUp) return Promise.resolve();
    this._backingUp = true;
    return this._serial(async () => {
      // antes de salvar, junta o que outro computador tenha mudado (para não apagar o trabalho dele)
      try {
        const remoto = await this.tg.findLatestIndex(this.config.lastBackupMsgId);
        if (remoto && !remoto.igual) this._aplicarRemoto(remoto);
      } catch (e) { this.log(t('Impossibile verificare l\'indice del canale:'), e.message); }
      const old = this.config.lastBackupMsgId;
      const json = this.index.toJSON();
      json.baseId = old || null; // de qual índice do canal esta versão partiu (ver _aplicarRemoto)
      const id = await this.tg.backupIndex(json);
      this._ultimoIndice = Date.now(); this._pesoIndice = json.nodes.length * 250; // circa
      clearTimeout(this._backupTimer); this._backupTimer = null; this._primeiraMudanca = null;
      this.config.lastBackupMsgId = id;
      this.saveConfig(this.config);
      this._gravarBase(json);
      if (old && old !== id) await this.tg.deleteMessages([old]).catch(() => {});
      this.log(t('Indice salvato su Telegram (rev'), this.index.rev + ').');
      if (this.index.rev !== json.rev) this._scheduleBackup(); // mudou enquanto enviava: salva de novo
    }).finally(() => { this._backingUp = false; });
  }

  async logout() {
    await this.shutdown();
    if (this.tg) { await this.tg.connect().catch(() => {}); await this.tg.logout(); await this.tg.disconnect(); }
    this.config.session = ''; this.config.channel = null; this.config.lastBackupMsgId = null; this.config.chaveCifra = ''; this.config.cifrar = false;
    if (this.tg) this.tg.chave = null;
    this.saveConfig(this.config);
    try { fs.rmSync(path.join(this.dataDir, 'indice.json'), { force: true }); } catch {}
    try { fs.rmSync(this._arqBase(), { force: true }); } catch {}
    this.index._reset();
    this.user = null; this.status = 'desconectado';
    this._emit();
  }

  async shutdown() {
    this._pararTimers();
    this.miniaturas.parar();
    await this.mounter.unmount().catch(() => {});
    if (this.index.rev && this._backupTimer) { clearTimeout(this._backupTimer); this._backupTimer = null; await this.backupNow().catch(() => {}); }
    try { this.index.saveNow(); } catch {}
    if (this.server) { await this.server.close(); this.server = null; }
    try { this.index.saveNow(); } catch {} // um envio pode ter terminado enquanto o servidor fechava
    if (this.status === 'montado') this.status = 'conectado';
  }
}

module.exports = { Engine, normalizaTelefone };
