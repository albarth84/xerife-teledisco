// Lista os textos traduzíveis (la chiave è il testo italiano) e mostra os que faltam em cada idioma.
// Uso: node build/chaves-idiomas.js [--json]
'use strict';
const fs = require('fs');
const path = require('path');
const raiz = path.join(__dirname, '..');
const chaves = new Set();
const norm = (s) => s.replace(/\s+/g, ' ').trim();

const html = ['renderer/index.html', 'server/web/index.html'].map((f) => fs.readFileSync(path.join(raiz, f), 'utf8')).join('\n');
for (const m of html.matchAll(/<(\w+)\b[^>]*\sdata-t(?=[\s>])[^>]*>/g)) {
  const tag = m[1];
  let i = m.index + m[0].length, nivel = 1;
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'g');
  re.lastIndex = i;
  let x;
  while ((x = re.exec(html))) { nivel += x[1] ? -1 : 1; if (!nivel) break; }
  chaves.add(norm(html.slice(i, x.index)));
}
for (const m of html.matchAll(/data-t-ph[^>]*placeholder="([^"]*)"/g)) chaves.add(m[1]);

const js = ['main.js', 'renderer/app.js', ...fs.readdirSync(path.join(raiz, 'src')).filter((f) => f.endsWith('.js') && f !== 'i18n.js').map((f) => 'src/' + f), 'server/tdisk-server.js', 'server/pagina.js', 'server/agentes.js', 'server/navegador.js', 'server/web/app.js', 'nativo/nucleo.js'];
for (const f of js) {
  const s = fs.readFileSync(path.join(raiz, f), 'utf8');
  for (const m of s.matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)) chaves.add(m[1].replace(/\\'/g, "'"));
  for (const m of s.matchAll(/\btr\('((?:[^'\\]|\\.)*)'/g)) chaves.add(m[1].replace(/\\'/g, "'"));
}
// app nativo do Mac: t("...")
for (const f of fs.readdirSync(path.join(raiz, 'nativo', 'mac', 'app'))) for (const m of fs.readFileSync(path.join(raiz, 'nativo', 'mac', 'app', f), 'utf8').matchAll(/\bt\("((?:[^"\\]|\\.)*)"/g)) chaves.add(JSON.parse(`"${m[1]}"`));
// app nativa per Windows: T("...")
for (const f of fs.readdirSync(path.join(raiz, 'nativo', 'win')).filter((x) => x.endsWith('.cs'))) for (const m of fs.readFileSync(path.join(raiz, 'nativo', 'win', f), 'utf8').matchAll(/\bT\("((?:[^"\\]|\\.)*)"/g)) chaves.add(JSON.parse(`"${m[1]}"`));
// textos passados por variável: map de erros (main.js), rótulos e tipos de transferência
const mapa = fs.readFileSync(path.join(raiz, 'main.js'), 'utf8').match(/const map = \{([\s\S]*?)\};/)[1];
for (const m of mapa.matchAll(/:\s*'((?:[^'\\]|\\.)*)'/g)) chaves.add(m[1].replace(/\\'/g, "'"));
for (const k of ['Messaggi salvati', 'Canale', 'Gruppo', 'enviando', 'baixando', 'recebendo']) chaves.add(k);

const lista = [...chaves].filter(Boolean);
if (process.argv.includes('--json')) { console.log(JSON.stringify(lista, null, 1)); process.exit(0); }
let falta = 0;
for (const l of ['en']) {
  let d = {};
  try { d = require(path.join(raiz, 'src', 'idiomas', l)); } catch {}
  const sem = lista.filter((k) => !(k in d));
  const sobra = Object.keys(d).filter((k) => !chaves.has(k));
  console.log(`${l}: ${lista.length - sem.length}/${lista.length} traduzidos` + (sobra.length ? `, ${sobra.length} sem uso` : ''));
  for (const k of sem) console.log('  falta:', JSON.stringify(k));
  for (const k of sobra) console.log('  sem uso:', JSON.stringify(k));
  falta += sem.length;
}
process.exit(falta ? 1 : 0);
