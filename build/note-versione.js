// Stampa le novità di una versione da CHANGELOG.md, per il testo della release: node build/note-versione.js 0.12.0
// Se manca la sezione esce con errore: ogni versione pubblicata deve avere le sue note.
const fs = require('fs');
const path = require('path');
const v = String(process.argv[2] || require('../package.json').version).replace(/^v/, '');
const parti = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8').split(/^## /m).slice(1);
const p = parti.find((x) => x.split(/\s/)[0] === v);
if (!p || !p.split('\n').slice(1).join('').trim()) { console.error(`CHANGELOG.md: mancano le novità della versione ${v}`); process.exit(1); }
console.log(p.split('\n').slice(1).join('\n').trim());
