'use strict';
// Lingue di T-Disk. Il testo in italiano è la chiave: ciò che non è tradotto appare in italiano.
// Este arquivo roda no processo principal (require) e na janela (<script>, sem Node), por isso o formato.
(function (raiz) {
  const DIC = typeof module === 'object' && module.exports
    ? { it: require('./idiomas/it'), en: require('./idiomas/en') }
    : (raiz.TELEDISCO_IDIOMAS || {});
  const IDIOMAS = [['it', 'Italiano'], ['en', 'English']];
  const LOCALE = { it: 'it-IT', en: 'en-US' };
  let atual = 'it';

  /** Lingua del sistema (es. "it-IT", "en-GB") -> lingua dell'app: italiano, salvo sistemi in inglese. */
  function doSistema(l) { return String(l || '').toLowerCase().startsWith('en') ? 'en' : 'it'; }
  function setIdioma(l) { atual = LOCALE[l] ? l : 'it'; return atual; }

  function t(chave, vars) {
    let s = (DIC[atual] && DIC[atual][chave]) || chave;
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, n) => (n in vars ? String(vars[n]) : m));
    return s;
  }
  t.locale = () => LOCALE[atual];
  /** Numero con decimali nel formato della lingua (1,5 in italiano; 1.5 in inglese). */
  t.num = (x, casas) => Number(x).toLocaleString(LOCALE[atual], { minimumFractionDigits: casas || 0, maximumFractionDigits: casas || 0 });

  const api = { t, setIdioma, idioma: () => atual, doSistema, IDIOMAS };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.I18N = api;
})(typeof self !== 'undefined' ? self : this);
