'use strict';
// Navega nos backups com restic (/Backup/<nome>/repo) pela página: versões, pastas, busca, prévia e download.
// A senha de cada backup é pedida na página e fica só na memória, ligada à sessão de quem digitou.
const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { pipeline } = require('stream/promises');
const { t } = require('../src/i18n');
const { Restic } = require('../src/restic');

const OCIOSO = 60 * 60 * 1000;
// só tipos que o navegador mostra sem executar nada (html e svg vão como texto)
const TIPOS = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.heic': 'image/jpeg', '.heif': 'image/jpeg', '.mp4': 'video/mp4', '.mov': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.pdf': 'application/pdf' };
const TEXTO = /\.(txt|md|csv|log|json|xml|ya?ml|ini|conf|cfg|env|sh|bat|ps1|py|js|ts|css|html?|svg|sql|srt|plist|toml|rtf)$/i;
const MAX_PREVIA = 1e9; // maior que isso só baixando
const MAX_CACHE = 3e9;
const MAX_JUNTO = 3; // extrações ao mesmo tempo

class Navegador {
  constructor({ engine, resticPath, rclonePath, dirCache }) {
    Object.assign(this, { engine, resticPath, rclonePath, dirCache });
    this.abertos = new Map(); // sessão + nome -> { senha, uso }
    this.rodando = 0; this.fila = [];
    // prévias já decifradas: ficam só enquanto alguém está olhando (apagadas ao iniciar, ao fechar e depois de 1 h)
    this.dirPrevias = path.join(dirCache, '..', 'anteprime');
    this.previas = new Map(); // chave -> { arq, tam, uso, pronto }
    fs.rmSync(this.dirPrevias, { recursive: true, force: true });
    this._timer = setInterval(() => this._limpar(), 5 * 60000); this._timer.unref();
  }
  nomes() { return this.engine.index.list('/Backup').filter((d) => d.type === 'dir' && this.engine.index.get(`${d.path}/repo/config`)).map((d) => path.posix.basename(d.path)).sort(); }

  _restic(nome, senha) {
    if (!this.nomes().includes(nome)) throw new Error(t('Valore non valido.'));
    return new Restic({ engine: this.engine, resticPath: this.resticPath, rclonePath: this.rclonePath, dirCache: this.dirCache, nome: () => nome, senha: () => senha });
  }
  async abrir(sessao, nome, senha) {
    const v = await this._restic(nome, String(senha || ' ')).versoes();
    this.abertos.set(`${sessao}/${nome}`, { senha: String(senha), uso: Date.now() });
    return v;
  }
  _de(sessao, nome) {
    for (const [k, x] of this.abertos) if (Date.now() - x.uso > OCIOSO) this.abertos.delete(k);
    const x = this.abertos.get(`${sessao}/${nome}`);
    if (!x) throw new Error(t('Apri il backup con la sua password.'));
    x.uso = Date.now();
    return this._restic(nome, x.senha);
  }
  fechar(sessao) { for (const k of this.abertos.keys()) if (k.startsWith(`${sessao}/`)) this.abertos.delete(k); }
  aberto(sessao, nome) { try { this._de(sessao, nome); return true; } catch { return false; } }
  versoes(s, nome) { return this._de(s, nome).versoes(); }
  listar(s, nome, id, pasta) { return this._de(s, nome).listar(id, String(pasta || '/')); }
  buscar(s, nome, id, texto) { return this._de(s, nome).buscar(id, texto); }

