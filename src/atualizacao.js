'use strict';
// Atualizações: confere a última versão publicada nos Releases do GitHub e baixa o arquivo certo
// para este computador (instalador .exe, versão portátil ou .dmg do Mac). Nada é instalado sem a pessoa pedir.
const fs = require('fs');
const path = require('path');
const { t } = require('./i18n');

/** "0.10.2" > "0.10.0"? Compara só números (ignora "v" e sufixos como "-beta"). */
function maisNova(a, b) {
  const n = (v) => String(v || '').replace(/^v/i, '').split('-')[0].split('.').map((x) => parseInt(x, 10) || 0);
  const x = n(a), y = n(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
  return false;
}

/** Arquivo do release certo para esta plataforma. */
function escolherArquivo(assets, { plataforma, arch, portatil }) {
  const lista = (assets || []).filter((a) => a && a.browser_download_url);
  if (plataforma === 'darwin') {
    const dmgs = lista.filter((a) => /\.dmg$/i.test(a.name));
    return dmgs.find((a) => /universal/i.test(a.name)) || dmgs.find((a) => a.name.includes(arch === 'arm64' ? 'arm64' : 'x64')) || dmgs[0] || null;
  }
  if (plataforma === 'linux') return lista.find((a) => a.name === 'T-Disk-Server.tar.gz') || null;
  const exes = lista.filter((a) => /\.exe$/i.test(a.name));
  const port = (a) => /portatil|portable/i.test(a.name);
  return (portatil ? exes.find(port) : exes.find((a) => !port(a))) || exes[0] || null;
}

class Atualizador {
  /**
   * @param {object} o
   * @param {string} o.repo  "dono/repositorio" no GitHub
   * @param {string} o.versao  versão instalada
   * @param {string} o.pasta  onde salvar o download
   */
  constructor({ repo, versao, pasta, plataforma, arch, portatil, log, onChange }) {
    Object.assign(this, { repo, versao, pasta, plataforma: plataforma || process.platform, arch: arch || process.arch, portatil: !!portatil });
    this.log = log || (() => {});
    this.onChange = onChange || (() => {});
    this.st = { verificando: false, ultima: null, nova: null, baixando: null, baixado: null, erro: null };
  }

  info() { return { versao: this.versao, repo: this.repo, ...this.st }; }
  _mudou(o) { Object.assign(this.st, o); this.onChange(this.info()); }

  async verificar() {
    if (this.st.verificando) return this.info();
    this._mudou({ verificando: true, erro: null });
    try {
      const r = await fetch(`https://api.github.com/repos/${this.repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Xerife-TeleDisco' } });
      if (r.status === 404) { this._mudou({ nova: null }); return this.info(); } // ainda não há versões publicadas
      if (!r.ok) throw new Error(`GitHub: HTTP ${r.status}`);
      const rel = await r.json();
      const versao = String(rel.tag_name || rel.name || '').replace(/^v/i, '');
      const arquivo = escolherArquivo(rel.assets, this);
      const nova = maisNova(versao, this.versao)
        ? { versao, notas: String(rel.body || '').slice(0, 4000), pagina: rel.html_url, arquivo: arquivo ? { nome: arquivo.name, tamanho: arquivo.size, url: arquivo.browser_download_url } : null }
        : null;
      if (nova && (!this.st.nova || this.st.nova.versao !== nova.versao)) this.log(t('Nuova versione disponibile: {v} (installata: {a}).', { v: nova.versao, a: this.versao }));
      this._mudou({ nova, baixado: nova && this.st.baixado && this.st.nova && this.st.nova.versao === nova.versao ? this.st.baixado : null });
    } catch (e) {
      this._mudou({ erro: t('Impossibile verificare gli aggiornamenti: {e}', { e: e.message }) });
    } finally { this._mudou({ verificando: false, ultima: Date.now() }); }
    return this.info();
  }

  /** Baixa o arquivo da versão nova. Devolve o caminho no disco. */
  async baixar() {
    const nova = this.st.nova;
    if (!nova) throw new Error(t('Nessun aggiornamento disponibile.'));
    if (!nova.arquivo) throw new Error(t('Questa versione non ha un file per questo sistema. Apri la pagina della versione per scaricarla.'));
    if (this.st.baixando) throw new Error(t('Il download è già in corso.'));
    fs.mkdirSync(this.pasta, { recursive: true });
    const destino = path.join(this.pasta, path.basename(nova.arquivo.nome));
    const tmp = destino + '.baixando';
    this._mudou({ baixando: { feito: 0, total: nova.arquivo.tamanho || 0 }, erro: null });
    try {
      const r = await fetch(nova.arquivo.url, { headers: { 'User-Agent': 'Xerife-TeleDisco' }, redirect: 'follow' });
      if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
      const total = Number(r.headers.get('content-length')) || nova.arquivo.tamanho || 0;
      const out = fs.createWriteStream(tmp);
      let feito = 0, aviso = 0;
      for await (const pedaco of r.body) {
        if (!out.write(pedaco)) await new Promise((res) => out.once('drain', res));
        feito += pedaco.length;
        if (Date.now() - aviso > 500) { aviso = Date.now(); this._mudou({ baixando: { feito, total } }); }
      }
      await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res())));
      if (total && feito !== total) throw new Error(t('download incompleto ({a} di {b} byte)', { a: feito, b: total }));
      fs.renameSync(tmp, destino);
      this.log(t('Aggiornamento {v} scaricato: {p}', { v: nova.versao, p: destino }));
      this._mudou({ baixando: null, baixado: destino });
      return destino;
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }); } catch {}
      const m = t('Download dell\'aggiornamento non riuscito: {e}', { e: e.message });
      this._mudou({ baixando: null, erro: m });
      throw new Error(m);
    }
  }
}

module.exports = { Atualizador, maisNova, escolherArquivo };
