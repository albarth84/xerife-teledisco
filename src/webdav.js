'use strict';
// Servidor WebDAV local (127.0.0.1) que expõe o índice + Telegram como sistema de arquivos.
// O rclone (com WinFsp) monta este servidor como letra de unidade no Windows; no Mac, como pasta (FUSE ou NFS).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { norm, parentOf, baseOf, tagParte: tagMsg } = require('./index-store');
const { t: tr } = require('./i18n');
const { Gruppi, Posti, PICCOLO } = require('./gruppi');

const PART_SIZE = 1900 * 1024 * 1024; // abaixo do limite de 2 GB por arquivo do Telegram
// Invii a Telegram contemporanei: gli altri aspettano senza leggere il corpo, quindi senza occupare memoria.
const MAX_INVII = Math.max(1, Math.floor(Number(process.env.TDISK_INVII)) || 4);
const FAKE_TOTAL = 1024 ** 5; // 1 PB: o Windows mostra a unidade como "infinita"

const esc = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
const hrefOf = (p, isDir) => {
  const enc = p.split('/').map((s) => encodeURIComponent(s)).join('/');
  return isDir && !enc.endsWith('/') ? enc + '/' : enc;
};

const MIME = { '.txt': 'text/plain', '.html': 'text/html', '.json': 'application/json', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.mp4': 'video/mp4', '.mkv': 'video/x-matroska', '.mp3': 'audio/mpeg', '.pdf': 'application/pdf', '.zip': 'application/zip' };

// Arquivos que o macOS cria sozinho (._*, .DS_Store, ...): ficam só na memória, nunca vão para o Telegram.
// .metadata_never_index na raiz avisa o Spotlight para não indexar (senão ele baixaria a unidade inteira).
const LIXO_MAC = /^(\._.*|\.DS_Store|\.localized|\.hidden|\.apdisk|\.VolumeIcon\.icns|\.metadata_never_index(_unless_rootfs)?)$/;
const PASTAS_MAC = /^(\.Trashes|\.fseventsd|\.Spotlight-V100|\.TemporaryItems|\.DocumentRevisions-V100)$/;
const ehLixoMac = (p) => LIXO_MAC.test(baseOf(p));
const LIXO_MAX_ARQ = 8 * 1024 * 1024, LIXO_MAX_TOTAL = 64 * 1024 * 1024;

const tagParte = (x) => (x.chat ? `${x.chat.type[0]}${x.chat.id || ''}.${x.msgId}` : x.msgId) + (x.off !== undefined ? `+${x.off}` : '');
const ehBackup = (p) => /^\/(Backup|Proxmox)\//i.test(p || '');

class DriveServer {
  /**
   * @param {object} o
   * @param {import('./index-store').IndexStore} o.index
   * @param {object} o.storage  backend com uploadFile/readRange/deleteMessages
   * @param {string} [o.tmpDir] (não usado: o envio é direto, sem arquivo temporário)
   * @param {string} [o.token]  token Bearer exigido (rclone envia)
   */
  constructor({ index, storage, tmpDir, token, tokenBackup, acessos, log, onActivity, ganchos }) {
    this.index = index;
    this.ganchos = ganchos || {}; // canalPara, aoCriarPasta, aoMover, antesDeApagar (pastas = canais)
    this.storage = storage;
    this.token = token || null;
    this.tokenBackup = tokenBackup || null; // backup di questo computer: solo /Backup, senza cestino
    this.acessos = acessos || []; // T-Disk Server: outros computadores da rede, cada um só na sua pasta
    this.log = log || (() => {});
    this.onActivity = onActivity || (() => {});
    this.server = null;
    this.port = 0;
    this.carenciaApagar = 2 * 60 * 1000; // versão antiga de um arquivo substituído: apaga depois de 2 min
    this.invii = 0; // invii in corso (al massimo MAX_INVII)
    this.filaInvii = []; // chi aspetta un posto
    this.ricezioni = new Posti(16); // blocchi piccoli ricevuti insieme: ognuno sta in memoria finché non parte
    this.gruppi = new Gruppi({ inArrivo: () => this.ricezioni.usati, apri: (c) => this._apriGruppo(c) });
    this.active = new Map(); // id -> {type, name, done, total}
    this.memoria = new Map(); // arquivos do macOS (LIXO_MAC): caminho minúsculo -> nó com .buf
    this._guardarLixo('/.metadata_never_index', Buffer.alloc(0));
  }

  _guardarLixo(p, buf) {
    this.memoria.delete(p.toLowerCase());
    this.memoria.set(p.toLowerCase(), { type: 'file', path: p, size: buf.length, mtime: Date.now(), parts: [], buf });
    let total = 0;
    for (const n of this.memoria.values()) total += n.size;
    for (const [k, n] of this.memoria) { if (total <= LIXO_MAX_TOTAL) break; if (n.path === '/.metadata_never_index') continue; total -= n.size; this.memoria.delete(k); }
  }
  _lixo(p) { return this.memoria.get(p.toLowerCase()) || null; }
  _lixoEm(dir) { const d = norm(dir); return [...this.memoria.values()].filter((n) => parentOf(n.path) === d && this.index.get(d)); }

  /** host: '127.0.0.1' no app; no T-Disk Server (Proxmox, Immich) a rede local. */
  listen(port = 0, host = '127.0.0.1') {
    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => this._handle(req, res).catch((e) => this._fail(res, e)));
      this.server.requestTimeout = 0;
      this.server.headersTimeout = 60000;
      this.server.keepAliveTimeout = 30000;
      this.server.on('error', reject);
      this.server.listen(port, host, () => { this.port = this.server.address().port; resolve(this.port); });
    });
  }

  /** Também em um socket Unix (T-Disk Server: o host do Proxmox chega à unidade sem abrir porta na rede). */
  async listenSocket(arq) {
    await fs.promises.rm(arq, { force: true }); // sobra de quando o serviço caiu
    this.servidorSocket = http.createServer((req, res) => this._handle(req, res).catch((e) => this._fail(res, e)));
    Object.assign(this.servidorSocket, { requestTimeout: 0, headersTimeout: 60000, keepAliveTimeout: 30000 });
    await new Promise((ok, falha) => { this.servidorSocket.on('error', falha); this.servidorSocket.listen(arq, ok); });
  }

  close() { if (this.servidorSocket) { this.servidorSocket.close(); this.servidorSocket.closeAllConnections(); this.servidorSocket = null; } return this._fecharPorta(); }
  _fecharPorta() { return new Promise((r) => (this.server ? this.server.close(() => r()) : r())); }

  _fail(res, e) {
    const map = { ENOENT: 404, EEXIST: 412, EISDIR: 405, ENOTDIR: 409, EPERM: 403, EACCES: 403, EINVAL: 400 };
    const code = map[e.code] || 500;
    if (code === 500) this.log('Errore:', e.stack || e.message);
    if (!res.headersSent) { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }); }
    res.end(String(e.message || e));
  }

  _track(type, name, total, p) {
    const id = crypto.randomBytes(4).toString('hex');
    const t = { id, type, name, p, done: 0, total, started: Date.now() };
    this.active.set(id, t);
    this.onActivity();
    return t;
  }
  _untrack(t) { this.active.delete(t.id); this.onActivity(); }

  /**
   * Quem está pedindo: o token principal vê a unidade toda, mas só vale neste computador (ou pelo socket);
   * os de 'acessos' ({ token, ip, raiz }) vêm da rede e só veem a própria pasta.
   */
  _acesso(req) {
    if (!this.token) return { raiz: '/' };
    const auth = req.headers.authorization || '';
    let dado = null; // Bearer <token> (rclone) ou Basic com o token como senha
    if (auth.startsWith('Bearer ')) dado = auth.slice(7);
    else if (auth.startsWith('Basic ')) { const d = Buffer.from(auth.slice(6), 'base64').toString(); dado = d.slice(d.indexOf(':') + 1); }
    if (!dado) return null;
    const igual = (t) => { const x = Buffer.from(dado), y = Buffer.from(t); return x.length === y.length && crypto.timingSafeEqual(x, y); };
    const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, ''); // vazio = socket Unix
    const locale = !ip || ip === '127.0.0.1' || ip === '::1';
    if (locale && igual(this.token)) return { raiz: '/' };
    if (locale && this.tokenBackup && igual(this.tokenBackup)) return { raiz: '/Backup', diretto: true };
    const a = this.acessos.find((x) => x.ip === ip && igual(x.token));
    return a ? { diretto: true, ...a } : null; // gli altri computer ci tengono solo backup
  }
  _dentro({ raiz }, p) { return raiz === '/' || p !== null && (p.toLowerCase() + '/').startsWith(raiz.toLowerCase() + '/'); }
  _destino(req) { try { return norm(decodeURIComponent(new URL(req.headers.destination, 'http://x').pathname)); } catch { return null; } }

  _pathOf(req) {
    const u = new URL(req.url, 'http://x');
    let p;
    try { p = decodeURIComponent(u.pathname); } catch { p = u.pathname; }
    return norm(p);
  }

  async _handle(req, res) {
    const acesso = this._acesso(req);
    if (!acesso) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="T-Disk"' });
      return res.end();
    }
    req.acesso = acesso;
    const p = this._pathOf(req);
    if (!this._dentro(acesso, p) || (req.headers.destination && !this._dentro(acesso, this._destino(req)))) { res.writeHead(403); return res.end(); }
    res.setHeader('DAV', '1,2');
    res.setHeader('MS-Author-Via', 'DAV');
    if (ehLixoMac(p) && req.method !== 'OPTIONS') return this._handleLixo(req, res, p);
    switch (req.method) {
      case 'OPTIONS':
        res.writeHead(200, { Allow: 'OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, PROPPATCH, MKCOL, MOVE, COPY, LOCK, UNLOCK' });
        return res.end();
      case 'PROPFIND': return this._propfind(req, res, p);
      case 'PROPPATCH': return this._proppatch(req, res, p);
      case 'GET': case 'HEAD': return this._get(req, res, p);
      case 'PUT': return this._daRaggruppare(req, p) ? this._putPiccolo(req, res, p) : this._putInFila(req, res, p);
      case 'DELETE': return this._delete(req, res, p);
      case 'MKCOL': return this._mkcol(req, res, p);
      case 'MOVE': case 'COPY': return this._moveCopy(req, res, p);
      case 'LOCK': return this._lock(req, res, p);
      case 'UNLOCK': res.writeHead(204); return res.end();
      default: res.writeHead(405); return res.end();
    }
  }

  /** Arquivos do macOS (._*, .DS_Store): respondem como arquivos comuns, mas só existem na memória. */
  async _handleLixo(req, res, p) {
    const n = this._lixo(p);
    switch (req.method) {
      case 'PROPFIND': {
        await this._readBody(req);
        if (!n) { res.writeHead(404); return res.end(); }
        res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' });
        return res.end(`<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${this._propXml(n)}</D:multistatus>`);
      }
      case 'GET': case 'HEAD': {
        if (!n) { res.writeHead(404); return res.end(); }
        let b = n.buf, status = 200;
        const headers = { 'Content-Type': 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Last-Modified': new Date(n.mtime).toUTCString() };
        const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
        if (m && b.length) {
          const ini = m[1] === '' ? Math.max(b.length - Number(m[2]), 0) : Number(m[1]);
          const fim = m[1] !== '' && m[2] !== '' ? Math.min(Number(m[2]), b.length - 1) : b.length - 1;
          if (ini >= b.length || ini > fim) { res.writeHead(416, { 'Content-Range': `bytes */${b.length}` }); return res.end(); }
          headers['Content-Range'] = `bytes ${ini}-${fim}/${b.length}`; b = b.subarray(ini, fim + 1); status = 206;
        }
        headers['Content-Length'] = b.length;
        res.writeHead(status, headers);
        return res.end(req.method === 'HEAD' ? undefined : b);
      }
      case 'PUT': {
        const parent = this.index.get(parentOf(p));
        const ch = []; let tam = 0;
        for await (const c of req) { tam += c.length; if (tam <= LIXO_MAX_ARQ) ch.push(c); }
        if (!parent || parent.type !== 'dir') { res.writeHead(409); return res.end(); }
        if (tam > LIXO_MAX_ARQ) { res.writeHead(507); return res.end(); }
        this._guardarLixo(p, Buffer.concat(ch));
        res.writeHead(n ? 204 : 201); return res.end();
      }
      case 'DELETE': this.memoria.delete(p.toLowerCase()); res.writeHead(204); return res.end();
      case 'MOVE': case 'COPY': {
        let dest;
        try { dest = norm(decodeURIComponent(new URL(req.headers.destination, 'http://x').pathname)); } catch { res.writeHead(400); return res.end(); }
        if (!n) { res.writeHead(404); return res.end(); }
        if (!ehLixoMac(dest)) { res.writeHead(403); return res.end(); }
        if (req.method === 'MOVE') this.memoria.delete(p.toLowerCase());
        this._guardarLixo(dest, n.buf);
        res.writeHead(201); return res.end();
      }
      case 'LOCK': return this._lock(req, res, p);
      case 'PROPPATCH': await this._readBody(req); res.writeHead(n ? 207 : 404, { 'Content-Type': 'application/xml; charset=utf-8' }); return res.end(n ? '<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:"/>' : undefined);
      case 'UNLOCK': res.writeHead(204); return res.end();
      default: await this._readBody(req); res.writeHead(403); return res.end();
    }
  }

  _readBody(req) {
    return new Promise((resolve) => { const ch = []; req.on('data', (c) => ch.push(c)); req.on('end', () => resolve(Buffer.concat(ch).toString('utf8'))); });
  }

  _propXml(node) {
    const isDir = node.type === 'dir';
    const mtime = new Date(node.mtime || Date.now()).toUTCString();
    const ctime = new Date(node.ctime || node.mtime || Date.now()).toISOString();
    const name = node.path === '/' ? 'T-Disk' : baseOf(node.path);
    let props = `<D:displayname>${esc(name)}</D:displayname><D:getlastmodified>${mtime}</D:getlastmodified><D:creationdate>${ctime}</D:creationdate>`;
    if (isDir) {
      props += '<D:resourcetype><D:collection/></D:resourcetype>';
      if (node.path === '/') {
        const used = this.index.stats().bytes;
        props += `<D:quota-used-bytes>${used}</D:quota-used-bytes><D:quota-available-bytes>${FAKE_TOTAL - used}</D:quota-available-bytes>`;
      }
    } else {
      const ext = path.extname(node.path).toLowerCase();
      props += `<D:resourcetype/><D:getcontentlength>${node.size || 0}</D:getcontentlength><D:getcontenttype>${MIME[ext] || 'application/octet-stream'}</D:getcontenttype><D:getetag>"${(node.parts || []).map(tagParte).join('-')}-${node.size}"</D:getetag>`;
    }
    props += '<D:supportedlock><D:lockentry><D:lockscope><D:exclusive/></D:lockscope><D:locktype><D:write/></D:locktype></D:lockentry></D:supportedlock>';
    return `<D:response><D:href>${esc(hrefOf(node.path, isDir))}</D:href><D:propstat><D:prop>${props}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`;
  }

  async _propfind(req, res, p) {
    await this._readBody(req);
    const node = this.index.get(p);
    if (!node) { res.writeHead(404); return res.end(); }
    const depth = req.headers.depth === '0' ? 0 : 1;
    let xml = '<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">';
    xml += this._propXml(node);
    if (depth > 0 && node.type === 'dir') {
      const filhos = this.index.list(p);
      for (const c of filhos) xml += this._propXml(c);
      for (const c of this._lixoEm(p)) xml += this._propXml(c);
      if (this.ganchos.aoListar) { try { this.ganchos.aoListar(filhos.filter((c) => c.type === 'file')); } catch {} }
    }
    xml += '</D:multistatus>';
    res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' });
    res.end(xml);
  }

  async _proppatch(req, res, p) {
    const body = await this._readBody(req);
    const node = this.index.get(p);
    if (!node) { res.writeHead(404); return res.end(); }
    // Aceita (e ignora) propriedades do Windows, respondendo OK para cada uma
    const names = [...body.matchAll(/<(?:[\w-]+:)?(Win32\w+|getlastmodified|[\w-]+)\s*(?:xmlns[^>]*)?>/g)].map((m) => m[1]).filter((n) => !['propertyupdate', 'set', 'prop', 'remove'].includes(n));
    const props = [...new Set(names)].map((n) => `<Z:${n} xmlns:Z="urn:schemas-microsoft-com:"/>`).join('');
    res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' });
    res.end(`<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:"><D:response><D:href>${esc(hrefOf(node.path, node.type === 'dir'))}</D:href><D:propstat><D:prop>${props}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response></D:multistatus>`);
  }

  async _get(req, res, p) {
    const node = this.index.get(p);
    if (!node) { res.writeHead(404); return res.end(); }
    if (node.type === 'dir') {
      const items = this.index.list(p).map((c) => `<li><a href="${esc(hrefOf(c.path, c.type === 'dir'))}">${esc(baseOf(c.path))}${c.type === 'dir' ? '/' : ''}</a></li>`).join('');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(req.method === 'HEAD' ? '' : `<!doctype html><meta charset="utf-8"><h3>${esc(node.path)}</h3><ul>${items}</ul>`);
    }
    const size = node.size || 0;
    let start = 0, end = size - 1, status = 200;
    const range = req.headers.range;
    if (range && size > 0) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      if (m) {
        if (m[1] === '') { start = Math.max(size - Number(m[2]), 0); }
        else { start = Number(m[1]); if (m[2] !== '') end = Math.min(Number(m[2]), size - 1); }
        if (start >= size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
        status = 206;
      }
    }
    if ((node.parts || []).some((x) => x.cx) && this.ganchos.podeAbrirCifrado && !this.ganchos.podeAbrirCifrado()) {
      this.log(tr('File cifrato senza password su questo computer:'), node.path, tr('(inserisci la password in Impostazioni > Crittografia)'));
      res.writeHead(403); return res.end('File cifrato: manca la password di cifratura su questo PC');
    }
    const ext = path.extname(node.path).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': size === 0 ? 0 : end - start + 1,
      'Accept-Ranges': 'bytes',
      'Last-Modified': new Date(node.mtime).toUTCString(),
      ETag: `"${(node.parts || []).map(tagParte).join('-')}-${size}"`,
    };
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    res.writeHead(status, headers);
    if (req.method === 'HEAD' || size === 0) return res.end();

    const t = this._track('baixando', baseOf(node.path), end - start + 1, node.path);
    let aborted = false;
    res.on('close', () => { aborted = true; });
    try {
      let partStart = 0;
      for (const part of node.parts) {
        const partEnd = partStart + part.size - 1;
        if (partEnd >= start && partStart <= end) {
          const s = Math.max(start, partStart) - partStart;
          const e = Math.min(end, partEnd) - partStart;
          for await (const buf of this.storage.readRange(part, s, e)) {
            if (aborted) break;
            t.done += buf.length;
            if (Date.now() - (t.aviso || 0) > 1000) { t.aviso = Date.now(); this.onActivity(); }
            if (!res.write(buf)) await new Promise((r) => { const ok = () => { res.off('drain', ok); res.off('close', ok); r(); }; res.on('drain', ok); res.on('close', ok); });
          }
        }
        if (aborted) break;
        partStart += part.size;
      }
      res.end();
    } catch (e) {
      this.log(tr('Lettura non riuscita'), node.path, e.message);
      res.destroy(e);
    } finally { this._untrack(t); }
  }

  /** Un posto per volta: con molti PUT insieme (Proxmox Backup Server) la memoria cresceva senza limite. */
  async _putInFila(req, res, p, corpo, avuto1) {
    req.socket.setKeepAlive(true, 60000); // un client sparito non tiene occupato il posto
    if (this.invii < MAX_INVII) this.invii++;
    else {
      const avuto = await new Promise((ok) => {
        const x = () => { res.off('close', via); ok(true); };
        const via = () => { const i = this.filaInvii.indexOf(x); if (i >= 0) { this.filaInvii.splice(i, 1); ok(false); } };
        this.filaInvii.push(x);
        res.once('close', via);
      });
      if (!avuto) { if (avuto1) avuto1(); return; } // il client ha rinunciato mentre aspettava
    }
    if (avuto1) avuto1();
    try { return await this._put(req, res, p, corpo); } finally {
      const prossimo = this.filaInvii.shift();
      if (prossimo) prossimo(); else this.invii--; // il posto passa direttamente al prossimo
    }
  }
  _daRaggruppare(req, p) {
    if (!this.ganchos.raggruppa || !this.ganchos.raggruppa(p)) return false;
    const cl = req.headers['content-length'];
    return cl === undefined || Number(cl) <= PICCOLO;
  }
  _apriGruppo({ ref, chave }) {
    const nome = chave ? `${crypto.randomBytes(8).toString('hex')}.tdc` : `blocchi-${crypto.randomBytes(8).toString('hex')}.bin`;
    const e = this.storage.novoEnvio({ nome, ref, cifrar: chave, backup: true });
    // 🔒 all'inizio: tutte le versioni, anche vecchie, non lo scambiano per un file messo a mano nel canale
    return { escrever: (b) => e.escrever(b), cancelar: () => e.cancelar(), concluir: (n) => e.concluir(`🔒 T-Disk (${n} blocchi di backup)`) };
  }
  /** Blocco piccolo di un backup: viaggia con altri nello stesso messaggio. Si risponde solo quando è su Telegram. */
  async _putPiccolo(req, res, p) {
    req.socket.setKeepAlive(true, 60000);
    if (!await this.ricezioni.prendi(res)) return;
    let occupato = true;
    const lascia = () => { if (occupato) { occupato = false; this.ricezioni.lascia(); } };
    let t = null;
    try {
      const parent = this.index.get(parentOf(p)), existing = this.index.get(p);
      if (!parent || parent.type !== 'dir' || (existing && existing.type === 'dir')) { lascia(); return await this._put(req, res, p); } // risponde l'errore
      const it = req[Symbol.asyncIterator](), pezzi = [];
      let size = 0, fine = false;
      while (size <= PICCOLO) { const r = await it.next(); if (r.done) { fine = true; break; } pezzi.push(r.value); size += r.value.length; }
      if (!fine) { // più grande del previsto (dimensione non dichiarata): invio normale, a partire da ciò che è già arrivato
        const corpo = (async function* () { while (pezzi.length) yield pezzi.shift(); for (;;) { const r = await it.next(); if (r.done) return; yield r.value; } })();
        return await this._putInFila(req, res, p, corpo, lascia);
      }
      const cl = req.headers['content-length'];
      if (req.aborted || (cl !== undefined && Number(cl) !== size)) throw new Error('Invio annullato');
      const chave = this.ganchos.chaveCifra ? this.ganchos.chaveCifra() : null;
      t = this._track('enviando', baseOf(p), size, p);
      const parts = [];
      if (size) {
        const ref = this.ganchos.canalPara ? await this.ganchos.canalPara(p) : null;
        const g = this.gruppi.aggiungi(JSON.stringify([ref, chave && crypto.createHash('sha256').update(chave).digest('hex')]), { ref, chave }, pezzi, size);
        await g.scritto.catch(() => {}); // l'errore arriva da 'fatto'
        lascia(); t.done = size;
        const r = await g.fatto;
        parts.push(ref ? { ...r, chat: ref, dono: true } : r);
      }
      this._untrack(t);
      await this._registra(res, p, parts, existing, t, chave);
    } finally { lascia(); if (t) this._untrack(t); }
  }

  /** Consuma il corpo senza tenerlo in memoria; finisce anche se il client chiude. */
  _scartaCorpo(req) {
    return new Promise((ok) => { if (req.destroyed || req.readableEnded) return ok(); req.once('end', ok); req.once('close', ok); req.once('error', ok); req.resume(); });
  }

  async _put(req, res, p, corpo) {
    if (p === '/') { res.writeHead(405); return res.end(); }
    const parent = this.index.get(parentOf(p));
    if (!parent || parent.type !== 'dir') { await this._scartaCorpo(req); res.writeHead(409); return res.end('La cartella superiore non esiste'); }
    const existing = this.index.get(p);
    if (existing && existing.type === 'dir') { await this._scartaCorpo(req); res.writeHead(405); return res.end(); }

    // Envio direto: o que chega da unidade vai na hora para o Telegram, sem passar por arquivo no disco.
    // Arquivos acima de 1,9 GB viram várias mensagens (limite de 2 GB por arquivo do Telegram).
    const name = baseOf(p);
    const cl = req.headers['content-length'];
    const total = cl !== undefined && /^\d+$/.test(cl) ? Number(cl) : null;
    const nPartes = total !== null ? Math.max(1, Math.ceil(total / PART_SIZE)) : null;
    const chave = this.ganchos.chaveCifra ? this.ganchos.chaveCifra() : null;
    const parts = [];
    const t = this._track('enviando', name, total || 0, p);
    let ref = null, envio = null, noEnvio = 0, enviadoAntes = 0;
    try {
      ref = this.ganchos.canalPara ? await this.ganchos.canalPara(p) : null;
      const abrir = () => {
        const i = parts.length;
        const tam = total !== null ? Math.min(PART_SIZE, total - i * PART_SIZE) : null;
        const multi = nPartes === null ? null : nPartes > 1;
        const nomeTg = chave ? `${crypto.randomBytes(8).toString('hex')}.tdc` : (multi || (multi === null && i > 0) ? `${name}.parte${String(i + 1).padStart(3, '0')}` : name);
        envio = this.storage.novoEnvio({ nome: nomeTg, tamanho: tam, ref, cifrar: chave, backup: ehBackup(p), onProgress: (n) => { t.done = enviadoAntes + n; if (Date.now() - (t.aviso || 0) > 1000) { t.aviso = Date.now(); this.onActivity(); } } });
        noEnvio = 0;
      };
      const fechar = async () => {
        const i = parts.length;
        const caption = chave ? '🔒 T-Disk (file cifrato)' : `📁 ${p}${nPartes > 1 || (nPartes === null && i > 0) ? ` (parte ${i + 1}${nPartes ? '/' + nPartes : ''})` : ''}`;
        const r = await envio.concluir(caption);
        enviadoAntes += r.size;
        const x = ref ? { msgId: r.msgId, size: r.size, chat: ref, dono: true } : { msgId: r.msgId, size: r.size };
        if (r.cx) x.cx = r.cx;
        parts.push(x);
        envio = null;
      };
      let fim = false;
      req.on('aborted', () => { fim = true; });
      for await (let chunk of corpo || req) {
        while (chunk.length) {
          if (!envio) abrir();
          const take = Math.min(chunk.length, PART_SIZE - noEnvio);
          await envio.escrever(chunk.subarray(0, take));
          noEnvio += take;
          chunk = chunk.subarray(take);
          if (noEnvio >= PART_SIZE) await fechar();
        }
      }
      if (fim || req.aborted) throw new Error('Invio annullato');
      if (envio && noEnvio > 0) await fechar();
      const recebido = parts.reduce((a, x) => a + x.size, 0);
      if (total !== null && recebido !== total) throw new Error(`Invio incompleto (${recebido} di ${total} byte)`);
    } catch (e) {
      if (envio) await envio.cancelar(); // i pezzi gia' in viaggio occupano ancora memoria: il posto si libera dopo
      // desfaz o que já subiu
      if (parts.length) this.storage.deleteMessages(parts.map((x) => x.msgId), ref).catch(() => {});
      this._untrack(t);
      throw e;
    }
    this._untrack(t);

    return this._registra(res, p, parts, existing, t, chave);
  }

  /** Grava no índice e apaga a versão antiga (se ninguém mais usa). */
  async _registra(res, p, parts, existing, t, chave) {
    const size = parts.reduce((a, x) => a + x.size, 0);
    const old = this.index.putFile(p, { size, parts });
    const seg = Math.max((Date.now() - t.started) / 1000, 0.1);
    this.log(tr('Inviato a Telegram: {p} ({mb} MB in {s} s{c})', { p, mb: tr.num(size / 1048576, 1), s: Math.round(seg), c: chave ? tr(', cifrato') : '' }));
    await this._deleteOrphans(old, this.carenciaApagar);
    res.writeHead(existing ? 204 : 201);
    res.end();
  }

  /**
   * Apaga do Telegram as mensagens que nenhum arquivo usa mais. Com 'carencia' (ms), espera antes:
   * se alguém ainda está lendo a versão antiga (ou dois envios do mesmo arquivo se cruzaram), nada quebra.
   */
  async _deleteOrphans(parts, carencia) {
    if (!parts || !parts.length) return;
    if (carencia) { const t = setTimeout(() => this._deleteOrphans(parts).catch(() => {}), carencia); if (t.unref) t.unref(); return; }
    const used = this.index.usedTags();
    // apaga só mensagens dos canais do T-Disk (principal e pastas); conversas importadas nunca são apagadas
    const grupos = new Map();
    for (const x of parts) {
      if (x.chat && !x.dono) continue;
      if (used.has(tagMsg(x))) continue;
      const k = x.chat ? JSON.stringify(x.chat) : '';
      if (!grupos.has(k)) grupos.set(k, new Set());
      grupos.get(k).add(x.msgId);
    }
    for (const [k, ids] of grupos) {
      try { await this.storage.deleteMessages([...ids], k ? JSON.parse(k) : null); } catch (e) { this.log(tr('Impossibile eliminare i messaggi vecchi'), e.message); }
    }
  }

  async _delete(req, res, p) {
    // nel cestino, tranne ciò che eliminano da soli i backup (restic, Proxmox)
    const g = this.ganchos, cestino = g.cestino && !(req.acesso && req.acesso.diretto) && !(g.semCestino && g.semCestino(p));
    const nodi = cestino ? this.index.fileSotto(p) : [];
    const manter = g.antesDeApagar ? g.antesDeApagar(p) : false;
    let removed = this.index.remove(p);
    if (cestino) removed = g.cestino(nodi);
    this.log(tr('Eliminato dall\'unità:'), p);
    if (cestino || !manter) await this._deleteOrphans(removed);
    res.writeHead(204);
    res.end();
  }

  async _mkcol(req, res, p) {
    await this._readBody(req);
    if (PASTAS_MAC.test(baseOf(p))) { res.writeHead(403); return res.end(); } // lixeira, Spotlight... do macOS
    if (this.index.get(p)) { res.writeHead(405); return res.end(); }
    const parent = this.index.get(parentOf(p));
    if (!parent) { res.writeHead(409); return res.end(); }
    this.index.mkdir(p);
    if (this.ganchos.aoCriarPasta) this.ganchos.aoCriarPasta(p);
    res.writeHead(201);
    res.end();
  }

  async _moveCopy(req, res, p) {
    const destHeader = req.headers.destination;
    if (!destHeader) { res.writeHead(400); return res.end('Manca Destination'); }
    let dest;
    try { dest = norm(decodeURIComponent(new URL(destHeader, 'http://x').pathname)); } catch { res.writeHead(400); return res.end(); }
    const overwrite = (req.headers.overwrite || 'T').toUpperCase() !== 'F';
    const existed = !!this.index.get(dest);
    const removed = req.method === 'MOVE' ? this.index.move(p, dest, overwrite) : this.index.copy(p, dest, overwrite);
    await this._deleteOrphans(removed);
    if (this.ganchos.aoMover) this.ganchos.aoMover(p, dest, req.method === 'COPY');
    res.writeHead(existed ? 204 : 201);
    res.end();
  }

  async _lock(req, res, p) {
    await this._readBody(req);
    const token = 'opaquelocktoken:' + crypto.randomUUID();
    if (!this.index.get(p) && !ehLixoMac(p)) {
      // Windows cria arquivo vazio com LOCK antes do PUT
      const parent = this.index.get(parentOf(p));
      if (parent && parent.type === 'dir') this.index.putFile(p, { size: 0, parts: [] });
    }
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Lock-Token': `<${token}>` });
    res.end(`<?xml version="1.0" encoding="utf-8"?><D:prop xmlns:D="DAV:"><D:lockdiscovery><D:activelock><D:locktype><D:write/></D:locktype><D:lockscope><D:exclusive/></D:lockscope><D:depth>0</D:depth><D:timeout>Second-3600</D:timeout><D:locktoken><D:href>${token}</D:href></D:locktoken></D:activelock></D:lockdiscovery></D:prop>`);
  }
}

module.exports = { DriveServer, PART_SIZE, ehBackup };
