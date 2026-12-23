'use strict';
/** Horário marcado mais próximo de 'agora': o último que já passou (sentido -1) ou o próximo (1). giorni: 0 = domingo. */
function marcado({ giorni, ora }, agora, sentido = -1) {
  for (let i = 0; i <= 7; i++) {
    const d = new Date(agora);
    d.setDate(d.getDate() + i * sentido);
    d.setHours(ora, 0, 0, 0);
    if (giorni.includes(d.getDay()) && (sentido < 0 ? d <= agora : d > agora)) return d.getTime();
  }
  return null;
}

module.exports = { marcado };
