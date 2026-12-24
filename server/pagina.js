'use strict';
// Página web do T-Disk Server (rede local): estado, backups do Proxmox e configurações.
// Acesso com senha própria; a primeira senha só pode ser criada com o código de "tdisk-server pagina".
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const i18n = require('../src/i18n');
const { t } = i18n;
// vzdump-qemu-100-2026_12_23-01_00_02.vma.zst (+ .log, .vma.zst.notes), vzdump-lxc-101-....tar.zst
const BACKUP = /^vzdump-(qemu|lxc)-(\d+)-(\d{4}_\d\d_\d\d-\d\d_\d\d_\d\d)\.(vma|tar|tgz)(\.(zst|gz|lzo))?$/;
const PASTA_PVE = '/Proxmox/dump';

const RAIZ = path.join(__dirname, '..');
const ARQUIVOS = {
  '/': ['server/web/index.html', 'text/html; charset=utf-8'],
  '/app.js': ['server/web/app.js', 'text/javascript; charset=utf-8'],
  '/web.css': ['server/web/web.css', 'text/css; charset=utf-8'],
  '/style.css': ['server/web/style.css', 'text/css; charset=utf-8'],
  '/icon.png': ['assets/icon.png', 'image/png'],
  '/it.js': ['src/idiomas/it.js', 'text/javascript; charset=utf-8'],
  '/en.js': ['src/idiomas/en.js', 'text/javascript; charset=utf-8'],
  '/i18n.js': ['src/i18n.js', 'text/javascript; charset=utf-8'],
};
const DURACAO = 30 * 24 * 3600 * 1000;
const hash = (senha, sal) => crypto.scryptSync(String(senha), Buffer.from(sal, 'hex'), 32).toString('hex');
const resumo = (s) => crypto.createHash('sha256').update(s).digest('hex');
const igual = (a, b) => { const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(String(b)).digest(); return crypto.timingSafeEqual(x, y); };

class Pagina {
  constructor({ engine, agentes, navegador, config, salvarConfig, token, versao, unidade, aggiornamento }) {
    Object.assign(this, { engine, agentes, navegador, config, salvarConfig, token, versao, unidade, aggiornamento });
    config.sessoes = config.sessoes || {}; // SHA-256 do cookie -> validade; na config, para continuar válido depois de reiniciar
    this.convite = null;
    this.erros = 0; this.bloqueio = 0;
  }

  listen(porta, host) {
    this.server = http.createServer((req, res) => this._pedido(req, res).catch((e) => { if (!res.headersSent) this._json(res, 500, { ok: false, error: e.message }); else res.destroy(); }));
    return new Promise((ok, falha) => { this.server.on('error', falha); this.server.listen(porta, host, () => ok(this.server.address().port)); });
  }
  close() { this.server.close(); this.server.closeAllConnections(); }

