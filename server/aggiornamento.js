'use strict';
// Aggiornamenti dalla pagina web: cerca la versione nuova; per installarla lascia la richiesta a tdisk-aggiorna (vedi aggiorna.js),
// perché questo servizio non può modificare i propri file.
const fs = require('fs');
const path = require('path');
const { t } = require('../src/i18n');
const { Atualizador } = require('../src/atualizacao');
const PACOTE = require('../package.json');

const REPO = (/github\.com[/:]([^/]+\/[^/.#]+)/.exec(PACOTE.repository.url) || [])[1];

class Aggiornamento {
  constructor({ engine, dados, config, salvarConfig, statoFile = '/var/lib/tdisk-aggiorna/stato.json', unita = '/etc/systemd/system/tdisk-aggiorna.path', atualizador }) {
    Object.assign(this, { engine, config, salvarConfig, statoFile, unita, richiesta: path.join(dados, 'aggiorna') });
    this.at = atualizador || new Atualizador({ repo: REPO, versao: PACOTE.version, plataforma: 'linux', log: engine.log });
  }
  iniciar() {
    const cerca = () => { if (this.config.atualizarAuto !== false) this.at.verificar().catch(() => {}); };
    setTimeout(cerca, 20000).unref(); this._t = setInterval(cerca, 6 * 3600 * 1000); this._t.unref();
  }
  parar() { clearInterval(this._t); }

  /** Un riavvio farebbe fallire il backup o il ripristino che Proxmox sta facendo; gli altri backup invece riprendono. */
  proxmoxInCorso() { const s = this.engine.server; return !!s && [...s.active.values()].some((a) => /^\/Proxmox\//i.test(a.p || '')); }

  _esito() { try { return JSON.parse(fs.readFileSync(this.statoFile, 'utf8')); } catch { return null; } }
  info() {
    const { versao, nova, ultima, erro, verificando } = this.at.info(), e = this._esito(), adesso = Date.now();
    const inCorso = fs.existsSync(this.richiesta) || (!!e && ['scarica', 'installa'].includes(e.fase) && adesso - e.quando < 30 * 60 * 1000);
    const fallito = !inCorso && e && e.fase === 'errore' && adesso - e.quando < 24 * 3600 * 1000 ? (e.errore === 'PROXMOX' ? t('È in corso un backup di Proxmox: riprova quando è finito.') : t('Aggiornamento non riuscito: {e}', { e: e.errore })) : null;
    return { versao, ultima, verificando, erro: erro || fallito, auto: this.config.atualizarAuto !== false, inCorso, nova: nova && { versao: nova.versao, notas: nova.notas, pagina: nova.pagina, pronta: !!nova.arquivo } };
  }
  async cerca() { await this.at.verificar(); return this.info(); }
  auto(x) { this.config.atualizarAuto = !!x; this.salvarConfig(); }
  installa() {
    const i = this.info();
    if (i.inCorso) throw new Error(t('Aggiornamento in corso...'));
    if (!i.nova || !i.nova.pronta) throw new Error(t('Nessun aggiornamento disponibile.'));
    if (!fs.existsSync(this.unita)) throw new Error(t('Per aggiornare da qui esegui una volta sul server: {c}', { c: 'sh /opt/tdisk/server/installa.sh' }));
    if (this.proxmoxInCorso()) throw new Error(t('È in corso un backup di Proxmox: riprova quando è finito.'));
    fs.writeFileSync(this.richiesta, '');
    this.engine.log(t('Aggiornamento alla versione {v} richiesto dalla pagina web.', { v: i.nova.versao }));
  }
}
module.exports = { Aggiornamento };
