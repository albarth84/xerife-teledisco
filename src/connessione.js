'use strict';
// Connessioni a Telegram per i trasferimenti: una sola per data center, con pause crescenti quando non riesce.
// La libreria ne apriva una nuova per ogni pezzo in attesa e non chiudeva le vecchie: dopo una caduta della rete
// il server ha ritentato centinaia di volte al secondo, fino a finire le porte e la memoria (29/12/2026).
const { Api } = require('telegram');
const { LAYER } = require('telegram/tl/AllTLObjects');
const { t } = require('./i18n');

const TEMPI = {
  connetti: 20000,      // oltre: il tentativo è fallito
  rinuncia: 5 * 60000,  // chi aspetta la connessione da più di così riceve un errore (e di solito riprova)
  pausa: 1000,          // dopo il primo tentativo fallito; poi raddoppia
  pausaMassima: 60000,
  controllo: 15000,
  inattiva: 60000,      // senza richieste: si chiude
  bloccata: 180000,     // una richiesta senza risposta da così tanto: si cambia connessione
};
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
const entro = (p, ms) => { let x; return Promise.race([p, new Promise((_, no) => { x = setTimeout(() => no(new Error(t('tempo scaduto'))), ms); })]).finally(() => clearTimeout(x)); };

class Connessioni {
  constructor(client, log, tempi) {
    this.c = client; this.log = log || (() => {}); this.T = { ...TEMPI, ...tempi };
    this.dc = new Map(); // dcId -> { sender, apertura, falliti, uso, visti }
    client._borrowExportedSender = (id) => this.prendi(id);
    this.apri();
  }
  apri() {
    this.chiuso = false;
    clearInterval(this._t);
    this._t = setInterval(() => this.controlla(), this.T.controllo);
    if (this._t.unref) this._t.unref();
  }
  _stato(id) { if (!this.dc.has(id)) this.dc.set(id, { sender: null, apertura: null, falliti: 0, uso: 0, visti: new Map() }); return this.dc.get(id); }
  _pronto(s) { return !!s && s.isConnected() && !s.isReconnecting && !s.userDisconnected; }

  /** La connessione verso un data center. Chi arriva mentre si sta aprendo aspetta la stessa. */
  async prendi(id) {
    const x = this._stato(id), limite = Date.now() + this.T.rinuncia;
    for (;;) {
      if (this.chiuso || this.c._destroyed) throw new Error(t('Connessione a Telegram chiusa'));
      x.uso = Date.now();
      // la libreria la toglie dal suo elenco quando la chiave non vale più
      if (this._pronto(x.sender) && this.c._exportedSenderPromises.has(id)) return x.sender;
      if (!x.apertura) x.apertura = this._apri(id, x).finally(() => { x.apertura = null; });
      try { await x.apertura; } catch (e) { if (Date.now() > limite) throw e; }
    }
  }

  async _apri(id, x) {
    this._scarta(id, x, 'connessione interrotta');
    if (x.falliti) await dorme(Math.min(this.T.pausaMassima, this.T.pausa * 2 ** (x.falliti - 1)) * (0.75 + Math.random() / 2));
    if (this.chiuso) throw new Error(t('Connessione a Telegram chiusa'));
    const c = this.c, s = c._createExportedSender(id);
    let conn;
    try {
      s._retries = 1; // ai tentativi e alle pause pensa prendi()
      await entro((async () => {
        const dc = await c.getDC(id, !!s.authKey.getKey());
        conn = new c._connection({ ip: dc.ipAddress, port: dc.port, dcId: id, loggers: c._log, proxy: c._proxy, testServers: c.testServers, socket: c.networkSocket });
        if (!await s.connect(conn, false)) throw new Error(t('Telegram non risponde'));
        if (c.session.dcId !== id && !s._authenticated) await this._autorizza(s, id);
      })(), this.T.connetti);
    } catch (e) {
      this._chiudi(s, conn);
      if (++x.falliti === 3) this.log(t('Connessione a Telegram interrotta: riprovo da solo, con pause più lunghe ({e})', { e: e.errorMessage || e.message }));
      throw e;
    }
    if (this.chiuso) { this._chiudi(s, conn); throw new Error(t('Connessione a Telegram chiusa')); }
    if (x.falliti >= 3) this.log(t('Connessione a Telegram ripresa.'));
    s.dcId = id; s.userDisconnected = false;
    x.falliti = 0; x.sender = s; x.visti.clear();
    c._exportedSenderPromises.set(id, Promise.resolve(s));
  }
  async _autorizza(s, id) {
    const c = this.c;
    try {
      const a = await c.invoke(new Api.auth.ExportAuthorization({ dcId: id }));
      c._initRequest.query = new Api.auth.ImportAuthorization({ id: a.id, bytes: a.bytes });
      await s.send(new Api.InvokeWithLayer({ layer: LAYER, query: c._initRequest }));
    } catch (e) { if (e.errorMessage !== 'DC_ID_INVALID') throw e; }
    s._authenticated = true;
  }

