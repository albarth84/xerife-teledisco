'use strict';
// Mac: backup do Time Machine dentro da unidade. O Time Machine não grava em pastas de rede comuns, então o
// T-Disk cria uma imagem de disco APFS (sparsebundle) na pasta "Time Machine" da unidade, monta essa imagem
// como disco e a registra como destino do Time Machine.
// O hdiutil não cria nem abre imagens no FUSE-T: por isso a pasta "Time Machine" ganha uma montagem própria,
// sempre em NFS (com cache e travas locais), escondida na pasta de dados do app. A unidade continua no FUSE.
// IMPORTANTE: tudo que toca a unidade roda em outro processo (hdiutil, mkdir) e de forma assíncrona,
// porque este processo é o servidor da unidade (uma chamada síncrona trava tudo).
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { t } = require('./i18n');
const { Mounter } = require('./mount');

const PASTA = 'Time Machine';
const VOLUME = 'T-Disk Time Machine';
const BANDA = 131072; // setores de 512 bytes = 64 MB por arquivo da imagem (menos mensagens no Telegram)

const run = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout) + String(stderr) })));

/** Executa como administrador (o macOS pede a senha do Mac). */
async function comoAdmin(comando, aviso) {
  const script = `do shell script ${JSON.stringify(comando)} with prompt ${JSON.stringify(aviso)} with administrator privileges`;
  const r = await run('/usr/bin/osascript', ['-e', script]);
  if (!r.ok && /-128|User cancel/i.test(r.out)) throw new Error(t('Operação cancelada.'));
  return r;
}
const aspas = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

class TimeMachine {
  /**
   * @param {object} o
   * @param {() => string|null} o.unidade  pasta onde a unidade está montada (null = desmontada)
   * @param {() => {port:number, token:string}} o.servidor  servidor local da unidade
   * @param {string} o.rclonePath
   * @param {string} o.dirDados  onde ficam a montagem própria e o cache dela
   * @param {object} o.config  config.timeMachine = { ligado, tamanhoGB }
   */
  constructor({ unidade, servidor, rclonePath, dirDados, config, saveConfig, log }) {
    Object.assign(this, { unidade, servidor, config, saveConfig, log: log || (() => {}) });
    this.ponto = path.join(dirDados, 'timemachine-nfs');
    this.montagem = new Mounter({ rclonePath, cacheDir: path.join(dirDados, 'cache-timemachine'), log: this.log });
    this.volume = null; // onde a imagem está montada (/Volumes/T-Disk Time Machine)
    this.ocupado = false;
  }

  _imagem() {
    const nome = (os.hostname().replace(/\.local$/, '').replace(/[^\w .-]/g, '_') || 'Mac');
    return path.join(this.ponto, `${nome}.sparsebundle`);
  }

  /** Monta só a pasta "Time Machine" da unidade, em NFS (criando a pasta pela unidade, para virar canal). */
  async _montarPasta() {
    if (this.montagem.letter) return;
    if (!this.unidade()) throw new Error(t('Monte a unidade antes de ativar o Time Machine.'));
    await run('/bin/mkdir', ['-p', path.join(this.unidade(), PASTA)]);
    const s = this.servidor();
    await this.montagem.mount({ letter: this.ponto, port: s.port, token: s.token, label: VOLUME, cacheSizeGB: 20, comCache: true, forcarNfs: true, subpasta: PASTA });
  }

  info() {
    const c = this.config.timeMachine || {};
    return { ligado: !!c.ligado, tamanhoGB: c.tamanhoGB || 500, volume: this.volume, ocupado: this.ocupado };
  }

