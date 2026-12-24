'use strict';
// Página do T-Disk Server
const $ = (id) => document.getElementById(id);
const { t } = window.I18N;
const fmt = (b) => {
  if (!b) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(b) / Math.log(1024)), u.length - 1);
  return t.num(b / 1024 ** i, i ? 1 : 0) + ' ' + u[i];
};
const quando = (ms) => new Date(ms).toLocaleString(t.locale(), { dateStyle: 'medium', timeStyle: 'short' });
const el = (tag, classe, texto) => { const e = document.createElement(tag); if (classe) e.className = classe; if (texto !== undefined) e.textContent = texto; return e; };
const mostrar = (id, sim) => $(id).classList.toggle('oculto', !sim);

// ---------- idioma (mesmo esquema do app: o texto em português é a chave) ----------
const originais = new WeakMap();
let idiomaAtual = null;
const cartoes = new Map(); // nome do computador -> cartão
function aplicarIdioma(l) {
  if (l === idiomaAtual) return;
  idiomaAtual = window.I18N.setIdioma(l);
  $('computadores').replaceChildren(); cartoes.clear(); // redesenhados no idioma novo
  for (const e of document.querySelectorAll('[data-t]')) {
    if (!originais.has(e)) originais.set(e, e.innerHTML.replace(/\s+/g, ' ').trim());
    e.innerHTML = t(originais.get(e));
  }
  document.documentElement.lang = t.locale();
}

function toast(msg, erro) {
  $('toast').textContent = msg; $('toast').className = 'toast' + (erro ? ' erro' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => $('toast').classList.add('oculto'), erro ? 7000 : 3500);
}

