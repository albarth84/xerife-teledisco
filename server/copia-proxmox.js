'use strict';
// Cópia programada dos backups do Proxmox para a unidade. A pasta "dump" do Proxmox chega ao contêiner só para
// leitura: nada é instalado no host e o job noturno do vzdump não espera o envio.
// De cada VM/contêiner sobe só o backup mais recente; na unidade ficam os N últimos de cada um.
const fs = require('fs');
const http = require('http');
const path = require('path');
const { t } = require('../src/i18n');
const { aPodar, maisRecentes, NOME } = require('../src/proxmox');

class CopiaProxmox {
  /**
   * @param {object} o
   * @param {object} o.engine
   * @param {string} o.origem  pasta dump do Proxmox (só leitura)
   * @param {string} o.destino  pasta na unidade (ex.: /Proxmox/pxmx)
   * @param {number} o.manter  quantos backups de cada VM ficam na unidade
   * @param {number[]} o.dias  dias da semana (0 = domingo)
   * @param {number} o.hora
   * @param {() => object} o.lerEstado  { ultima, erros }
   * @param {(e: object) => void} o.salvarEstado
   */
  constructor(o) { this.ligado = true; Object.assign(this, o); this.log = o.log || (() => {}); this.rodando = null; }

  /** Horário marcado mais próximo de 'agora': o último que já passou (sentido -1) ou o próximo (1). */
  _marcado(agora = new Date(), sentido = -1) {
    for (let i = 0; i <= 7; i++) {
      const d = new Date(agora);
      d.setDate(d.getDate() + i * sentido);
      d.setHours(this.hora, 0, 0, 0);
      if (this.dias.includes(d.getDay()) && (sentido < 0 ? d <= agora : d > agora)) return d.getTime();
    }
    return null;
  }

  /** Está na hora? (se o servidor estava desligado no horário, copia quando voltar; se falhou, tenta 1 h depois) */
  devida(agora = new Date()) {
    const e = this.lerEstado();
    if (!this.ligado) return false;
    return this._feitaAte(e) < this._marcado(agora) && (e.tentativa || 0) + 3600 * 1000 <= agora.getTime();
  }

  /** Conta o início da última cópia: se ela passou do horário seguinte, os backups novos ainda precisam ir. */
  _feitaAte(e) { return Math.max(e.ultimaInicio || e.ultima || 0, e.pulada || 0); }

  /** Próxima cópia automática (ms), ou null se está desligada. */
  proxima(agora = new Date()) {
    if (!this.ligado) return null;
    if (this.devida(agora)) return agora.getTime();
    const e = this.lerEstado(), m = this._marcado(agora);
    if (this._feitaAte(e) < m) return (e.tentativa || 0) + 3600 * 1000;
    return this._marcado(agora, 1);
  }

  iniciar() {
    const ver = () => { if (this.engine.server && this.engine.status === 'conectado' && this.devida()) this.copiar().catch((e) => this.log(e.message)); };
    ver();
    this._timer = setInterval(ver, 5 * 60 * 1000);
  }
  parar() { clearInterval(this._timer); this._encerrando = true; this.interromper(); }

  /** Para a cópia em andamento; a próxima automática fica para o horário seguinte. */
  interromper() {
    this.parando = true;
    if (this._req) this._req.destroy(new Error('interrompido'));
  }

  copiar() { if (!this.rodando) { this.parando = false; this.rodando = this._copiar().finally(() => { this.rodando = null; this.progresso = null; }); } return this.rodando; }