  /** Envia um arquivo do backup (ou uma pasta, em .zip). */
  async baixar(sessao, { nome, id, caminho, pasta }, res) {
    const r = this._de(sessao, nome);
    if (this.rodando >= MAX_JUNTO) await new Promise((ok) => this.fila.push(ok));
    if (res.destroyed) { this._livre(true); return; }
    this.rodando++;
    try {
      const p = r.extrair(id, caminho, pasta);
      let erros = '';
      p.stderr.on('data', (d) => { erros = (erros + d).slice(-2000); });
      res.on('close', () => p.kill());
      const arq = path.posix.basename(caminho) || nome;
      await new Promise((ok) => {
        // só responde quando chega o primeiro pedaço: se o restic falhar antes, dá para avisar
        p.stdout.once('data', (d) => {
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(arq + (pasta ? '.zip' : ''))}` });
          res.write(d); p.stdout.pipe(res, { end: false });
        });
        p.on('error', () => { if (!res.headersSent) res.writeHead(500); res.end(); ok(); });
        p.on('close', (c) => {
          if (c && res.headersSent) res.destroy(); // cortado no meio: o navegador mostra que falhou
          else if (c) { res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(r.erro({ codigo: c, erros })); }
          else { if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(arq)}` }); res.end(); } // arquivo vazio
          ok();
        });
      });
    } finally { this.rodando--; this._livre(); }
  }
  fecharTudo() { clearInterval(this._timer); fs.rmSync(this.dirPrevias, { recursive: true, force: true }); }
  _limpar() {
    let total = 0;
    for (const [k, x] of [...this.previas].sort((a, b) => b[1].uso - a[1].uso)) {
      if (!x.arq) continue;
      total += x.tam;
      if (Date.now() - x.uso > OCIOSO || total > MAX_CACHE) { this.previas.delete(k); fs.rm(x.arq, { force: true }, () => {}); }
    }
  }

  /** Arquivo pronto para mostrar: extraído uma vez (HEIC vira JPEG) e guardado por pouco tempo. */
  async _previa(r, nome, id, caminho) {
    const k = crypto.createHash('sha256').update(JSON.stringify([nome, id, caminho])).digest('hex');
    let x = this.previas.get(k);
    if (!x) {
      x = { uso: Date.now(), tam: 0, arq: null };
      this.previas.set(k, x);
      x.pronto = (async () => {
        if (this.rodando >= MAX_JUNTO) await new Promise((ok) => this.fila.push(ok));
        this.rodando++;
        const arq = path.join(this.dirPrevias, k);
        try {
          await fs.promises.mkdir(this.dirPrevias, { recursive: true, mode: 0o700 });
          const p = r.extrair(id, caminho); let erros = '', n = 0;
          p.stderr.on('data', (d) => { erros = (erros + d).slice(-2000); });
          p.stdout.on('data', (d) => { n += d.length; if (n > MAX_PREVIA) p.kill(); });
          const fim = new Promise((ok) => { p.on('close', ok); p.on('error', () => ok(-1)); });
          await pipeline(p.stdout, fs.createWriteStream(arq, { mode: 0o600 }));
          const c = await fim;
          if (n > MAX_PREVIA) throw new Error(t('File troppo grande per l\'anteprima: usa Scarica.'));
          if (c) throw new Error(r.erro({ codigo: c, erros }));
          if (/\.hei[cf]$/i.test(caminho)) {
            await new Promise((ok, falha) => execFile('heif-convert', ['-q', '88', arq, `${arq}.jpg`], { timeout: 60000 }, (e) => (e ? falha(new Error(t('Questo file non si può mostrare qui: usa Scarica.'))) : ok())));
            // fotos com imagens auxiliares saem numeradas
            const saiu = [`${arq}.jpg`, `${arq}-1.jpg`].find((f) => fs.existsSync(f));
            await fs.promises.rename(saiu, arq);
          }
          x.arq = arq; x.tam = (await fs.promises.stat(arq)).size;
        } catch (e) { this.previas.delete(k); fs.rm(arq, { force: true }, () => {}); throw e; } finally { this.rodando--; this._livre(); }
      })();
      x.pronto.catch(() => {});
    }
    await x.pronto;
    x.uso = Date.now(); this._limpar();
    return x;
  }

  /** Prévia no navegador, com trechos (Range): sem eles o Safari não toca vídeos. */
  async mostrar(sessao, { nome, id, caminho }, req, res) {
    const r = this._de(sessao, nome), ext = path.posix.extname(caminho).toLowerCase(), texto = TEXTO.test(caminho);
    if (!TIPOS[ext] && !texto) throw new Error(t('Questo file non si può mostrare qui: usa Scarica.'));
    const x = await this._previa(r, nome, id, caminho);
    const tam = texto ? Math.min(x.tam, 512 * 1024) : x.tam, h = { 'Content-Type': texto ? 'text/plain; charset=utf-8' : TIPOS[ext], 'Cache-Control': 'private, no-store', 'Content-Disposition': 'inline', 'Accept-Ranges': 'bytes' };
    // só o PDF abre dentro de um quadro, e só na própria página
    if (ext === '.pdf') { res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'"); }
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    let ini = 0, fim = tam - 1;
    if (m && (m[1] || m[2])) {
      if (m[1]) { ini = Number(m[1]); if (m[2]) fim = Math.min(fim, Number(m[2])); } else ini = Math.max(0, tam - Number(m[2]));
      if (ini > fim) { res.writeHead(416, { 'Content-Range': `bytes */${tam}` }); return res.end(); }
      h['Content-Range'] = `bytes ${ini}-${fim}/${tam}`;
    }
    res.writeHead(h['Content-Range'] ? 206 : 200, { ...h, 'Content-Length': Math.max(0, fim - ini + 1) });
    if (!tam) return res.end();
    return pipeline(fs.createReadStream(x.arq, { start: ini, end: fim }), res).catch(() => {}); // o navegador fechou antes
  }
  _livre() { const f = this.fila.shift(); if (f) f(); }
}

module.exports = { Navegador };