async function pedir(acao, dados) {
  const r = await fetch(`/api/${acao}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(dados || {}) });
  const j = await r.json();
  if (r.status === 401) { mostrarAcesso(j); throw Object.assign(new Error('401'), { acesso: true }); }
  if (!j.ok) throw new Error(j.error);
  return j.data;
}
/** Manda um comando, com o botão travado enquanto espera. Devolve true se deu certo. */
async function mandar(botao, acao, dados, pronto) {
  botao.disabled = true;
  try { await pedir(acao, dados); if (pronto) toast(pronto); await atualizar(); return true; } catch (e) { if (!e.acesso) toast(e.message, true); return false; } finally { botao.disabled = false; }
}

// ---------- acesso ----------
let codigo = (/codice=([a-f0-9]+)/.exec(location.hash) || [])[1] || null;
function mostrarAcesso({ temSenha, idioma }) {
  if (idioma) aplicarIdioma(idioma);
  mostrar('acesso', true); mostrar('lateral', false); mostrar('principal', false);
  mostrar('semSenha', !temSenha && !codigo);
  for (const id of ['novaSenhaDica', 'campoSenha2']) mostrar(id, !!codigo);
  for (const id of ['campoSenha', 'btEntrar']) mostrar(id, temSenha || !!codigo);
  $('senha').autocomplete = codigo ? 'new-password' : 'current-password';
}
$('formAcesso').onsubmit = async (ev) => {
  ev.preventDefault();
  const senha = $('senha').value;
  mostrar('erroAcesso', false);
  try {
    if (codigo && senha !== $('senha2').value) throw new Error(t('Le password non coincidono.'));
    await pedir('entrar', codigo ? { codigo, nova: senha } : { senha });
    codigo = null; history.replaceState(null, '', '/');
    $('formAcesso').reset(); mostrar('acesso', false);
    await atualizar();
  } catch (e) { $('erroAcesso').textContent = e.message; mostrar('erroAcesso', true); }
};
$('btSair').onclick = async () => { await pedir('sair').catch(() => {}); location.reload(); };

// ---------- telas ----------
for (const b of document.querySelectorAll('.nav')) {
  b.onclick = () => {
    document.querySelectorAll('.nav').forEach((x) => x.classList.toggle('ativo', x === b));
    document.querySelectorAll('.tela').forEach((x) => x.classList.toggle('oculto', x.id !== `tela-${b.dataset.tela}`));
    if (b.dataset.tela === 'log') $('log').scrollTop = $('log').scrollHeight;
  };
}

let preenchido = false; // os formulários só são preenchidos uma vez, para não apagar o que a pessoa digita
function preencher(s) {
  if (preenchido) return;
  preenchido = true;
  $('idioma').replaceChildren(...s.idiomas.map(([v, nome]) => new Option(nome, v)));
  $('idioma').value = s.idioma;
  $('dispositivo').value = s.dispositivo;
}

// ---------- aggiornamenti ----------
let versaoAberta = null;
function desenharAggiornamento(a) {
  if (versaoAberta && versaoAberta !== a.versao) return location.reload(); // server aggiornato: ricarica anche la pagina
  versaoAberta = a.versao;
  $('aggTesto').textContent = a.inCorso ? t('Aggiornamento in corso: il server si riavvia da solo tra poco.') : t('Versione installata: {v}', { v: a.versao }) + ' · ' + (a.nova ? t('Disponibile la versione {v}', { v: a.nova.versao }) : a.ultima ? t('Hai la versione più recente (controllato il {q}).', { q: quando(a.ultima) }) : '');
  $('aggErrore').textContent = a.erro || ''; mostrar('aggErrore', !!a.erro && !a.inCorso);
  $('aggNote').textContent = a.nova ? a.nova.notas : ''; mostrar('aggNovita', !!a.nova);
  mostrar('btAggInstalla', !!a.nova && a.nova.pronta && !a.inCorso); $('btAggCerca').disabled = a.verificando || a.inCorso;
  if (document.activeElement !== $('aggAuto')) $('aggAuto').checked = a.auto;
}
$('btAggCerca').onclick = (ev) => mandar(ev.target, 'aggiorna-cerca');
$('btAggInstalla').onclick = (ev) => { if (confirm(t('Il server si riavvia e resta fermo per circa un minuto. Aggiornare adesso?'))) mandar(ev.target, 'aggiorna-installa'); };
$('aggAuto').onchange = (ev) => mandar(ev.target, 'aggiorna-auto', { attivo: ev.target.checked });

const NOMES_STATUS = () => ({ conectado: t('collegato'), reconectando: t('riconnessione...'), 'aguardando-qr': t('in attesa del QR code'), 'aguardando-senha': t('in attesa della password') });
let qrPedido = 0;
function desenhar(s) {
  aplicarIdioma(s.idioma);
  mostrar('acesso', false); mostrar('lateral', true); mostrar('principal', true);
  preencher(s);
  $('versao').textContent = s.versao;
  const ligado = s.status === 'conectado';
  $('usuario').textContent = ligado && s.utente ? s.utente.nome : '';

  mostrar('cartaoLogin', !ligado && s.status !== 'reconectando');
  mostrar('blocoQr', s.status !== 'aguardando-senha'); mostrar('form2fa', s.status === 'aguardando-senha');
  if (s.status === 'desconectado' && Date.now() - qrPedido > 10000) { qrPedido = Date.now(); pedir('qr').catch(() => {}); }
  if (s.qr) { if ($('qr').src !== s.qr) $('qr').src = s.qr; } else $('qr').removeAttribute('src');
  mostrar('qrCarregando', !s.qr);

  $('nTelegram').textContent = NOMES_STATUS()[s.status] || t('non collegato');
  $('nArquivos').textContent = Number(s.arquivos).toLocaleString(t.locale());
  $('nBytes').textContent = fmt(s.byte);
  $('nCifra').textContent = s.cifra.ligado ? t('attiva') : t('disattivata');

  desenharTrasferimenti(s.trasferimenti);
  desenharCestino(s.cestino);
  desenharAggiornamento(s.aggiornamento);
  desenharBackups(s.backups);
  desenharComputadores(s.computadores);
  desenharSfoglia(s.sfogliabili);
  const c = s.cifra;
  $('cifraTexto').textContent = c.ligado ? t('Attiva: i prossimi invii saranno cifrati.') : c.existe ? t('Disattivata. Questo account ha già una password di cifratura: usa la stessa.') : t('Disattivata: i file vanno nel tuo canale privato senza cifratura aggiuntiva.');
  mostrar('cifraNova', !c.ligado && !c.desbloqueada); mostrar('cifraRepete', !c.existe);
  mostrar('btCifraLiga', !c.ligado); mostrar('btCifraDesliga', c.ligado);

  const log = $('log'), noFim = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  const txt = s.log.join('\n');
  if (log.textContent !== txt) { log.textContent = txt; if (noFim) log.scrollTop = log.scrollHeight; }
}
const duracao = (seg) => { const m = Math.round(seg / 60); return m < 60 ? t('{m} min rimanenti', { m }) : t('{h} h {m} min rimanenti', { h: Math.floor(m / 60), m: m % 60 }); };

/** Um cartão por computador; o formulário só é preenchido ao criar, para não apagar o que a pessoa digita. */
function desenharComputadores(lista) {
  for (const [nome, x] of cartoes) if (!lista.some((c) => c.nome === nome)) { x.remove(); cartoes.delete(nome); }
  for (const c of lista) {
    if (!cartoes.has(c.nome)) { const x = criarCartao(c); cartoes.set(c.nome, x); $('computadores').append(x); }
    const x = cartoes.get(c.nome), q = (s) => x.querySelector(s), ver = (s, sim) => q(s).classList.toggle('oculto', !sim);
    const linhas = [], u = c.ultimo, p = c.progresso;
    if (!c.conectado) linhas.push(t('Questo computer non è collegato in questo momento.'));
    else if (c.comando === 'avvia') linhas.push(t('Avvio in corso...'));
    else if (c.comando === 'ferma') linhas.push(t('Arresto in corso...'));
    else if (c.emCurso) linhas.push(p && p.totali ? t('Backup in corso: {a} di {b}.', { a: fmt(p.fatti), b: fmt(p.totali) }) : t('Backup in corso...'));
    linhas.push(c.ultimoBom ? t('Ultimo backup: {d}', { d: quando(c.ultimoBom) }) : t('Ancora nessun backup completo.'));
    if (u && u.ok && u.arquivos) linhas.push(t('{a} file, {b} in totale; {c} nuovi l\'ultima volta.', { a: u.arquivos.toLocaleString(t.locale()), b: fmt(u.total), c: fmt(u.novos) }));
    if (u && u.interrotto && !c.emCurso) linhas.push(t('L\'ultimo è stato interrotto: il prossimo riparte da ciò che è già stato inviato.'));
    linhas.push(c.proximo ? t('Prossimo: {d}', { d: quando(c.proximo) }) : t('Il backup automatico è disattivato.'));
    q('.c-texto').textContent = linhas.join('\n');
    const corre = c.conectado && c.emCurso;
    ver('.c-barra', corre && p && p.totali); if (p) q('.c-barra i').style.width = `${p.percento * 100}%`;
    const falhou = u && !u.ok && !u.interrotto && !c.emCurso;
    ver('.c-erro', falhou); if (falhou) q('.c-erro').textContent = `${t('L\'ultimo backup non è riuscito ({d})', { d: quando(u.fim) })}\n${u.mensagem}`;
    ver('.c-avvia', !corre); ver('.c-ferma', corre);
    q('.c-avvia').disabled = !c.conectado || !!c.comando; q('.c-ferma').disabled = !!c.comando;
    q('.c-pastas').textContent = c.cartelle.join('\n'); ver('details', c.cartelle.length);
  }
}
function criarCartao(c) {
  const x = $('modeloComputador').content.firstElementChild.cloneNode(true), q = (s) => x.querySelector(s), f = q('.c-form');
  for (const e of x.querySelectorAll('[data-t]')) { originais.set(e, e.innerHTML.replace(/\s+/g, ' ').trim()); e.innerHTML = t(originais.get(e)); }
  q('.c-nome').textContent = c.nome[0].toUpperCase() + c.nome.slice(1);
  // 7/1/2024 foi domingo
  q('.c-dias').append(...[1, 2, 3, 4, 5, 6, 0].map((d) => { const l = el('label'), i = el('input'); i.type = 'checkbox'; i.value = d; i.checked = c.giorni.includes(d); l.append(i, new Date(2024, 0, 7 + d).toLocaleDateString(t.locale(), { weekday: 'long' })); return l; }));
  f.elements.ora.append(...Array.from({ length: 24 }, (_, h) => new Option(`${String(h).padStart(2, '0')}:00`, h)));
  f.elements.attivo.checked = c.attivo; f.elements.ora.value = c.ora;
  ['g', 's', 'm'].forEach((k, i) => { f.elements[k].value = c.tieni[i]; });
  q('.c-todos').onclick = () => x.querySelectorAll('.c-dias input').forEach((i) => { i.checked = true; });
  q('.c-avvia').onclick = (ev) => mandar(ev.target, 'backup-avvia', { nome: c.nome });
  q('.c-ferma').onclick = (ev) => { if (confirm(t('Fermare il backup? Ciò che è già stato inviato non si perde.'))) mandar(ev.target, 'backup-ferma', { nome: c.nome }); };
  f.onsubmit = (ev) => { ev.preventDefault(); mandar(ev.submitter, 'backup-opzioni', { nome: c.nome, attivo: f.elements.attivo.checked, giorni: [...x.querySelectorAll('.c-dias input:checked')].map((i) => Number(i.value)), ora: Number(f.elements.ora.value), tieni: ['g', 's', 'm'].map((k) => Number(f.elements[k].value)) }, t('Programmazione salvata.')); };
  return x;
}

// ---------- trasferimenti di tutti i computer ----------
const codeAperte = new Set(); // elenchi "in coda" aperti: restano aperti quando la pagina si aggiorna
function desenharTrasferimenti(tr) {
  $('trasferimenti').replaceChildren(...[tr.qui, ...tr.altri].map((c, i) => {
    const d = el('div', 'cartao'); d.append(el('h2', '', i ? c.nome : t('Questo server: {n}', { n: c.nome })));
    if (!c.corso.length && !c.codaN) d.append(el('p', 'vazio', t('Nessun trasferimento in corso.')));
    for (const a of c.corso) {
      const x = el('div', 'item'), giu = a.tipo === 'baixando', seg = (Date.now() - a.da) / 1000, vel = seg > 3 ? a.fatto / seg : 0, falta = vel && a.totale ? (a.totale - a.fatto) / vel : 0;
      x.append(el('span', 'tipo' + (giu ? ' giu' : ''), giu ? '↓ Download' : '↑ Upload'), el('span', 'nome', a.nome), el('span', '', `${fmt(a.fatto)}${a.totale ? ' / ' + fmt(a.totale) : ''}${vel ? ` · ${fmt(vel)}/s` : ''}${falta > 60 ? ` · ${duracao(falta)}` : ''}`));
      const b = el('div', 'barra'), r = el('i'); if (a.totale) r.style.width = `${Math.min(100, a.fatto / a.totale * 100)}%`; else r.className = 'anda'; b.append(r); x.append(b); d.append(x);
    }
    if (c.codaN) {
      const x = el('details'); x.open = codeAperte.has(c.nome); x.ontoggle = () => (x.open ? codeAperte.add(c.nome) : codeAperte.delete(c.nome));
      x.append(el('summary', '', t('In coda: {n} file, {s}', { n: c.codaN.toLocaleString(t.locale()), s: fmt(c.codaByte) })), ...c.coda.map((f) => { const l = el('div', 'bk'); l.append(el('span', '', f.nome), el('span', '', fmt(f.s))); return l; }));
      if (c.codaN > c.coda.length) x.append(el('p', 'dica', t('e altri {n}', { n: (c.codaN - c.coda.length).toLocaleString(t.locale()) })));
      d.append(x);
    }
    return d;
  }));
}

// ---------- cestino ----------
let cesDir = '/', cesChiave = '';
function desenharCestino(c) {
  $('cesN').textContent = c.file ? c.file.toLocaleString(t.locale()) : ''; $('btCesSvuota').disabled = !(c.file + c.cartelle);
  const k = `${c.file}-${c.cartelle}-${idiomaAtual}`; if (k !== cesChiave) { cesChiave = k; cesLeggi(cesDir); }
}
async function cesLeggi(dir) {
  let l; try { l = await pedir('cestino-elenco', { cartella: dir }); } catch (e) { if (!e.acesso) toast(e.message, true); return; }
  cesDir = dir; let c = '';
  const voci = [[t('Cestino'), '/'], ...dir.split('/').filter(Boolean).map((x) => [x, c += '/' + x])];
  $('cesCaminho').replaceChildren(...voci.flatMap(([n, p], i) => { const b = el('button', 'link', n); b.onclick = () => cesLeggi(p); return i ? [el('span', '', '›'), b] : [b]; }));
  $('cesItens').replaceChildren(...(l.length ? l.map((x) => {
    const r = el('div', 'conv'), i = el('input'); i.type = 'checkbox'; i.dataset.v = JSON.stringify(x.dir ? { p: x.p } : { id: x.id }); i.setAttribute('aria-label', x.nome); i.onchange = cesBottoni;
    const n = x.dir ? el('button', 'link t', x.nome) : el('span', 't', x.nome); if (x.dir) n.onclick = () => cesLeggi(x.p); n.title = x.p;
    const g = Math.max(0, Math.ceil((x.scade - Date.now()) / 864e5));
    r.append(i, n, el('span', 'tag', `${x.dir ? t('{n} file · {s}', { n: x.n, s: fmt(x.tam) }) : fmt(x.tam)} · ${quando(x.eliminato)} · ${x.inEliminazione ? t('in eliminazione') : g === 1 ? t('1 giorno') : t('{n} giorni', { n: g })}`)); return r;
  }) : [el('p', 'vazio', dir === '/' ? t('Il cestino è vuoto') : t('Cartella vuota.'))])); cesBottoni();
}
const cesScelte = () => [...document.querySelectorAll('#cesItens input:checked')].map((i) => JSON.parse(i.dataset.v));
function cesBottoni() { const n = cesScelte().length; $('btCesRipristina').disabled = $('btCesElimina').disabled = !n; }
const cesFai = async (b, a, d, ok) => {
  b.disabled = true;
  try { const r = await pedir(a, d); toast(r && r.attesa ? t('Telegram chiede di aspettare circa {m} minuti per eliminare i canali: T-Disk riproverà da solo.', { m: r.attesa }) : ok || t('Eliminato per sempre.')); await atualizar(); await cesLeggi(cesDir); } catch (e) { if (!e.acesso) toast(e.message, true); }
  b.disabled = false; cesBottoni();
};
$('btCesRipristina').onclick = (ev) => cesFai(ev.target, 'cestino-ripristina', { scelte: cesScelte() }, t('Ripristinato nell\'unità.'));
$('btCesElimina').onclick = (ev) => { if (confirm(t('Eliminare per sempre gli elementi selezionati, anche da Telegram?'))) cesFai(ev.target, 'cestino-elimina', { scelte: cesScelte() }); };
$('btCesSvuota').onclick = (ev) => { if (confirm(t('Svuotare il cestino? {n} file e le cartelle eliminate vengono cancellati per sempre, anche da Telegram.', { n: $('cesN').textContent || 0 }))) cesFai(ev.target, 'cestino-svuota'); };

let assinatura = '';
function desenharBackups(backups) {
  const nova = idiomaAtual + JSON.stringify(backups);
  if (nova === assinatura) return;
  assinatura = nova;
  const grupos = new Map();
  for (const b of backups) { const k = `${b.tipo} ${b.id}`; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(b); }
  $('backups').replaceChildren(...(grupos.size ? [...grupos].map(([k, bs]) => {
    const d = el('div', 'maquina'), h = el('h3', '', k);
    d.append(h);
    for (const b of bs) {
      const l = el('div', 'bk'), a = el('a', '', t('Scarica'));
      a.href = `/scarica?p=${encodeURIComponent(b.caminho)}`; a.setAttribute('aria-label', `${t('Scarica')} ${b.nome}`);
      const [x, y] = b.data.split('-'); // AAAA_MM_DD-hh_mm_ss
      l.append(el('span', '', new Date(`${x.replace(/_/g, '-')}T${y.replace(/_/g, ':')}`).toLocaleString(t.locale(), { dateStyle: 'medium', timeStyle: 'short' })), el('span', '', fmt(b.byte)), el('span', '', b.cifrato ? t('cifrato') : t('in chiaro')), a);
      d.append(l);
    }
    return d;
  }) : [el('p', 'vazio', t('Ancora nessun backup su Telegram.'))]));
}

// ---------- navegar nos backups ----------
const VEDI = { img: /\.(jpe?g|png|gif|webp|avif|bmp|hei[cf])$/i, video: /\.(mp4|mov|m4v|webm)$/i, audio: /\.(mp3|m4a|wav)$/i, iframe: /\.pdf$/i, pre: /\.(txt|md|csv|log|json|xml|ya?ml|ini|conf|cfg|env|sh|bat|ps1|py|js|ts|css|html?|svg|sql|srt|plist|toml|rtf)$/i };
let sfVersoes = null, sfVez = 0, sfArqs = [], sfPos = 0;
const sfUrl = (x, ver) => `/estrai?nome=${encodeURIComponent($('sfNome').value)}&id=${$('sfVersao').value}&p=${encodeURIComponent(x.caminho)}${x.dir ? '&dir=1' : ''}${ver ? '&vedi=1' : ''}`;
function desenharSfoglia(nomes) {
  mostrar('cartaoSfoglia', nomes.length);
  if ([...$('sfNome').options].map((o) => o.value).join() !== nomes.join()) { const v = $('sfNome').value; $('sfNome').replaceChildren(...nomes.map((x) => new Option(x, x))); if (nomes.includes(v)) $('sfNome').value = v; trocarBackup(); }
}
/** Se este backup já foi aberto nesta sessão, não pede a senha de novo. */
async function trocarBackup() {
  mostrar('sfAberto', false); mostrar('sfCampoSenha', true); mostrar('btSfApri', true); sfVersoes = null;
  if (!$('sfNome').value) return;
  try { const v = await pedir('sfoglia-versioni', { nome: $('sfNome').value }); if (v) sfPronto(v); } catch {}
}
function sfPronto(v) {
  sfVersoes = v; $('sfSenha').value = '';
  if (!v.length) return toast(t('Questo backup è ancora vuoto.'), true);
  mostrar('sfCampoSenha', false); mostrar('btSfApri', false); mostrar('sfAberto', true);
  $('sfVersao').replaceChildren(...v.map((x) => new Option(quando(x.data) + (x.arquivos ? ` · ${x.arquivos.toLocaleString(t.locale())}` : ''), x.id)));
  sfAbrir(null);
}
const noRestic = (p) => p.replace(/^([A-Za-z]):/, '/$1').replace(/\\/g, '/').replace(/(.)\/$/, '$1');
async function sfCarregar(fn) {
  const vez = ++sfVez, c = $('sfItens');
  c.replaceChildren(el('p', 'vazio', t('Apertura... la prima volta può richiedere un po\' di tempo.')));
  try { const r = await fn(); return vez === sfVez ? r : null; } catch (e) { if (vez === sfVez) c.replaceChildren(el('p', 'vazio', e.message)); return null; }
}
async function sfAbrir(pasta) {
  const v = sfVersoes.find((x) => x.id === $('sfVersao').value), raizes = v.pastas.map(noRestic), raiz = pasta && raizes.find((r) => pasta === r || pasta.startsWith(r + '/'));
  const partes = [[t('Cartelle salvate'), null]];
  if (raiz) { partes.push([raiz.split('/').pop(), raiz]); let c = raiz; for (const x of pasta.slice(raiz.length).split('/').filter(Boolean)) { c += '/' + x; partes.push([x, c]); } }
  $('sfCaminho').replaceChildren(...partes.flatMap(([nome, c], i) => { const b = el('button', 'link', nome); b.onclick = () => sfAbrir(c); return i ? [el('span', '', '›'), b] : [b]; }));
  if (!pasta) { sfVez++; return sfMostrar(raizes.map((r) => ({ nome: r, caminho: r, dir: true })), true); }
  const itens = await sfCarregar(() => pedir('sfoglia-elenco', { nome: $('sfNome').value, id: v.id, pasta }));
  if (itens) sfMostrar(itens);
}
/** Mostra por partes: uma pasta de fotos pode ter milhares de arquivos. */
function sfMostrar(itens, raizes, ondeEsta) {
  const c = $('sfItens'); c.replaceChildren(); c.scrollTop = 0;
  if (!itens.length) return c.append(el('p', 'vazio', ondeEsta ? t('Nessun risultato.') : t('Cartella vuota.')));
  const arqs = sfArqs = itens.filter((x) => !x.dir);
  let i = 0;
  const mais = () => {
    for (const x of itens.slice(i, i += 200)) {
      const l = el('div', 'conv'), n = el('button', 'link t', x.nome);
      if (ondeEsta) n.title = x.caminho;
      n.onclick = () => (x.dir ? sfAbrir(x.caminho) : sfVer(arqs.indexOf(x)));
      const b = el('a', '', x.dir ? '.zip' : t('Scarica')); b.href = sfUrl(x); b.setAttribute('aria-label', `${t('Scarica')} ${x.nome}`);
      l.append(n, el('span', 'tag', x.dir ? '' : `${fmt(x.tam)} · ${quando(x.data)}`), b); c.append(l);
    }
    if (i < itens.length) { const b = el('button', 'link', t('Mostra altri ({n})', { n: (itens.length - i).toLocaleString(t.locale()) })); b.onclick = () => { b.remove(); mais(); }; c.append(b); }
  };
  mais();
}
/** Prévia em tela cheia do arquivo i da lista; setas passam ao anterior e ao seguinte. */
async function sfVer(i) {
  const x = sfArqs[i]; if (!x) return;
  sfPos = i;
  const url = sfUrl(x, true), tipo = Object.keys(VEDI).find((k) => VEDI[k].test(x.nome)), c = $('sfPrevia');
  $('sfVerNome').textContent = x.nome; $('sfVerInfo').textContent = `${fmt(x.tam)} · ${quando(x.data)} · ${x.caminho.slice(0, x.caminho.lastIndexOf('/'))}`; $('sfVerBaixa').href = sfUrl(x);
  $('btSfAntes').disabled = !i; $('btSfDepois').disabled = i >= sfArqs.length - 1;
  if (!$('sfVer').open) $('sfVer').showModal();
  const nao = (msg) => { if (sfPos === i && $('sfVer').open) c.replaceChildren(el('p', 'vazio', msg || t('Questo file non si può mostrare qui: usa Scarica.'))); };
  if (!tipo) return nao(t('Questo tipo di file non ha un\'anteprima: usa Scarica.'));
  if (x.tam > 1e9) return nao(t('File troppo grande per l\'anteprima: usa Scarica.'));
  const espera = el('p', 'aspetta', t('Recupero da Telegram...'));
  c.replaceChildren(espera);
  if (tipo === 'pre' || tipo === 'iframe') { // busca antes, para mostrar a mensagem se falhar
    let r; try { r = await fetch(url, tipo === 'pre' ? {} : { headers: { Range: 'bytes=0-0' } }); } catch { return nao(); }
    const txt = r.ok && tipo === 'iframe' ? '' : await r.text();
    if (sfPos !== i || !$('sfVer').open) return;
    if (!r.ok) return nao(txt);
    const e = el(tipo, tipo === 'pre' ? 'log' : ''); if (tipo === 'pre') e.textContent = txt; else { e.src = url; e.title = x.nome; }
    return c.replaceChildren(e);
  }
  const e = el(tipo); if (tipo === 'img') e.alt = x.nome; else { e.controls = true; e.playsInline = true; }
  e.onerror = () => nao(); e[tipo === 'img' ? 'onload' : 'onloadedmetadata'] = () => espera.remove();
  e.src = url; c.append(e);
}
$('sfVer').onclose = () => $('sfPrevia').replaceChildren();
$('sfVer').onkeydown = (ev) => {
  if (ev.target.closest('video, audio')) return;
  if (ev.key === 'ArrowLeft') sfVer(sfPos - 1); else if (ev.key === 'ArrowRight') sfVer(sfPos + 1); else if (ev.key === ' ' && ev.target.tagName !== 'BUTTON') { ev.preventDefault(); $('sfVer').close(); }
};
$('btSfAntes').onclick = () => sfVer(sfPos - 1);
$('btSfDepois').onclick = () => sfVer(sfPos + 1);
$('btSfFecha').onclick = () => $('sfVer').close();
$('sfNome').onchange = trocarBackup;
$('sfVersao').onchange = () => sfAbrir(null);
$('formSfoglia').onsubmit = async (ev) => {
  ev.preventDefault(); $('btSfApri').disabled = true;
  try { sfPronto(await pedir('sfoglia-apri', { nome: $('sfNome').value, senha: $('sfSenha').value })); } catch (e) { if (!e.acesso) toast(e.message, true); } finally { $('btSfApri').disabled = false; }
};
$('formCerca').onsubmit = async (ev) => {
  ev.preventDefault();
  const r = await sfCarregar(() => pedir('sfoglia-cerca', { nome: $('sfNome').value, id: $('sfVersao').value, testo: $('sfTesto').value }));
  if (!r) return;
  const b = el('button', 'link', t('Cartelle salvate')); b.onclick = () => sfAbrir(null);
  $('sfCaminho').replaceChildren(b, el('span', '', '› ' + (r.total > r.itens.length ? t('{a} risultati, mostrati {b}', { a: r.total.toLocaleString(t.locale()), b: r.itens.length }) : t('{a} risultati', { a: r.total }))));
  sfMostrar(r.itens, false, true);
};

// ---------- comandos ----------
$('form2fa').onsubmit = async (ev) => { ev.preventDefault(); if (await mandar(ev.submitter, 'senha-telegram', { senha: $('senha2fa').value })) $('form2fa').reset(); };
$('formNome').onsubmit = async (ev) => { ev.preventDefault(); if (await mandar(ev.submitter, 'dispositivo', { nome: $('dispositivo').value }, t('Nome del dispositivo salvato.'))) { preenchido = false; atualizar(); } };
$('idioma').onchange = (ev) => mandar(ev.target, 'idioma', { idioma: ev.target.value });
$('formCifra').onsubmit = async (ev) => {
  ev.preventDefault();
  if (!$('cifraRepete').classList.contains('oculto') && !$('cifraNova').classList.contains('oculto') && $('cifraSenha').value !== $('cifraSenha2').value) return toast(t('Le password non coincidono.'), true);
  if (await mandar($('btCifraLiga'), 'cifra-liga', { senha: $('cifraSenha').value }, t('Crittografia attivata.'))) $('formCifra').reset();
};
$('btCifraDesliga').onclick = (ev) => mandar(ev.target, 'cifra-desliga', null, t('Cifratura disattivata.'));
$('formSenha').onsubmit = async (ev) => { ev.preventDefault(); if (await mandar(ev.submitter, 'senha-pagina', { atual: $('senhaAtual').value, nova: $('senhaNova').value }, t('Password cambiata.'))) $('formSenha').reset(); };
$('btDesconectar').onclick = (ev) => { if (confirm(t('Scollegare questo server da Telegram?'))) mandar(ev.target, 'disconnetti'); };

async function atualizar() {
  try { desenhar(await pedir('stato')); mostrar('semServico', false); } catch (e) { if (!e.acesso) mostrar('semServico', true); }
}
aplicarIdioma(window.I18N.doSistema(navigator.language));
(async function ciclo() { if ($('acesso').classList.contains('oculto') && !document.hidden) await atualizar(); setTimeout(ciclo, 2000); })();
