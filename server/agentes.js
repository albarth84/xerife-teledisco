'use strict';
// Backups de outros computadores da rede (server/restic: Immich...). Cada um tem um agente que a cada poucos
// segundos conta à página o que está fazendo e pergunta o que fazer: tudo se programa e se vê aqui.
const { t } = require('../src/i18n');
const { marcado } = require('../src/horario');

const PARADO = 3 * 24 * 3600 * 1000;
const SUMIDO = 2 * 60 * 1000; // sem contato há mais que isso: aparece como não conectado
const PADRAO = () => ({ attivo: false, giorni: [0, 1, 2, 3, 4, 5, 6], ora: 4, tieni: [7, 5, 12] });

class Agentes {
  constructor({ config, salvarConfig, avisar, log }) {
    Object.assign(this, { salvarConfig, avisar, log: log || (() => {}) });
    this.dados = config.agentes = config.agentes || {}; // nome -> opções + último resultado
    this.vivos = new Map(); // nome -> { visto, emCurso, ... } (só na memória)
  }
  iniciar() { this._timer = setInterval(() => this.vigiar(), 10 * 60000); }
  parar() { clearInterval(this._timer); }

  _de(nome) { if (!Object.hasOwn(this.dados, nome)) this.dados[nome] = { ...PADRAO(), desde: Date.now() }; return this.dados[nome]; }
  _vivo(nome) { if (!this.vivos.has(nome)) this.vivos.set(nome, { visto: 0, emCurso: false, comando: null }); return this.vivos.get(nome); }
  _conhecido(nome) { if (!Object.hasOwn(this.dados, nome)) throw new Error(t('Valore non valido.')); return this.dados[nome]; }

  /** O agente chama: { emCurso, progresso, cartelle, ultimo }. Resposta: { fai: 'avvia' | 'ferma' | null, tieni }. */
  contato(nome, o, agora = Date.now()) {
    const d = this._de(nome), v = this._vivo(nome), num = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
    v.visto = agora;
    v.emCurso = !!o.emCurso;
    v.progresso = v.emCurso && o.progresso ? { percento: Math.max(0, Math.min(1, num(o.progresso.percento))), fatti: num(o.progresso.fatti), totali: num(o.progresso.totali) } : null;
    v.cartelle = (Array.isArray(o.cartelle) ? o.cartelle : []).slice(0, 50).map((x) => String(x).slice(0, 300));
    const u = o.ultimo;
    if (u && num(u.fim) && num(u.fim) !== (d.ultimo && d.ultimo.fim)) {
      d.ultimo = { ok: u.ok === true, interrotto: u.interrotto === true, inicio: num(u.inicio), fim: num(u.fim), mensagem: String(u.mensagem || '').slice(0, 500), novos: num(u.novos), total: num(u.total), arquivos: num(u.arquivos) };
      if (d.ultimo.ok) { d.ultimoBom = d.ultimo.fim; d.avisado = false; }
      this.salvarConfig();
      this.log(d.ultimo.ok ? t('Backup di "{n}" completato.', { n: nome }) : d.ultimo.interrotto ? t('Backup di "{n}" interrotto.', { n: nome }) : t('Backup di "{n}" non riuscito: {e}', { n: nome, e: d.ultimo.mensagem }));
      if (!d.ultimo.ok && !d.ultimo.interrotto) this._aviso(t('⚠️ T-Disk: il backup di "{n}" non è riuscito.', { n: nome }) + (d.ultimo.mensagem ? '\n' + d.ultimo.mensagem : ''));
    }
    let fai = v.comando;
    v.comando = null;
    if (fai === 'avvia' && v.emCurso) fai = null;
    if (!fai && d.attivo && !v.emCurso && (d.inicio || 0) < marcado(d, new Date(agora))) fai = 'avvia';
    if (fai === 'avvia') { d.inicio = agora; this.salvarConfig(); }
    return { fai: fai || null, tieni: d.tieni };
  }

  comandar(nome, comando) {
    this._conhecido(nome);
    const v = this._vivo(nome);
    if (Date.now() - v.visto > SUMIDO) throw new Error(t('Questo computer non è collegato in questo momento.'));
    v.comando = comando;
  }

  opcoes(nome, o) {
    const d = this._conhecido(nome);
    const int = (x, min, max) => { const n = Number(x); if (x === '' || x === null || !Number.isInteger(n) || n < min || n > max) throw new Error(t('Valore non valido.')); return n; };
    const giorni = [...new Set((Array.isArray(o.giorni) ? o.giorni : []).map((x) => int(x, 0, 6)))].sort();
    if (!giorni.length) throw new Error(t('Scegli almeno un giorno.'));
    if (!Array.isArray(o.tieni) || o.tieni.length !== 3) throw new Error(t('Valore non valido.'));
    const novo = { attivo: !!o.attivo, giorni, ora: int(o.ora, 0, 23), tieni: [int(o.tieni[0], 1, 365), int(o.tieni[1], 0, 520), int(o.tieni[2], 0, 120)] };
    // ligar ou mudar o horário não dispara um backup na hora: vale a partir do próximo horário marcado
    Object.assign(d, novo, { inicio: Date.now(), desde: Date.now(), avisado: false });
    this.salvarConfig();
  }

  remover(nome) { delete this.dados[nome]; this.vivos.delete(nome); }

  /** Avisa (uma vez) se um backup programado não termina bem há mais de 3 dias. */
  vigiar(agora = Date.now()) {
    for (const [nome, d] of Object.entries(this.dados)) {
      const v = this._vivo(nome);
      if (!d.attivo || d.avisado || (v.emCurso && agora - v.visto < SUMIDO)) continue;
      const esperado = marcado(d, new Date(agora)); // com um dia por semana, conta do último horário marcado
      if (agora - Math.max(d.ultimoBom || 0, d.desde || 0) > PARADO && (d.ultimoBom || 0) < esperado && agora - esperado > 2 * 3600 * 1000) {
        d.avisado = true; this.salvarConfig();
        this._aviso(t('⚠️ T-Disk: nessun backup di "{n}" da più di 3 giorni.', { n: nome }));
      }
    }
  }
  _aviso(txt) { Promise.resolve().then(() => this.avisar(txt)).catch((e) => this.log(e.message)); }

  estado(agora = Date.now()) {
    return Object.entries(this.dados).map(([nome, d]) => {
      const v = this._vivo(nome);
      return { nome, conectado: agora - v.visto < SUMIDO, emCurso: v.emCurso, comando: v.comando, progresso: v.progresso || null, cartelle: v.cartelle || [], attivo: d.attivo, giorni: d.giorni, ora: d.ora, tieni: d.tieni, ultimo: d.ultimo || null, ultimoBom: d.ultimoBom || null, proximo: d.attivo ? marcado(d, new Date(agora), 1) : null };
    });
  }
}

module.exports = { Agentes };
