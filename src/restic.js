'use strict';
// Comandos do restic nos backups da unidade (/Backup/<nome>/repo), usados pelo app e pela página do T-Disk Server.
const { spawn } = require('child_process');
const path = require('path');
const { t } = require('./i18n');

const WIN = process.platform === 'win32';
const validarId = (id) => { if (!/^[a-f0-9]{64}$/.test(id)) throw new Error(t('Valore non valido.')); };
const item = (j) => ({ nome: j.name, caminho: j.path, dir: j.type === 'dir', tam: j.size || 0, data: Date.parse(j.mtime) || 0 });
// Windows mette in Documenti dei rimandi nascosti a Immagini, Musica e Video: non sono cartelle e nel backup sono vuoti
const vero = (j) => j.type === 'dir' || j.type === 'file' || (j.type === 'symlink' && !/^\/[A-Z]\//.test(j.path));
const porNome = (a, b) => (a.dir === b.dir ? a.nome.localeCompare(b.nome, undefined, { numeric: true }) : a.dir ? -1 : 1);

class Restic {
  /**
   * @param {object} o
   * @param {object} o.engine  usa server e token (WebDAV local)
   * @param {string} o.resticPath
   * @param {string} o.rclonePath
   * @param {string} o.dirCache
   * @param {() => string} o.nome  pasta do backup em /Backup
   * @param {() => string} o.senha
   */
  constructor(o) { Object.assign(this, o); this.proc = null; }

  _env(senha) {
    return {
      ...process.env,
      PATH: path.dirname(this.rclonePath) + path.delimiter + (process.env.PATH || ''), // o restic acha o rclone daqui
      RESTIC_REPOSITORY: 'rclone:tdisk:repo', RESTIC_PASSWORD: senha || this.senha(), RESTIC_CACHE_DIR: this.dirCache, RESTIC_PROGRESS_FPS: '1', GOGC: '30',
      RCLONE_CONFIG: WIN ? 'NUL' : '/dev/null', RCLONE_CONFIG_TDISK_TYPE: 'webdav', RCLONE_CONFIG_TDISK_VENDOR: 'rclone',
      RCLONE_CONFIG_TDISK_URL: `http://127.0.0.1:${this.engine.server.port}${encodeURI(`/Backup/${this.nome()}`)}`, RCLONE_CONFIG_TDISK_BEARER_TOKEN: this.engine.tokenBackup || this.engine.token,
    };
  }
  _abrir(args, senha) {
    if (!this.engine.server) throw new Error(t('Connettiti prima a Telegram.'));
    return spawn(this.resticPath, ['-o', 'rclone.connections=3', '--pack-size', '64', ...args], { env: this._env(senha), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  }

  /** Roda o restic. Devolve { codigo, saida, erros }; aoLer recebe cada linha JSON. */
  async rodar(args, { senha, aoLer, consulta } = {}) {
    const p = this._abrir(['--json', ...args], senha);
    return new Promise((ok, falha) => {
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
  erro({ codigo, erros }) {
    if (codigo === 12) return t('Password errata.');
    const l = erros.split('\n').map((x) => { try { const j = JSON.parse(x); return j.message || (j.error && `${j.error.message || j.error}${j.item ? ` (${j.item})` : ''}`) || ''; } catch { return x; } }).map((x) => x.trim()).filter(Boolean);
    return l.slice(-3).join('\n').slice(0, 500) || `restic: ${codigo}`;
  }
  async certo(args, o) { const r = await this.rodar(args, o); if (r.codigo) throw new Error(this.erro(r)); return r; }

  async versoes() {
    const r = await this.certo(['snapshots', '--no-lock'], { consulta: true });
    return JSON.parse(r.saida || '[]').map((s) => ({ id: s.id, data: Date.parse(s.time), pastas: s.paths, arquivos: s.summary ? s.summary.total_files_processed : 0, total: s.summary ? s.summary.total_bytes_processed : 0 })).sort((a, b) => b.data - a.data);
  }
  /** Conteúdo de uma pasta de um backup. */
  async listar(id, pasta) {
    validarId(id);
    const itens = [];
    await this.certo(['ls', '--no-lock', id, pasta], { consulta: true, aoLer: (j) => { if (j.struct_type === 'node' && vero(j) && j.path !== pasta && path.posix.dirname(j.path) === pasta) itens.push(item(j)); } });
    return itens.sort(porNome);
  }
  /** Procura por parte do nome em todo o backup (até 500 resultados). */
  async buscar(id, texto) {
    validarId(id);
    const q = String(texto || '').trim().slice(0, 100);
    if (q.length < 2) throw new Error(t('Scrivi almeno 2 lettere.'));
    const r = await this.certo(['find', '--no-lock', '--ignore-case', '--snapshot', id, '--', `*${q.replace(/[\\*?[\]]/g, WIN ? '?' : '\\$&')}*`], { consulta: true });
    const achados = JSON.parse(r.saida || '[]').flatMap((s) => s.matches || []).filter(vero);
    return { itens: achados.slice(0, 500).map((j) => item({ ...j, name: path.posix.basename(j.path) })).sort(porNome), total: achados.length };
  }
  /** Processo que escreve no stdout um arquivo do backup (pasta = .zip). */
  extrair(id, caminho, pasta) {
    validarId(id);
    return this._abrir(['dump', '--no-lock', ...(pasta ? ['--archive', 'zip'] : []), id, caminho]);
  }
}

/** Percorso del backup su questo computer: /C/Foto è C:\Foto. */
const suDisco = (p) => (WIN ? p.replace(/^\/([A-Za-z])(?=\/|$)/, '$1:').replace(/\//g, '\\').replace(/^([A-Za-z]:)$/, '$1\\') : p);

module.exports = { Restic, validarId, suDisco };