  /** Chiude davvero, anche un collegamento ancora a metà. */
  _chiudi(s, conn) {
    s._retries = 0; s._autoReconnect = false; s.userDisconnected = true;
    for (const k of new Set([conn, s._connection])) {
      if (!k) continue;
      Promise.resolve(k.disconnect()).catch(() => {});
      try { if (k.socket && k.socket.client) k.socket.client.destroy(); } catch {}
    }
    Promise.resolve(s.disconnect()).catch(() => {});
  }
  /** Le richieste rimaste senza risposta ricevono un errore: chi le ha fatte le ripete sulla connessione nuova. */
  _scarta(id, x, motivo) {
    const s = x.sender;
    this.c._exportedSenderPromises.delete(id);
    if (!s) return;
    x.sender = null; x.visti.clear();
    const attese = new Set([...s._pendingState.values(), ...s._sendQueue.values(), ...s._sendQueue._pendingStates].filter(Boolean));
    this._chiudi(s);
    for (const r of attese) { r.promise.catch(() => {}); r.reject(new Error(motivo)); }
  }

  controlla(ora = Date.now()) {
    for (const [id, x] of this.dc) {
      if (!x.sender || x.apertura) continue;
      const attese = x.sender._sendQueue._pendingStates.filter(Boolean);
      if (!attese.length) { x.visti.clear(); if (ora - x.uso > this.T.inattiva) this._scarta(id, x, 'inattiva'); continue; }
      const s = x.sender;
      if (!s._userConnected && !s.isReconnecting && !s.isConnecting) { this._scarta(id, x, 'connessione interrotta'); continue; } // caduta, e nessuno la riapriva
      const visti = new Map(attese.map((r) => [r, x.visti.get(r) || ora]));
      x.visti = visti;
      if ([...visti.values()].some((da) => ora - da > this.T.bloccata)) { this.log(t('Telegram non risponde da {n} minuti: apro una connessione nuova.', { n: Math.round(this.T.bloccata / 60000) })); this._scarta(id, x, 'connessione bloccata'); }
    }
    // connessione principale: finiti i suoi tentativi la libreria non ci riprova più
    const p = this.c._sender;
    if (!p || p.userDisconnected || this.c._isSwitchingDc || p._userConnected || p.isReconnecting || p.isConnecting || !p._connection) { if (p && p._userConnected) this._pFalliti = 0; return; }
    if (ora < (this._pProssimo || 0)) return;
    this._pFalliti = (this._pFalliti || 0) + 1;
    this._pProssimo = ora + Math.min(5 * 60000, this.T.controllo * 2 ** Math.min(this._pFalliti, 6));
    p.isReconnecting = true;
    // _reconnect() passa da una disconnessione, che da qui in poi non è voluta
    Promise.resolve(p._reconnect()).catch(() => {}).finally(() => { p.isReconnecting = false; });
  }

  chiudi() { this.chiuso = true; clearInterval(this._t); for (const [id, x] of this.dc) this._scarta(id, x, 'chiusa'); }
}

module.exports = { Connessioni };