  _json(res, codigo, obj, extra) { res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra }); res.end(JSON.stringify(obj)); }

  _logado(req) {
    if (igual(req.headers.authorization || '', `Bearer ${this.token}`)) return 'token'; // linha de comando
    const m = /(?:^|;\s*)tdisk=([a-f0-9]{64})/.exec(req.headers.cookie || '');
    return m && (this.config.sessoes[resumo(m[1])] || 0) > Date.now() ? m[1] : null;
  }
  _novaSessao() {
    const l = this.config.sessoes; for (const k of Object.keys(l)) if (l[k] < Date.now()) delete l[k];
    const s = crypto.randomBytes(32).toString('hex');
    l[resumo(s)] = Date.now() + DURACAO; this.salvarConfig();
    return { 'Set-Cookie': `tdisk=${s}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${DURACAO / 1000}` };
  }
  _definirSenha(nova) {
    if (String(nova || '').length < 8) throw new Error(t('La password della pagina deve avere almeno 8 caratteri.'));
    const sal = crypto.randomBytes(16).toString('hex');
    this.config.paginaSenha = { sal, hash: hash(nova, sal) };
    this.config.sessoes = {};
    this.salvarConfig(); // quem estava conectado precisa entrar de novo
  }
  /** Depois de 5 erros seguidos, espera 1 minuto. */
  _tentar(certo, erro) {
    if (Date.now() < this.bloqueio) throw new Error(t('Troppi tentativi. Attendi un minuto.'));
    if (certo()) { this.erros = 0; return; }
    if (++this.erros >= 5) { this.erros = 0; this.bloqueio = Date.now() + 60000; }
    throw new Error(erro);
  }

  async _pedido(req, res) {
    const u = new URL(req.url, 'http://x');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; media-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    if (req.method === 'GET' && ARQUIVOS[u.pathname]) {
      const [arq, tipo] = ARQUIVOS[u.pathname];
      res.writeHead(200, { 'Content-Type': tipo, 'Cache-Control': 'no-cache' });
      return res.end(await fs.promises.readFile(path.join(RAIZ, arq)));
    }
    const sessao = this._logado(req);
    if (req.method === 'GET' && u.pathname === '/scarica') {
      if (!sessao) { res.writeHead(401); return res.end(); }
      return this._baixar(req, res, u.searchParams.get('p') || '');
    }
    if (req.method === 'GET' && u.pathname === '/estrai') {
      if (!sessao) { res.writeHead(401); return res.end(); }
      const g = (k) => u.searchParams.get(k) || '';
      const o = { nome: g('nome'), id: g('id'), caminho: g('p'), pasta: g('dir') === '1' };
      try { return await (g('vedi') === '1' ? this.navegador.mostrar(sessao, o, req, res) : this.navegador.baixar(sessao, o, res)); } catch (e) { if (!res.headersSent) res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end(e.message); }
    }
    const m = /^\/api\/([a-z0-9-]+)$/.exec(u.pathname);
    if (req.method !== 'POST' || !m) { res.writeHead(404); return res.end(); }
    // só a própria página pode mandar comandos (não outro site aberto no mesmo navegador)
    if (!/^application\/json/.test(req.headers['content-type'] || '') || (req.headers.origin && req.headers.origin !== `http://${req.headers.host}` && req.headers.origin !== `https://${req.headers.host}`)) return this._json(res, 403, { ok: false, error: '403' });
    let corpo = '';
    for await (const d of req) { corpo += d; if (corpo.length > 1e5) { res.writeHead(413); return res.end(); } }
    try {
      const o = JSON.parse(corpo || '{}');
      if (m[1] === 'entrar') return this._entrar(res, o);
      if (m[1] === 'agente') { // computador com backup nesta unidade: mesmo token e IP do acesso WebDAV dele
        const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
        const a = this.config.acessos.find((x) => x.ip === ip && igual(req.headers.authorization || '', `Bearer ${x.token}`));
        return a ? this._json(res, 200, { ok: true, data: this.agentes.contato(a.nome, o) }) : this._json(res, 401, { ok: false, error: '401' });
      }
      if (!sessao) return this._json(res, 401, { ok: false, temSenha: !!this.config.paginaSenha, idioma: i18n.idioma() });
      if (m[1] === 'convite') { if (sessao !== 'token') return this._json(res, 403, { ok: false, error: '403' }); this.convite = { codigo: crypto.randomBytes(12).toString('hex'), ate: Date.now() + 3600000 }; return this._json(res, 200, { ok: true, data: { codigo: this.convite.codigo } }); }
      if (m[1] === 'accesso') {
        if (sessao !== 'token') return this._json(res, 403, { ok: false, error: '403' });
        if (!/^[a-z0-9-]{1,40}$/i.test(o.nome || '') || !require('net').isIPv4(o.ip || '')) throw new Error('tdisk-server accesso <nome> <ip>');
        const raiz = `/Backup/${o.nome}`, lista = this.config.acessos, novo = { nome: o.nome, ip: o.ip, raiz, token: crypto.randomBytes(24).toString('hex') };
        const i = lista.findIndex((a) => a.nome === o.nome);
        if (i < 0) lista.push(novo); else lista[i] = novo; // de novo com o mesmo nome: troca o token
        this.salvarConfig();
        for (const d of ['/Backup', raiz]) if (!this.engine.index.get(d)) { this.engine.index.mkdir(d); if (d === '/Backup' && this.engine.pastas) this.engine.pastas.aoCriarPasta(d); }
        return this._json(res, 200, { ok: true, data: { token: novo.token, raiz } });
      }
      if (m[1] === 'sair') { delete this.config.sessoes[resumo(sessao)]; this.salvarConfig(); this.navegador.fechar(sessao); return this._json(res, 200, { ok: true }); }
      if (m[1] === 'senha-pagina') {
        this._tentar(() => igual(hash(o.atual, this.config.paginaSenha.sal), this.config.paginaSenha.hash), t('La password attuale non è corretta.'));
        this._definirSenha(o.nova);
        return this._json(res, 200, { ok: true }, this._novaSessao());
      }
      const acoes = this._acoes(sessao);
      if (!Object.hasOwn(acoes, m[1])) return this._json(res, 404, { ok: false, error: '404' });
      return this._json(res, 200, { ok: true, data: await acoes[m[1]](o) });
    } catch (e) { return this._json(res, 200, { ok: false, error: e.errorMessage || e.message }); }
  }

  _entrar(res, { senha, codigo, nova }) {
    if (codigo) {
      this._tentar(() => this.convite && Date.now() < this.convite.ate && igual(codigo, this.convite.codigo), t('Codice scaduto o già usato: esegui di nuovo "tdisk-server pagina".'));
      this._definirSenha(nova);
      this.convite = null;
    } else {
      const s = this.config.paginaSenha;
      this._tentar(() => s && igual(hash(senha, s.sal), s.hash), t('Password errata.'));
    }
    return this._json(res, 200, { ok: true }, this._novaSessao());
  }

  _acoes(sessao) {
    const { engine, config, agentes, navegador } = this;
    return {
      stato: () => this._estado(),
      qr: () => { engine.startQr().catch((e) => engine.log(e.errorMessage || e.message)); },
      'senha-telegram': (o) => engine.checkPassword(String(o.senha || '')),
      disconnetti: () => engine.logout(),
      'backup-avvia': (o) => agentes.comandar(o.nome, 'avvia'),
      'backup-ferma': (o) => agentes.comandar(o.nome, 'ferma'),
      'backup-opzioni': (o) => agentes.opcoes(o.nome, o),
      'sfoglia-apri': (o) => navegador.abrir(sessao, o.nome, o.senha),
      'sfoglia-versioni': (o) => (navegador.aberto(sessao, o.nome) ? navegador.versoes(sessao, o.nome) : null),
      'sfoglia-elenco': (o) => navegador.listar(sessao, o.nome, o.id, o.pasta),
      'sfoglia-cerca': (o) => navegador.buscar(sessao, o.nome, o.id, o.testo),
      'cestino-elenco': (o) => engine.cestino.lista(o.cartella || '/'),
      'cestino-ripristina': (o) => engine.cestinoRipristina(o.scelte),
      'cestino-elimina': (o) => engine.cestinoElimina(o.scelte),
      'cestino-svuota': () => engine.cestinoSvuota(),
      'aggiorna-cerca': () => this.aggiornamento.cerca(),
      'aggiorna-installa': () => this.aggiornamento.installa(),
      'aggiorna-auto': (o) => this.aggiornamento.auto(o.attivo),
      'cifra-liga': (o) => engine.ligarCifra(String(o.senha || '')),
      'cifra-desliga': () => engine.desligarCifra(),
      dispositivo: (o) => engine.setNomeDispositivo(o.nome),
      idioma: (o) => { if (!i18n.IDIOMAS.some(([k]) => k === o.idioma)) throw new Error(t('Valore non valido.')); i18n.setIdioma(o.idioma); config.idioma = o.idioma; this.salvarConfig(); },
    };
  }

  _backups() {
    return this.engine.index.list(PASTA_PVE).map((x) => {
      const nome = path.posix.basename(x.path), m = x.type === 'file' && BACKUP.exec(nome);
      return m && { nome, caminho: x.path, tipo: m[1] === 'qemu' ? 'VM' : 'CT', id: Number(m[2]), data: m[3], byte: x.size, cifrato: x.parts.some((p) => p.cx) };
    }).filter(Boolean).sort((a, b) => a.id - b.id || (a.data < b.data ? 1 : -1));
  }

  _estado() {
    const { engine } = this;
    const s = engine.state();
    return {
      versao: this.versao, idioma: i18n.idioma(), idiomas: i18n.IDIOMAS, status: s.status, semRede: s.semRede, utente: s.user && { nome: s.user.name, username: s.user.username }, qr: s.qr && s.qr.dataUrl,
      dispositivo: engine.nomeDispositivo(), arquivos: s.stats.files, byte: s.stats.bytes, atividade: s.activity, trasferimenti: s.trasferimenti, cestino: s.cestino, cifra: s.cifra, log: s.log, unidade: this.unidade, backups: this._backups(), computadores: this.agentes.estado(), sfogliabili: this.navegador.nomes(),
      aggiornamento: this.aggiornamento.info(), proxmoxInCorso: this.aggiornamento.proxmoxInCorso(),
    };
  }

  /** Baixa um arquivo da unidade pelo WebDAV local (já decifrado). */
  _baixar(req, res, p) {
    const n = this.engine.index.get(p);
    if (!n || n.type !== 'file' || !this.engine.server) { res.writeHead(404); return res.end(); }
    const r = http.request({ host: '127.0.0.1', port: this.engine.server.port, path: n.path.split('/').map(encodeURIComponent).join('/'), agent: false, headers: { Authorization: `Bearer ${this.engine.token}`, ...(req.headers.range ? { Range: req.headers.range } : {}) } }, (x) => {
      const h = { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.posix.basename(n.path))}`, 'Accept-Ranges': 'bytes' };
      for (const k of ['content-length', 'content-range']) if (x.headers[k]) h[k] = x.headers[k];
      res.writeHead(x.statusCode, h);
      x.pipe(res);
      x.on('error', () => res.destroy());
    });
    r.on('error', () => { if (!res.headersSent) res.writeHead(502); res.destroy(); });
    res.on('close', () => r.destroy());
    r.end();
  }
}

module.exports = { Pagina };
