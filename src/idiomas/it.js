// Italiano: è la lingua dei testi nel codice. Qui solo i nomi interni che vengono mostrati.
(function (raiz) {
  const d = {
    "enviando": "invio",
    "baixando": "download",
    "recebendo": "ricezione",
  };
  if (typeof module === 'object' && module.exports) module.exports = d;
  else (raiz.TELEDISCO_IDIOMAS = raiz.TELEDISCO_IDIOMAS || {}).it = d;
})(typeof self !== 'undefined' ? self : this);
