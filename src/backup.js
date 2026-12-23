'use strict';
// Backup das pastas deste computador para a unidade, com o restic: cifrado, só o que mudou, com versões anteriores.
// O repositório fica em /Backup/<computador>/repo e é gravado pelo WebDAV local (a unidade não precisa estar montada).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pipeline } = require('stream/promises');
const { t } = require('./i18n');
const { marcado } = require('./horario');
const { Restic, validarId, suDisco } = require('./restic');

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
    this.restic = new Restic({ engine: this.engine, resticPath: this.resticPath, rclonePath: this.rclonePath, dirCache: path.join(this.dirDados, 'cache-restic'), nome: () => this.op.nome, senha: () => this.config.backupSenha });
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

  /** Uma operação por vez (backup, restauração ou consulta). */
  async _ocupar(tipo, fn) {
    if (this.rodando) throw new Error(t('C\'è già un backup o un ripristino in corso.'));
    this.rodando = tipo; this.parado = false; this.onChange();
    try { return await fn(); } finally { this.rodando = null; this.fase = null; this.progresso = null; this.onChange(); }
  }

  // ---------- configuração ----------
  /** Primeira vez: cria o arquivo com esta senha. Se ele já existe (ex.: reinstalou o app), confere a senha. */
  async definirSenha(senha, nome) {
    if (String(senha || '').length < 8) throw new Error(t('La password deve avere almeno 8 caratteri.'));
    if (nome !== undefined) {
      const n = String(nome).replace(/[^\w -]/g, '_').trim().slice(0, 40);
      if (!n) throw new Error(t('Valore non valido.'));
      this.op.nome = n;
    }
    return this._ocupar('config', async () => {
      const { index } = this.engine, raiz = `/Backup/${this.op.nome}`;
      const existe = !!index.get(`${raiz}/repo/config`);
      if (existe) {
        const r = await this.restic.rodar(['cat', 'config'], { senha });
        if (r.codigo === 12) throw new Error(t('Password errata: esiste già un backup con il nome "{n}" che usa un\'altra password.', { n: this.op.nome }));
        if (r.codigo) throw new Error(this.restic.erro(r));
      } else {
        for (const p of ['/Backup', raiz]) if (!index.get(p)) { index.mkdir(p); if (this.engine.pastas) this.engine.pastas.aoCriarPasta(p); }
        await this.restic.certo(['init'], { senha });
      }
      this.config.backupSenha = senha;
      this._salvar();
      this.log(existe ? t('Backup: aperto l\'archivio esistente.') : t('Backup: archivio creato in {p}.', { p: raiz }));
      return { existia: existe };
    });
  }

  configurar(o) {
    const int = (x, min, max) => { const n = Number(x); if (x === '' || x === null || !Number.isInteger(n) || n < min || n > max) throw new Error(t('Valore non valido.')); return n; };
    const giorni = [...new Set((Array.isArray(o.giorni) ? o.giorni : []).map((x) => int(x, 0, 6)))].sort();
    if (!giorni.length) throw new Error(t('Scegli almeno un giorno.'));
    if (!Array.isArray(o.tieni) || o.tieni.length !== 3) throw new Error(t('Valore non valido.'));
    const ora = int(o.ora, 0, 23), mudou = !this.op.attivo || ora !== this.op.ora || String(giorni) !== String(this.op.giorni);
    Object.assign(this.op, { attivo: !!o.attivo, giorni, ora, tieni: [int(o.tieni[0], 1, 365), int(o.tieni[1], 0, 520), int(o.tieni[2], 0, 120)], nuvola: !!o.nuvola });
    if (mudou) this.op.inicio = Date.now(); // ligar não dispara na hora: vale a partir do próximo horário
    this._salvar();
    return this.estado();
  }
  adicionarPastas(novas) {
    const unidade = this.engine.mounter && this.engine.mounter.letter;
    for (const p of novas) {
      if (unidade && (p === unidade || p.startsWith(unidade + (WIN ? ':' : '/')))) throw new Error(t('L\'unità T-Disk non può far parte del proprio backup.'));
      // la radice contiene il sistema, non i dati: su Mac le cartelle personali stanno su un altro volume e resterebbero fuori
      if (p === '/' || (WIN && /^c:\\?$/i.test(p))) throw new Error(t('Non serve salvare tutto il disco: scegli la tua cartella personale, {p}.', { p: os.homedir() }));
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
    this.limparPrevia();
    this._timer = setInterval(() => { if (this.engine.server && ['conectado', 'montado'].includes(this.engine.status) && this._devido()) this.fazer().catch((e) => this.log(e.message)); }, 60 * 1000);
    if (this._timer.unref) this._timer.unref();
  }

  // ---------- backup ----------
  async fazer() {
    const o = this.op;
    if (!this.config.backupSenha) throw new Error(t('Scegli prima la password del backup.'));
    if (!o.pastas.length) throw new Error(t('Scegli almeno una cartella.'));
    return this._ocupar('backup', async () => {
      const inicio = Date.now();
      o.tentativa = inicio; this.saveConfig(this.config);
      let u = { ok: false, inicio };
      try {
        const faltam = o.pastas.filter((p) => !fs.existsSync(p));
        if (faltam.length === o.pastas.length) throw new Error(t('Cartella non trovata: {p}', { p: faltam.join(', ') }));
        this.log(t('Backup avviato...'));
        await this.restic.rodar(['unlock']); // travas de processos que já morreram
        this._pare();
        let resumo = null; const naoLidos = [];
        const r = await this.restic.rodar(['backup', '--tag', 'tdisk', '--host', o.nome, ...(WIN ? [] : ['--one-file-system']), '--exclude-caches', ...(o.nuvola === false ? ['--exclude-cloud-files'] : []),
          ...ESCLUDI.map((x) => `--exclude=${x}`), `--exclude=${this.dirDados}`, ...o.pastas.filter((p) => !faltam.includes(p))], { aoLer: (j) => {
          if (j.message_type === 'status') {
            this.progresso = { percento: j.percent_done || 0, fatti: j.bytes_done || 0, totali: j.total_bytes || 0 };
            if (Date.now() - (this._emitido || 0) > 1000) { this._emitido = Date.now(); this.onChange(); }
          } else if (j.message_type === 'summary') resumo = j;
        } });
        this._pare();
        for (const l of r.erros.split('\n')) { try { const j = JSON.parse(l); if (j.message_type === 'error' && j.item) naoLidos.push(j.item); } catch {} }
        // 3 = backup feito, mas alguns arquivos não puderam ser lidos
        if ((r.codigo && r.codigo !== 3) || !resumo) throw new Error(this.restic.erro(r));
        u = { ok: true, inicio, novos: resumo.data_added_packed || resumo.data_added || 0, total: resumo.total_bytes_processed, arquivos: resumo.total_files_processed, naoLidos: [...naoLidos.slice(0, 20), ...faltam], nNaoLidos: Math.max(naoLidos.length, r.codigo === 3 ? 1 : 0) + faltam.length };
        this.progresso = null; this.fase = 'limpeza'; this.onChange();
        const [g, s, m] = o.tieni;
        await this.restic.certo(['forget', '--tag', 'tdisk', '--host', o.nome, '--group-by', 'host', '--keep-daily', String(g), '--keep-weekly', String(s), '--keep-monthly', String(m)]);
        this._pare();
        // uma vez por semana: apaga do Telegram o que nenhum backup usa e relê uma parte dos dados para conferir
        if ((o.conferido || 0) + 7 * 24 * HORA < Date.now()) {
          await this.restic.certo(['prune', '--max-unused', '10%']); this._pare();
          this.fase = 'conferencia'; this.onChange();
          await this.restic.certo(['check', '--read-data-subset', '1%']); this._pare();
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
      if (u.ok) this.log(t('Backup completato: {a} file, {b} MB nuovi.', { a: u.arquivos, b: t.num(u.novos / 1e6, 1) }));
      else if (u.interrotto) this.log(t('Backup interrotto: il prossimo riparte da ciò che è già stato inviato.'));
      else { this.log(t('Il backup non è riuscito: {e}', { e: u.mensagem })); if (!antesFalhou) this.avisar(t('Il backup non è riuscito: {e}', { e: u.mensagem })); }
      return u;
    });
  }
  _pare() { if (this.parado) throw new Error('parado'); }

  /** Para o backup ou a restauração em andamento. saindo: o app está fechando, continua no próximo início. */
  async parar(saindo) {
    this.parado = true; this._saindo = !!saindo;
    if (saindo) await this.limparPrevia();
    const p = this.restic.proc;
    if (p) {
      p.kill('SIGINT'); // o restic termina limpo (no Windows o Node encerra o processo)
      await Promise.race([new Promise((r) => p.once('close', r)), new Promise((r) => setTimeout(() => { try { p.kill('SIGKILL'); } catch {} r(); }, 8000))]);
    }
  }

  // ---------- restauração ----------
  async versoes() { return this.config.backupSenha ? this.restic.versoes() : []; }
  listar(id, pasta) { return this.restic.listar(id, pasta); }
  buscar(id, texto) { return this.restic.buscar(id, texto); }
  /** Extrai um arquivo para uma pasta temporária, para a prévia. Só o último fica guardado. */
  async extrairPrevia(id, caminho) {
    const dir = path.join(this.dirDados, 'anteprima');
    await this.limparPrevia();
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    const arq = path.join(dir, path.posix.basename(caminho).replace(/[<>:"/\\|?*]/g, '_'));
    const p = this.restic.extrair(id, caminho); let erros = '';
    p.stderr.on('data', (d) => { erros = (erros + d).slice(-2000); });
    const fim = new Promise((ok) => { p.on('close', ok); p.on('error', () => ok(-1)); });
    await pipeline(p.stdout, fs.createWriteStream(arq));
    const c = await fim;
    if (c) throw new Error(this.restic.erro({ codigo: c, erros }));
    return arq;
  }
  limparPrevia() { return fs.promises.rm(path.join(this.dirDados, 'anteprima'), { recursive: true, force: true }).catch(() => {}); }
  /** Cartella d'origine di un gruppo di elementi, su questo computer. */
  origine(pasta) { return suDisco(pasta); }
  /** Quali di questi elementi esistono già nella destinazione. */
  esistenti(nomes, destino) { return nomes.filter((n) => fs.existsSync(path.join(destino, n))); }

  /**
   * Ripristina elementi di una stessa cartella del backup dentro 'destino'.
   * conflitto, per ciò che esiste già: 'salta' (predefinito), 'sostituisci' o 'entrambi' (accanto, con la data del backup nel nome).
   */
  async restaurar(id, pasta, nomes, destino, conflitto = 'salta') {
    validarId(id);
    if (!nomes.length) throw new Error(t('Scegli cosa ripristinare.'));
    return this._ocupar('ripristino', async () => {
      this.log(t('Ripristino di {n} elementi in {p}...', { n: nomes.length, p: destino }));
      await fs.promises.mkdir(destino, { recursive: true });
      const doppi = conflitto === 'entrambi' ? this.esistenti(nomes, destino) : [], altri = nomes.filter((n) => !doppi.includes(n));
      let arquivos = 0, bytes = 0;
      const estrai = async (lista, dove, sovrascrivi) => {
        let resumo = {};
        const r = await this.restic.rodar(['restore', '--no-lock', '--overwrite', sovrascrivi, ...lista.map((n) => `--include=/${n.replace(/[\\*?[\]]/g, WIN ? '?' : '\\$&')}`), '--target', dove, `${id}:${pasta}`], { aoLer: (j) => {
          if (j.message_type === 'status') { this.progresso = { percento: j.percent_done || 0, fatti: j.bytes_restored || 0, totali: j.total_bytes || 0 }; if (Date.now() - (this._emitido || 0) > 1000) { this._emitido = Date.now(); this.onChange(); } } else if (j.message_type === 'summary') resumo = j;
        } });
        if (this.parado) throw new Error(t('Ripristino interrotto.'));
        if (r.codigo) throw new Error(this.restic.erro(r));
        arquivos += resumo.files_restored || 0; bytes += resumo.bytes_restored || 0;
      };
      if (altri.length) await estrai(altri, destino, conflitto === 'sostituisci' ? 'if-changed' : 'never');
      if (doppi.length) {
        const v = (await this.versoes()).find((x) => x.id === id), d = new Date(v ? v.data : Date.now()), z = (n) => String(n).padStart(2, '0');
        const quando = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}.${z(d.getMinutes())}`;
        const tmp = await fs.promises.mkdtemp(path.join(destino, '.t-disk-ripristino-')); // stesso disco: poi basta rinominare
        try {
          await estrai(doppi, tmp, 'always');
          for (const n of doppi) {
            const da = path.join(tmp, n); if (!fs.existsSync(da)) continue;
            const est = fs.statSync(da).isDirectory() ? '' : path.extname(n), base = n.slice(0, n.length - est.length);
            let a = path.join(destino, `${base} (${quando})${est}`);
            for (let i = 2; fs.existsSync(a); i++) a = path.join(destino, `${base} (${quando}) ${i}${est}`);
            await fs.promises.rename(da, a);
          }
        } finally { await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {}); }
      }
      this.log(t('Ripristino completato: {n} file in {p}.', { n: arquivos, p: destino }));
      return { arquivos, bytes, destino };
    });
  }
}

module.exports = { Backup };
