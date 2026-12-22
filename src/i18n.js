'use strict';
// Idiomas do TeleDisco. O texto em português é a própria chave: o que não tiver tradução aparece em português.
// Este arquivo roda no processo principal (require) e na janela (<script>, sem Node), por isso o formato.
(function (raiz) {
  const DIC = typeof module === 'object' && module.exports
    ? { it: require('./idiomas/it'), en: require('./idiomas/en') }
    : (raiz.TELEDISCO_IDIOMAS || {});
  const IDIOMAS = [['pt', 'Português (Brasil)'], ['it', 'Italiano'], ['en', 'English']];
  const LOCALE = { pt: 'pt-BR', it: 'it-IT', en: 'en-US' };
  let atual = 'pt';

  /** Código do sistema (ex.: "it-IT", "pt-BR", "en-GB") -> idioma do app. */
  function doSistema(l) {
    l = String(l || '').toLowerCase();
    if (l.startsWith('pt')) return 'pt';
    if (l.startsWith('it')) return 'it';
    return 'en';
  }
  function setIdioma(l) { atual = LOCALE[l] ? l : 'pt'; return atual; }

  function t(chave, vars) {
    let s = (atual !== 'pt' && DIC[atual] && DIC[atual][chave]) || chave;
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, n) => (n in vars ? String(vars[n]) : m));
    return s;
  }
  t.locale = () => LOCALE[atual];
  /** Número com casas decimais no formato do idioma (1,5 em pt/it; 1.5 em en). */
  t.num = (x, casas) => Number(x).toLocaleString(LOCALE[atual], { minimumFractionDigits: casas || 0, maximumFractionDigits: casas || 0 });

  const api = { t, setIdioma, idioma: () => atual, doSistema, IDIOMAS };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.I18N = api;
})(typeof self !== 'undefined' ? self : this);