  /** Cria a imagem (se ainda não existe), monta e registra como destino do Time Machine. */
  async ativar(tamanhoGB) {
    if (!this.unidade()) throw new Error(t('Monte a unidade antes de ativar o Time Machine.'));
    this.ocupado = true;
    try {
      const gb = Math.max(50, Math.min(16384, Math.round(Number(tamanhoGB) || 500)));
      await this.criarImagem(gb);
      await this.anexar();
      const r = await comoAdmin(`/usr/bin/tmutil setdestination -a ${aspas(this.volume)}`, t('O T-Disk vai registrar o disco "T-Disk Time Machine" como destino do Time Machine.'));
      if (!r.ok) throw new Error(t('O Time Machine não aceitou o disco: {e}', { e: r.out.trim() }));
      this.config.timeMachine = { ligado: true, tamanhoGB: gb };
      this.saveConfig(this.config);
      this.log(t('Time Machine ativado: os backups vão para a pasta "Time Machine" da unidade.'));
      return this.info();
    } finally { this.ocupado = false; }
  }

  /** Cria a imagem de disco na pasta "Time Machine" da unidade, se ainda não existir. */
  async criarImagem(gb) {
    await this._montarPasta();
    const img = this._imagem();
    if ((await run('/bin/test', ['-d', img])).ok) return img;
    this.log(t('Criando a imagem do Time Machine ({g} GB no máximo)...', { g: gb }));
    const r = await run('/usr/bin/hdiutil', ['create', '-size', `${gb}g`, '-type', 'SPARSEBUNDLE', '-fs', 'APFS', '-volname', VOLUME, '-imagekey', `sparse-band-size=${BANDA}`, img]);
    if (!r.ok) throw new Error(t('Não consegui criar a imagem do Time Machine: {e}', { e: r.out.trim() }));
    return img;
  }

  /** Tira o disco dos destinos do Time Machine e desmonta a imagem (os backups continuam na unidade). */
  async desativar() {
    this.ocupado = true;
    try {
      if (this.volume) {
        const id = await this._idDestino();
        if (id) {
          const r = await comoAdmin(`/usr/bin/tmutil removedestination ${aspas(id)}`, t('O T-Disk vai tirar o disco "T-Disk Time Machine" dos destinos do Time Machine.'));
          if (!r.ok) throw new Error(t('Não consegui tirar o destino do Time Machine: {e}', { e: r.out.trim() }));
        }
      }
      await this.desanexar();
      this.config.timeMachine = { ...(this.config.timeMachine || {}), ligado: false };
      this.saveConfig(this.config);
      this.log(t('Time Machine desativado. Os backups já feitos continuam na pasta "Time Machine" da unidade.'));
      return this.info();
    } finally { this.ocupado = false; }
  }

  async _idDestino() {
    const r = await run('/usr/bin/tmutil', ['destinationinfo']);
    for (const bloco of r.out.split(/^=+$/m)) {
      if (this.volume && bloco.includes(this.volume)) { const m = /^ID\s*:\s*(\S+)/m.exec(bloco); if (m) return m[1]; }
    }
    return null;
  }

  /** Monta a imagem como disco (chamado depois de montar a unidade, se o Time Machine estiver ligado). */
  async anexar() {
    if (this.volume) return this.volume;
    await this._montarPasta();
    const r = await run('/usr/bin/hdiutil', ['attach', '-nobrowse', '-owners', 'on', '-plist', this._imagem()]);
    const m = /<key>mount-point<\/key>\s*<string>([^<]+)<\/string>/.exec(r.out);
    if (!r.ok || !m) throw new Error(t('Não consegui montar a imagem do Time Machine: {e}', { e: r.out.trim().slice(-300) }));
    this.volume = m[1];
    return this.volume;
  }

  /** Desmonta a imagem antes de desmontar a unidade (senão o backup pode ficar danificado). */
  async desanexar() {
    if (!this.volume) { await this.montagem.unmount(); return; }
    const vol = this.volume;
    let r = await run('/usr/bin/hdiutil', ['detach', vol]);
    if (!r.ok) {
      this.log(t('O Time Machine ainda está usando o disco; parando o backup...'));
      await run('/usr/bin/tmutil', ['stopbackup']);
      await new Promise((ok) => setTimeout(ok, 5000));
      r = await run('/usr/bin/hdiutil', ['detach', '-force', vol]);
    }
    if (!r.ok) this.log(t('Não consegui desmontar {p}: {e}', { p: vol, e: r.out.trim() }));
    this.volume = null;
    await this.montagem.unmount();
  }
}

module.exports = { TimeMachine };
