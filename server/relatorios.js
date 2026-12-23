'use strict';
// Backups feitos por outros computadores (restic): cada um deixa em /Backup/<nome>/stato.json como foi o último.
// Mostra na página e avisa nas Mensagens Salvas se algum falhou ou parou de fazer backup.
const { t } = require('../src/i18n');

const PASTA = '/Backup';
const PARADO = 3 * 24 * 3600 * 1000;

class Relatorios {
  constructor({ engine, avisar }) {
    this.engine = engine;
    this.avisar = avisar || ((txt) => engine.tg.client.sendMessage('me', { message: txt }));
    this.lista = new Map(); // nome -> { mtime, avisado, ...stato.json }
  }
  iniciar() { this._timer = setInterval(() => this.verificar().catch((e) => this.engine.log(e.message)), 60000); }
  parar() { clearInterval(this._timer); }

  async verificar(agora = Date.now()) {
    const { index, server, status } = this.engine;
    if (!server || status !== 'conectado') return;
    const nomes = new Set();
    for (const d of index.list(PASTA)) {
      const n = d.type === 'dir' && index.get(`${d.path}/stato.json`);
      if (!n || !n.size || n.size > 65536) continue;
      const nome = d.path.slice(PASTA.length + 1);
      nomes.add(nome);
      let r = this.lista.get(nome);
      if (!r || r.mtime !== n.mtime) {
        const x = await fetch(`http://127.0.0.1:${server.port}${n.path.split('/').map(encodeURIComponent).join('/')}`, { headers: { Authorization: `Bearer ${this.engine.token}` } });
        let j; try { j = await x.json(); } catch { continue; }
        r = { mtime: n.mtime, avisado: false, ok: j.ok === true, inicio: Number(j.inicio) || 0, fim: Number(j.fim) || 0, ultimoBom: Number(j.ultimoBom) || 0, mensagem: String(j.mensagem || '').slice(0, 500), novos: Number(j.novos) || 0, total: Number(j.total) || 0, arquivos: Number(j.arquivos) || 0 };
        this.lista.set(nome, r);
      }
      const parado = agora - r.mtime > PARADO;
      if ((!r.ok || parado) && !r.avisado) {
        r.avisado = true;
        await Promise.resolve(this.avisar(r.ok ? t('⚠️ T-Disk: nenhum backup de "{n}" há mais de 3 dias.', { n: nome }) : t('⚠️ T-Disk: o backup de "{n}" falhou.', { n: nome }) + (r.mensagem ? '\n' + r.mensagem : ''))).catch(() => { r.avisado = false; });
      }
    }
    for (const k of this.lista.keys()) if (!nomes.has(k)) this.lista.delete(k);
  }
  estado() { return [...this.lista].map(([nome, r]) => ({ nome, ok: r.ok, fim: r.fim, ultimoBom: r.ultimoBom, mensagem: r.mensagem, novos: r.novos, total: r.total, arquivos: r.arquivos, parado: Date.now() - r.mtime > PARADO })); }
}

module.exports = { Relatorios };
