'use strict';
// Backup das pastas deste computador para a unidade, com o restic: cifrado, só o que mudou, com versões anteriores.
// O repositório fica em /Backup/<computador>/repo e é gravado pelo WebDAV local (a unidade não precisa estar montada).
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { t } = require('./i18n');
const { marcado } = require('./horario');

const WIN = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const HORA = 3600 * 1000;
const ESCLUDI = MAC
  ? ['.DS_Store', '.Trash', '.fseventsd', '.Spotlight-V100', path.join(os.homedir(), 'Library/Caches'), path.join(os.homedir(), 'Library/Logs')]
  : ['Thumbs.db', 'desktop.ini', '$RECYCLE.BIN', 'pagefile.sys', 'hiberfil.sys', path.join(os.homedir(), 'AppData\\Local\\Temp')];

const nomeDoComputador = () => os.hostname().split('.')[0].replace(/[^\w -]/g, '_').trim() || 'computer';

class Backup {
  /**
   * @param {object} o
   * @param {object} o.engine  usa server, token, index e status
   * @param {string} o.resticPath
   * @param {string} o.rclonePath
   * @param {string} o.dirDados  cache do restic
   * @param {object} o.config  config.backup = opções e último resultado; config.backupSenha = senha do arquivo (cifrada pelo app)
   * @param {(txt: string) => void} [o.avisar]  notificação quando falha
   */
  constructor(o) {
    Object.assign(this, { log: () => {}, onChange: () => {}, avisar: () => {} }, o);
    this.rodando = null; // 'backup' | 'ripristino'
    this.progresso = null;
    this.proc = null;
  }
  get op() {
    if (!this.config.backup) this.config.backup = { nome: nomeDoComputador(), pastas: [], attivo: false, giorni: [0, 1, 2, 3, 4, 5, 6], ora: 13, tieni: [7, 5, 12], nuvola: true };
    return this.config.backup;
  }
  _salvar() { this.saveConfig(this.config); this.onChange(); }

  estado() {
    const o = this.op;
    return {
      disponivel: fs.existsSync(this.resticPath), nome: o.nome, pastas: o.pastas, temSenha: !!this.config.backupSenha, attivo: o.attivo, giorni: o.giorni, ora: o.ora, tieni: o.tieni, nuvola: o.nuvola !== false,
      emCurso: this.rodando, fase: this.fase || null, progresso: this.progresso, ultimo: o.ultimo || null, ultimoBom: o.ultimoBom || null, proximo: o.attivo ? this._proximo() : null,
    };
  }

  // ---------- restic ----------
  _env(senha) {
    const raiz = `/Backup/${this.op.nome}`;
    return {
      ...process.env,
      PATH: path.dirname(this.rclonePath) + path.delimiter + (process.env.PATH || ''), // o restic acha o rclone daqui
      RESTIC_REPOSITORY: 'rclone:tdisk:repo', RESTIC_PASSWORD: senha || this.config.backupSenha, RESTIC_CACHE_DIR: path.join(this.dirDados, 'cache-restic'), RESTIC_PROGRESS_FPS: '1', GOGC: '30',
      RCLONE_CONFIG: WIN ? 'NUL' : '/dev/null', RCLONE_CONFIG_TDISK_TYPE: 'webdav', RCLONE_CONFIG_TDISK_VENDOR: 'rclone',
      RCLONE_CONFIG_TDISK_URL: `http://127.0.0.1:${this.engine.server.port}${encodeURI(raiz)}`, RCLONE_CONFIG_TDISK_BEARER_TOKEN: this.engine.token,
    };
  }