  async _copiar() {
    const inicio = Date.now();
    this.salvarEstado({ ...this.lerEstado(), tentativa: inicio });
    const falhas = [];
    let enviados = 0, bytes = 0;
    let nomes = [];
    try {
      nomes = await fs.promises.readdir(this.origem);
      await this._criarPastas();
    } catch (e) { falhas.push(`${this.origem}: ${e.message}`); }
    const backups = maisRecentes(nomes);
    if (!falhas.length && !backups.length) falhas.push(t('Nenhum backup do Proxmox em {p}.', { p: this.origem }));
    if (!falhas.length) this.log(t('Proxmox: cópia de {n} backup(s) para {p}...', { n: backups.length, p: this.destino }));
    for (const [i, nome] of backups.entries()) {
      this.progresso = { feitos: i, total: backups.length };
      if (this.parando) return this._interrompida();
      try {
        // as notas primeiro: se o backup chegou, elas também chegaram
        if (nomes.includes(`${nome}.notes`)) await this._enviar(`${nome}.notes`);
        const n = await this._enviar(nome);
        if (n) { enviados++; bytes += n; }
      } catch (e) { if (this.parando) return this._interrompida(); falhas.push(`${nome}: ${e.message}`); this.log(t('Proxmox: falhou {n}: {e}', { n: nome, e: e.message })); }
    }
    // só limpa os antigos depois de uma cópia inteira sem falhas
    if (!falhas.length) await this._limpar();
    const horas = (Date.now() - inicio) / 3600000;
    const e = this.lerEstado();
    this.salvarEstado({ ...e, ...(falhas.length ? {} : { ultima: Date.now(), ultimaInicio: inicio }), falhas, enviados, bytes });
    this.log(falhas.length ? t('Proxmox: cópia incompleta ({n} falha(s)); nova tentativa em 1 hora.', { n: falhas.length })
      : t('Proxmox: cópia pronta, {n} backup(s) novo(s), {g} GB em {h} h.', { n: enviados, g: t.num(bytes / 1e9, 1), h: t.num(horas, 1) }));
    if (falhas.length && !(e.falhas || []).length && this.avisar) await Promise.resolve(this.avisar(t('⚠️ T-Disk: a cópia dos backups do Proxmox falhou.') + '\n' + falhas.join('\n'))).catch(() => {});
    return { enviados, bytes, falhas };
  }

  _interrompida() {
    this.log(t('Proxmox: cópia interrompida.'));
    if (!this._encerrando) this.salvarEstado({ ...this.lerEstado(), pulada: Date.now() });
    return null;
  }

  async _criarPastas() {
    let p = '';
    for (const parte of this.destino.split('/').filter(Boolean)) {
      p += `/${parte}`;
      if (!this.engine.index.get(p)) await this._pedido('MKCOL', p);
    }
  }

  /** Envia se ainda não está na unidade com o mesmo tamanho. Devolve os bytes enviados (0 = já estava). */
  async _enviar(nome) {
    const destino = path.posix.join(this.destino, nome);
    const fd = await fs.promises.open(path.join(this.origem, nome), 'r'); // aberto: o vzdump pode apagar no meio
    try {
      const { size } = await fd.stat();
      const ja = this.engine.index.get(destino);
      if (ja && ja.size === size) return 0;
      await this._pedido('PUT', destino, fd.createReadStream({ autoClose: false, highWaterMark: 1 << 20 }), size);
      const n = this.engine.index.get(destino);
      if (!n || n.size !== size) throw new Error(t('o tamanho na unidade não confere'));
      return size;
    } finally { await fd.close().catch(() => {}); }
  }

  /** Pela própria unidade (WebDAV local): mesma divisão em partes, criptografia e índice de qualquer cópia. */
  _pedido(method, p, corpo, tamanho) {
    return new Promise((ok, falha) => {
      const req = this._req = http.request({ host: '127.0.0.1', port: this.engine.server.port, method, path: p.split('/').map(encodeURIComponent).join('/'), agent: false,
        headers: { Authorization: `Bearer ${this.engine.token}`, ...(corpo ? { 'Content-Length': tamanho } : {}) } }, (res) => {
        let txt = '';
        res.on('data', (d) => { if (txt.length < 500) txt += d; });
        res.on('end', () => (res.statusCode < 300 ? ok() : falha(new Error(`HTTP ${res.statusCode} ${txt}`.trim()))));
      });
      req.on('error', falha);
      if (!corpo) return req.end();
      corpo.on('error', (e) => { req.destroy(); falha(e); });
      corpo.pipe(req);
    });
  }

  async _limpar() {
    const nomes = this.engine.index.list(this.destino).filter((n) => n.type === 'file').map((n) => path.posix.basename(n.path));
    const apagar = aPodar(nomes, this.manter);
    for (const nome of apagar) await this._pedido('DELETE', path.posix.join(this.destino, nome));
    if (apagar.length) this.log(t('Proxmox: apagados {n} arquivo(s) de backups antigos (ficam os {k} mais recentes de cada VM).', { n: apagar.length, k: this.manter }));
  }
}

/** Nome de cada VM/contêiner, pelas notas que o Proxmox grava com o backup ("immich-111"). */
async function nomesDasMaquinas(origem) {
  const out = {};
  const nomes = await fs.promises.readdir(origem).catch(() => []);
  for (const n of nomes.filter((x) => x.endsWith('.notes')).sort()) {
    const m = NOME.exec(n);
    if (m) out[m[2]] = (await fs.promises.readFile(path.join(origem, n), 'utf8').catch(() => '')).split('\n')[0].trim().slice(0, 60).replace(new RegExp(`-${m[2]}$`), '');
  }
  return out;
}

module.exports = { CopiaProxmox, nomesDasMaquinas };
