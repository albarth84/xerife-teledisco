'use strict';
// Navega nos backups com restic (/Backup/<nome>/repo) pela página: versões, pastas, busca, prévia e download.
// A senha de cada backup é pedida na página e fica só na memória, ligada à sessão de quem digitou.
const path = require('path');
const { t } = require('../src/i18n');
const { Restic } = require('../src/restic');

const OCIOSO = 60 * 60 * 1000;
// só tipos que o navegador mostra sem executar nada
const PREVIA = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.mp4': 'video/mp4', '.mov': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4' };
const MAX_JUNTO = 3; // extrações ao mesmo tempo

class Navegador {
  constructor({ engine, resticPath, rclonePath, dirCache }) {
    Object.assign(this, { engine, resticPath, rclonePath, dirCache });
    this.abertos = new Map(); // sessão + nome -> { senha, uso }
    this.rodando = 0; this.fila = [];
  }
  nomes() { return this.engine.index.list('/Backup').filter((d) => d.type === 'dir' && this.engine.index.get(`${d.path}/repo/config`)).map((d) => path.posix.basename(d.path)).sort(); }

  _restic(nome, senha) {
    if (!this.nomes().includes(nome)) throw new Error(t('Valor inválido.'));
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
    if (!x) throw new Error(t('Abra o backup com a senha dele.'));
    x.uso = Date.now();
    return this._restic(nome, x.senha);
  }
  fechar(sessao) { for (const k of this.abertos.keys()) if (k.startsWith(`${sessao}/`)) this.abertos.delete(k); }
  aberto(sessao, nome) { try { this._de(sessao, nome); return true; } catch { return false; } }
  versoes(s, nome) { return this._de(s, nome).versoes(); }
  listar(s, nome, id, pasta) { return this._de(s, nome).listar(id, String(pasta || '/')); }
  buscar(s, nome, id, texto) { return this._de(s, nome).buscar(id, texto); }

  /** Envia um arquivo do backup (ou uma pasta, em .zip). */
  async baixar(sessao, { nome, id, caminho, pasta, ver }, res) {
    const r = this._de(sessao, nome);
    if (this.rodando >= MAX_JUNTO) await new Promise((ok) => this.fila.push(ok));
    if (res.destroyed) { this._livre(true); return; }
    this.rodando++;
    try {
      const p = r.extrair(id, caminho, pasta);
      let erros = '';
      p.stderr.on('data', (d) => { erros = (erros + d).slice(-2000); });
      res.on('close', () => p.kill());
      const arq = path.posix.basename(caminho) || nome, tipo = ver && !pasta && PREVIA[path.posix.extname(caminho).toLowerCase()];
      await new Promise((ok) => {
        // só responde quando chega o primeiro pedaço: se o restic falhar antes, dá para avisar
        p.stdout.once('data', (d) => {
          res.writeHead(200, { 'Content-Type': tipo || 'application/octet-stream', 'Cache-Control': tipo ? 'private, max-age=3600' : 'no-store', 'Content-Disposition': `${tipo ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(arq + (pasta ? '.zip' : ''))}` });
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
  _livre() { const f = this.fila.shift(); if (f) f(); }
}

module.exports = { Navegador, PREVIA };