  /** Roda o restic. Devolve { codigo, saida, erros }; aoLer recebe cada linha JSON. */
  _restic(args, { senha, aoLer, consulta } = {}) {
    if (!this.engine.server) return Promise.reject(new Error(t('Conecte ao Telegram primeiro.')));
    return new Promise((ok, falha) => {
      const p = spawn(this.resticPath, ['-o', 'rclone.connections=3', '--pack-size', '64', '--json', ...args], { env: this._env(senha), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      if (!consulta) this.proc = p; // o que o botão Parar encerra
      let saida = '', erros = '', resto = '';
      p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
      p.stdout.on('data', (d) => {
        if (!aoLer) { saida += d; return; }
        const linhas = (resto + d).split('\n'); resto = linhas.pop();
        for (const l of linhas) { let j; try { j = JSON.parse(l); } catch { continue; } aoLer(j); }
      });
      p.stderr.on('data', (d) => { erros = (erros + d).slice(-20000); });
      p.on('error', falha);
      p.on('close', (codigo) => { if (this.proc === p) this.proc = null; ok({ codigo, saida, erros }); });
    });
  }
  /** Mensagem legível do que o restic escreveu nos erros (linhas JSON ou texto). */
  _erro({ codigo, erros }) {
    const l = erros.split('\n').map((x) => { try { const j = JSON.parse(x); return j.message || (j.error && `${j.error.message || j.error}${j.item ? ` (${j.item})` : ''}`) || ''; } catch { return x; } }).map((x) => x.trim()).filter(Boolean);
    return l.slice(-3).join('\n').slice(0, 500) || `restic: ${codigo}`;
  }
  async _certo(args, o) { const r = await this._restic(args, o); if (r.codigo) throw new Error(this._erro(r)); return r; }

  /** Uma operação por vez (backup, restauração ou consulta). */
  async _ocupar(tipo, fn) {
    if (this.rodando) throw new Error(t('Já há um backup ou uma restauração em andamento.'));
    this.rodando = tipo; this.parado = false; this.onChange();
    try { return await fn(); } finally { this.rodando = null; this.fase = null; this.progresso = null; this.onChange(); }
  }

  // ---------- configuração ----------
  /** Primeira vez: cria o arquivo com esta senha. Se ele já existe (ex.: reinstalou o app), confere a senha. */
  async definirSenha(senha, nome) {
    if (String(senha || '').length < 8) throw new Error(t('A senha precisa ter pelo menos 8 caracteres.'));
    if (nome !== undefined) {
      const n = String(nome).replace(/[^\w -]/g, '_').trim().slice(0, 40);
      if (!n) throw new Error(t('Valor inválido.'));
      this.op.nome = n;
    }
    return this._ocupar('config', async () => {
      const { index } = this.engine, raiz = `/Backup/${this.op.nome}`;
      const existe = !!index.get(`${raiz}/repo/config`);
      if (existe) {
        const r = await this._restic(['cat', 'config'], { senha });
        if (r.codigo === 12) throw new Error(t('Senha errada: já existe um backup com o nome "{n}" e ele usa outra senha.', { n: this.op.nome }));
        if (r.codigo) throw new Error(this._erro(r));
      } else {
        for (const p of ['/Backup', raiz]) if (!index.get(p)) { index.mkdir(p); if (this.engine.pastas) this.engine.pastas.aoCriarPasta(p); }
        await this._certo(['init'], { senha });
      }
      this.config.backupSenha = senha;
      this._salvar();
      this.log(existe ? t('Backup: arquivo existente aberto.') : t('Backup: arquivo criado em {p}.', { p: raiz }));
      return { existia: existe };
    });
  }

  configurar(o) {
    const int = (x, min, max) => { const n = Number(x); if (x === '' || x === null || !Number.isInteger(n) || n < min || n > max) throw new Error(t('Valor inválido.')); return n; };
    const giorni = [...new Set((Array.isArray(o.giorni) ? o.giorni : []).map((x) => int(x, 0, 6)))].sort();
    if (!giorni.length) throw new Error(t('Escolha pelo menos um dia.'));
    if (!Array.isArray(o.tieni) || o.tieni.length !== 3) throw new Error(t('Valor inválido.'));
    const ora = int(o.ora, 0, 23), mudou = !this.op.attivo || ora !== this.op.ora || String(giorni) !== String(this.op.giorni);
    Object.assign(this.op, { attivo: !!o.attivo, giorni, ora, tieni: [int(o.tieni[0], 1, 365), int(o.tieni[1], 0, 520), int(o.tieni[2], 0, 120)], nuvola: !!o.nuvola });
    if (mudou) this.op.inicio = Date.now(); // ligar não dispara na hora: vale a partir do próximo horário
    this._salvar();
    return this.estado();
  }
  adicionarPastas(novas) {
    const unidade = this.engine.mounter && this.engine.mounter.letter;
    for (const p of novas) {
      if (unidade && (p === unidade || p.startsWith(unidade + (WIN ? ':' : '/')))) throw new Error(t('A unidade T-Disk não pode entrar no backup dela mesma.'));
      if (!this.op.pastas.includes(p)) this.op.pastas.push(p);
    }
    this._salvar();
  }
  tirarPasta(p) { this.op.pastas = this.op.pastas.filter((x) => x !== p); this._salvar(); }

  // ---------- programação ----------
  _devido(agora = Date.now()) {
    const o = this.op, m = marcado(o, new Date(agora));
    // se falhou neste horário, tenta de novo 1 h depois
    return o.attivo && !!this.config.backupSenha && o.pastas.length > 0 && !this.rodando && (o.inicio || 0) < m && ((o.tentativa || 0) < m || o.tentativa + HORA <= agora);
  }
  _proximo(agora = Date.now()) {
    const o = this.op, m = marcado(o, new Date(agora));
    if ((o.inicio || 0) >= m) return marcado(o, new Date(agora), 1);
    return (o.tentativa || 0) < m ? agora : Math.max(agora, o.tentativa + HORA);
  }
  iniciar() {
    this._timer = setInterval(() => { if (this.engine.server && ['conectado', 'montado'].includes(this.engine.status) && this._devido()) this.fazer().catch((e) => this.log(e.message)); }, 60 * 1000);
    if (this._timer.unref) this._timer.unref();
  }

  // ---------- backup ----------
  async fazer() {
    const o = this.op;
    if (!this.config.backupSenha) throw new Error(t('Escolha primeiro a senha do backup.'));
    if (!o.pastas.length) throw new Error(t('Escolha pelo menos uma pasta.'));
    return this._ocupar('backup', async () => {
      const inicio = Date.now();
      o.tentativa = inicio; this.saveConfig(this.config);
      let u = { ok: false, inicio };
      try {
        const faltam = o.pastas.filter((p) => !fs.existsSync(p));
        if (faltam.length === o.pastas.length) throw new Error(t('Pasta não encontrada: {p}', { p: faltam.join(', ') }));
        this.log(t('Backup iniciado...'));
        await this._restic(['unlock']); // travas de processos que já morreram
        this._pare();
        let resumo = null; const naoLidos = [];
        const r = await this._restic(['backup', '--tag', 'tdisk', '--host', o.nome, ...(WIN ? [] : ['--one-file-system']), '--exclude-caches', ...(o.nuvola === false ? ['--exclude-cloud-files'] : []),
          ...ESCLUDI.map((x) => `--exclude=${x}`), `--exclude=${this.dirDados}`, ...o.pastas.filter((p) => !faltam.includes(p))], { aoLer: (j) => {
          if (j.message_type === 'status') {
            this.progresso = { percento: j.percent_done || 0, fatti: j.bytes_done || 0, totali: j.total_bytes || 0 };
            if (Date.now() - (this._emitido || 0) > 1000) { this._emitido = Date.now(); this.onChange(); }
          } else if (j.message_type === 'summary') resumo = j;
        } });
        this._pare();
        for (const l of r.erros.split('\n')) { try { const j = JSON.parse(l); if (j.message_type === 'error' && j.item) naoLidos.push(j.item); } catch {} }
        // 3 = backup feito, mas alguns arquivos não puderam ser lidos
        if ((r.codigo && r.codigo !== 3) || !resumo) throw new Error(this._erro(r));
        u = { ok: true, inicio, novos: resumo.data_added_packed || resumo.data_added || 0, total: resumo.total_bytes_processed, arquivos: resumo.total_files_processed, naoLidos: [...naoLidos.slice(0, 20), ...faltam], nNaoLidos: Math.max(naoLidos.length, r.codigo === 3 ? 1 : 0) + faltam.length };
        this.progresso = null; this.fase = 'limpeza'; this.onChange();
        const [g, s, m] = o.tieni;
        await this._certo(['forget', '--tag', 'tdisk', '--host', o.nome, '--group-by', 'host', '--keep-daily', String(g), '--keep-weekly', String(s), '--keep-monthly', String(m)]);
        this._pare();
        // uma vez por semana: apaga do Telegram o que nenhum backup usa e relê uma parte dos dados para conferir
        if ((o.conferido || 0) + 7 * 24 * HORA < Date.now()) {
          await this._certo(['prune', '--max-unused', '10%']); this._pare();
          this.fase = 'conferencia'; this.onChange();
          await this._certo(['check', '--read-data-subset', '1%']); this._pare();
          o.conferido = Date.now();
        }
      } catch (e) {
        u = { ...u, ok: false, interrotto: !!this.parado, mensagem: this.parado ? '' : e.message };
      }
      u.fim = Date.now();
      const antesFalhou = o.ultimo && !o.ultimo.ok && !o.ultimo.interrotto;
      o.ultimo = u;
      if (u.ok) { o.ultimoBom = u.fim; o.inicio = inicio; } else if (u.interrotto) { if (!this._saindo) o.inicio = inicio; }
      this._salvar();
      if (u.ok) this.log(t('Backup pronto: {a} arquivos, {b} MB novos.', { a: u.arquivos, b: t.num(u.novos / 1e6, 1) }));
      else if (u.interrotto) this.log(t('Backup interrompido: o próximo continua do que já foi enviado.'));
      else { this.log(t('O backup falhou: {e}', { e: u.mensagem })); if (!antesFalhou) this.avisar(t('O backup falhou: {e}', { e: u.mensagem })); }
      return u;
    });
  }
  _pare() { if (this.parado) throw new Error('parado'); }

  /** Para o backup ou a restauração em andamento. saindo: o app está fechando, continua no próximo início. */
  async parar(saindo) {
    this.parado = true; this._saindo = !!saindo;
    const p = this.proc;
    if (p) {
      p.kill('SIGINT'); // o restic termina limpo (no Windows o Node encerra o processo)
      await Promise.race([new Promise((r) => p.once('close', r)), new Promise((r) => setTimeout(() => { try { p.kill('SIGKILL'); } catch {} r(); }, 8000))]);
    }
  }

  // ---------- restauração ----------
  async versoes() {
    if (!this.config.backupSenha) return [];
    const r = await this._certo(['snapshots', '--no-lock'], { consulta: true });
    return JSON.parse(r.saida || '[]').map((s) => ({ id: s.id, data: Date.parse(s.time), pastas: s.paths, arquivos: s.summary ? s.summary.total_files_processed : 0, total: s.summary ? s.summary.total_bytes_processed : 0 })).sort((a, b) => b.data - a.data);
  }
  /** Conteúdo de uma pasta de um backup. Sem pasta: as pastas salvas. */
  async listar(id, pasta) {
    this._id(id);
    const itens = [];
    const r = await this._restic(['ls', '--no-lock', id, pasta], { consulta: true, aoLer: (j) => { if (j.struct_type === 'node' && j.path !== pasta && path.posix.dirname(j.path) === pasta) itens.push({ nome: j.name, caminho: j.path, dir: j.type === 'dir', tam: j.size || 0, data: Date.parse(j.mtime) || 0 }); } });
    if (r.codigo) throw new Error(this._erro(r));
    return itens.sort((a, b) => (a.dir === b.dir ? a.nome.localeCompare(b.nome) : a.dir ? -1 : 1));
  }
  /** Restaura itens de uma mesma pasta do backup para dentro de 'destino' (sem sobrescrever o que já existe lá). */
  async restaurar(id, pasta, nomes, destino) {
    this._id(id);
    if (!nomes.length) throw new Error(t('Escolha o que restaurar.'));
    return this._ocupar('ripristino', async () => {
      this.log(t('Restaurando {n} item(ns) em {p}...', { n: nomes.length, p: destino }));
      let resumo = {};
      const r = await this._restic(['restore', '--no-lock', '--overwrite', 'never', ...nomes.map((n) => `--include=/${n.replace(/[\\*?[\]]/g, WIN ? '?' : '\\$&')}`), '--target', destino, `${id}:${pasta}`], { aoLer: (j) => {
        if (j.message_type === 'status') { this.progresso = { percento: j.percent_done || 0, fatti: j.bytes_restored || 0, totali: j.total_bytes || 0 }; if (Date.now() - (this._emitido || 0) > 1000) { this._emitido = Date.now(); this.onChange(); } } else if (j.message_type === 'summary') resumo = j;
      } });
      if (this.parado) throw new Error(t('Restauração interrompida.'));
      if (r.codigo) throw new Error(this._erro(r));
      this.log(t('Restauração pronta: {n} arquivos em {p}.', { n: resumo.files_restored || 0, p: destino }));
      return { arquivos: resumo.files_restored || 0, bytes: resumo.bytes_restored || 0, destino };
    });
  }
  _id(id) { if (!/^[a-f0-9]{64}$/.test(id)) throw new Error(t('Valor inválido.')); }
}

module.exports = { Backup };
