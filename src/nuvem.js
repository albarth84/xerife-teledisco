'use strict';
// Situação dos arquivos para o símbolo no Finder/Explorador: na nuvem (padrão), também neste computador (o cache
// do rclone tem o arquivo inteiro) ou sendo enviado. Vai para nuvem.json, lido pela extensão do Finder; no Windows
// também para simboli.txt, mais simples de ler dentro do Explorador (nativo/win/simboli).
const fs = require('fs');
const path = require('path');

const MAX = 20000;

/** O rclone guarda em vfsMeta, para cada arquivo do cache, o tamanho e os trechos que já tem. */
async function lerCache(dirCache) {
  const locais = [], enviando = [], coda = [];
  const raiz = path.join(dirCache, 'vfsMeta');
  const montagens = await fs.promises.readdir(raiz).catch(() => []);
  // cada montagem ganha uma pasta (o token muda): vale a mais nova
  let atual = null, quando = 0;
  for (const m of montagens) { const st = await fs.promises.stat(path.join(raiz, m)).catch(() => null); if (st && st.isDirectory() && st.mtimeMs > quando) { quando = st.mtimeMs; atual = m; } }
  if (!atual) return { locais, enviando, coda };
  const base = path.join(raiz, atual);
  for (const e of await fs.promises.readdir(base, { withFileTypes: true, recursive: true }).catch(() => [])) {
    if (!e.isFile() || locais.length + enviando.length >= MAX) continue;
    const arq = path.join(e.parentPath || e.path, e.name);
    let j; try { j = JSON.parse(await fs.promises.readFile(arq, 'utf8')); } catch { continue; }
    const rel = path.relative(base, arq).split(path.sep).join('/').normalize('NFC');
    if (j.Dirty) { enviando.push(rel); coda.push({ p: rel, s: j.Size || 0 }); }
    else if (j.Size > 0 && (j.Rs || []).length === 1 && j.Rs[0].Pos === 0 && j.Rs[0].Size >= j.Size) locais.push(rel);
  }
  return { locais, enviando, coda };
}

/** Primeira linha: raiz da unidade. Depois "L caminho" (também aqui) ou "E caminho" (sendo enviado). */
function perEsplora({ ponto, locais, enviando }) {
  if (!ponto) return '';
  const r = (k) => (p) => `${k} ${p.replace(/\//g, '\\')}\n`;
  return `${ponto}:\\\n${locais.map(r('L')).join('')}${enviando.map(r('E')).join('')}`;
}
/** Caminhos cujo símbolo mudou de um estado para o outro. */
function mudados(a, b) {
  const m = (e) => new Map([...e.locais.map((p) => [p, 'L']), ...e.enviando.map((p) => [p, 'E'])]), x = m(a), y = m(b);
  return [...new Set([...x.keys(), ...y.keys()])].filter((p) => x.get(p) !== y.get(p));
}

class Nuvem {
  constructor({ engine, arq, esplora, aoMudar }) { this.engine = engine; this.arq = arq; this.esplora = esplora; this.aoMudar = aoMudar; this.antes = { ponto: null, locais: [], enviando: [] }; this.txt = ''; this.coda = []; }
  iniciar() { this._t = setInterval(() => this.atualizar().catch(() => {}), 4000); this._t.unref(); this.atualizar().catch(() => {}); }
  async atualizar() {
    const m = this.engine.mounter;
    const estado = { ponto: m.letter || null, locais: [], enviando: [] };
    this.coda = [];
    if (m.letter) {
      // no envio direto o cache não é usado: o que ficou lá é antigo
      if (!m.diretto) { const { coda, ...x } = await lerCache(m.cacheDir); Object.assign(estado, x); this.coda = coda; }
      const vai = this.engine._atividadeVisivel().filter((a) => a.type === 'enviando' && a.p).map((a) => a.p.replace(/^\//, '').normalize('NFC'));
      estado.enviando = [...new Set([...estado.enviando, ...vai])];
    }
    const txt = JSON.stringify(estado);
    if (txt === this.txt) return;
    await fs.promises.writeFile(this.arq + '.tmp', txt); await fs.promises.rename(this.arq + '.tmp', this.arq);
    if (this.esplora) { await fs.promises.writeFile(this.esplora + '.tmp', perEsplora(estado)); await fs.promises.rename(this.esplora + '.tmp', this.esplora); }
    this.txt = txt;
    const lista = estado.ponto === this.antes.ponto ? mudados(this.antes, estado) : [];
    this.antes = estado;
    if (this.aoMudar && estado.ponto) this.aoMudar({ raiz: `${estado.ponto}:\\`, caminhos: lista.slice(0, 500).map((p) => p.replace(/\//g, '\\')) });
  }
  parar() { clearInterval(this._t); try { fs.writeFileSync(this.arq, JSON.stringify({ ponto: null, locais: [], enviando: [] })); if (this.esplora) fs.writeFileSync(this.esplora, ''); } catch {} }
}

module.exports = { Nuvem, lerCache, perEsplora, mudados };
