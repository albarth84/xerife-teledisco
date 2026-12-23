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
    if (codigo && senha !== $('senha2').value) throw new Error(t('As senhas não são iguais.'));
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

const NOMES_STATUS = () => ({ conectado: t('conectado'), reconectando: t('reconectando...'), 'aguardando-qr': t('aguardando o QR Code'), 'aguardando-senha': t('aguardando a senha') });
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

  $('nTelegram').textContent = NOMES_STATUS()[s.status] || t('desconectado');
  $('nArquivos').textContent = Number(s.arquivos).toLocaleString(t.locale());
  $('nBytes').textContent = fmt(s.byte);
  $('nCifra').textContent = s.cifra.ligado ? t('ligada') : t('desligada');

  $('atividade').replaceChildren(...(s.atividade.length ? s.atividade.map((a) => {
    const d = el('div', 'item');
    const seg = (Date.now() - a.started) / 1000, vel = seg > 3 ? a.done / seg : 0;
    const falta = vel && a.total ? (a.total - a.done) / vel : 0;
    d.append(el('span', 'tipo', t(a.type)), el('span', 'nome', a.name), el('span', '', `${fmt(a.done)}${a.total ? ' / ' + fmt(a.total) : ''}${vel ? ` · ${fmt(vel)}/s` : ''}${falta > 60 ? ` · ${duracao(falta)}` : ''}`));
    const b = el('div', 'barra'), i = el('i'); i.style.width = `${a.total ? Math.min(100, a.done / a.total * 100) : 0}%`; b.append(i); d.append(b);
    return d;
  }) : [el('p', 'vazio', t('Nenhuma transferência agora.'))]));

  desenharBackups(s.backups);
  desenharComputadores(s.computadores);
  desenharSfoglia(s.sfogliabili);
  const c = s.cifra;
  $('cifraTexto').textContent = c.ligado ? t('Ligada: os próximos envios vão cifrados.') : c.existe ? t('Desligada. Esta conta já tem uma senha de criptografia: use a mesma.') : t('Desligada: os arquivos vão para o seu canal privado sem criptografia extra.');
  mostrar('cifraNova', !c.ligado && !c.desbloqueada); mostrar('cifraRepete', !c.existe);
  mostrar('btCifraLiga', !c.ligado); mostrar('btCifraDesliga', c.ligado);

  const log = $('log'), noFim = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  const txt = s.log.join('\n');
  if (log.textContent !== txt) { log.textContent = txt; if (noFim) log.scrollTop = log.scrollHeight; }
}
const duracao = (seg) => { const m = Math.round(seg / 60); return m < 60 ? t('faltam {m} min', { m }) : t('faltam {h} h {m} min', { h: Math.floor(m / 60), m: m % 60 }); };

/** Um cartão por computador; o formulário só é preenchido ao criar, para não apagar o que a pessoa digita. */
function desenharComputadores(lista) {
  for (const [nome, x] of cartoes) if (!lista.some((c) => c.nome === nome)) { x.remove(); cartoes.delete(nome); }
  for (const c of lista) {
    if (!cartoes.has(c.nome)) { const x = criarCartao(c); cartoes.set(c.nome, x); $('computadores').append(x); }
    const x = cartoes.get(c.nome), q = (s) => x.querySelector(s), ver = (s, sim) => q(s).classList.toggle('oculto', !sim);
    const linhas = [], u = c.ultimo, p = c.progresso;
    if (!c.conectado) linhas.push(t('Este computador não está conectado agora.'));
    else if (c.comando === 'avvia') linhas.push(t('Iniciando...'));
    else if (c.comando === 'ferma') linhas.push(t('Parando...'));
    else if (c.emCurso) linhas.push(p && p.totali ? t('Backup em andamento: {a} de {b}.', { a: fmt(p.fatti), b: fmt(p.totali) }) : t('Backup em andamento...'));
    linhas.push(c.ultimoBom ? t('Último backup: {d}', { d: quando(c.ultimoBom) }) : t('Nenhum backup completo ainda.'));
    if (u && u.ok && u.arquivos) linhas.push(t('{a} arquivos, {b} no total; {c} novos na última vez.', { a: u.arquivos.toLocaleString(t.locale()), b: fmt(u.total), c: fmt(u.novos) }));
    if (u && u.interrotto && !c.emCurso) linhas.push(t('O último foi interrompido: o próximo continua do que já foi enviado.'));
    linhas.push(c.proximo ? t('Próximo: {d}', { d: quando(c.proximo) }) : t('O backup automático está desligado.'));
    q('.c-texto').textContent = linhas.join('\n');
    const corre = c.conectado && c.emCurso;
    ver('.c-barra', corre && p && p.totali); if (p) q('.c-barra i').style.width = `${p.percento * 100}%`;
    const falhou = u && !u.ok && !u.interrotto && !c.emCurso;
    ver('.c-erro', falhou); if (falhou) q('.c-erro').textContent = `${t('O último backup falhou ({d})', { d: quando(u.fim) })}\n${u.mensagem}`;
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
  q('.c-ferma').onclick = (ev) => { if (confirm(t('Parar o backup? O que já foi enviado não se perde.'))) mandar(ev.target, 'backup-ferma', { nome: c.nome }); };
  f.onsubmit = (ev) => { ev.preventDefault(); mandar(ev.submitter, 'backup-opzioni', { nome: c.nome, attivo: f.elements.attivo.checked, giorni: [...x.querySelectorAll('.c-dias input:checked')].map((i) => Number(i.value)), ora: Number(f.elements.ora.value), tieni: ['g', 's', 'm'].map((k) => Number(f.elements[k].value)) }, t('Programação salva.')); };
  return x;
}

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
      const l = el('div', 'bk'), a = el('a', '', t('Baixar'));
      a.href = `/scarica?p=${encodeURIComponent(b.caminho)}`; a.setAttribute('aria-label', `${t('Baixar')} ${b.nome}`);
      const [x, y] = b.data.split('-'); // AAAA_MM_DD-hh_mm_ss
      l.append(el('span', '', new Date(`${x.replace(/_/g, '-')}T${y.replace(/_/g, ':')}`).toLocaleString(t.locale(), { dateStyle: 'medium', timeStyle: 'short' })), el('span', '', fmt(b.byte)), el('span', '', b.cifrato ? t('cifrado') : t('sem cifra')), a);
      d.append(l);
    }
    return d;
  }) : [el('p', 'vazio', t('Nenhum backup no Telegram ainda.'))]));
}

// ---------- navegar nos backups ----------
const PREVIA = /\.(jpe?g|png|gif|webp|avif|bmp|mp4|mov|m4v|webm|mp3|m4a)$/i;
let sfVersoes = null, sfVez = 0;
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
  if (!v.length) return toast(t('Este backup ainda está vazio.'), true);
  mostrar('sfCampoSenha', false); mostrar('btSfApri', false); mostrar('sfAberto', true);
  $('sfVersao').replaceChildren(...v.map((x) => new Option(quando(x.data) + (x.arquivos ? ` · ${x.arquivos.toLocaleString(t.locale())}` : ''), x.id)));
  sfAbrir(null);
}
const noRestic = (p) => p.replace(/^([A-Za-z]):/, '/$1').replace(/\\/g, '/').replace(/(.)\/$/, '$1');
async function sfCarregar(fn) {
  const vez = ++sfVez, c = $('sfItens');
  c.replaceChildren(el('p', 'vazio', t('Abrindo... na primeira vez pode levar um pouco.')));
  try { const r = await fn(); return vez === sfVez ? r : null; } catch (e) { if (vez === sfVez) c.replaceChildren(el('p', 'vazio', e.message)); return null; }
}
async function sfAbrir(pasta) {
  const v = sfVersoes.find((x) => x.id === $('sfVersao').value), raizes = v.pastas.map(noRestic), raiz = pasta && raizes.find((r) => pasta === r || pasta.startsWith(r + '/'));
  const partes = [[t('Pastas salvas'), null]];
  if (raiz) { partes.push([raiz.split('/').pop(), raiz]); let c = raiz; for (const x of pasta.slice(raiz.length).split('/').filter(Boolean)) { c += '/' + x; partes.push([x, c]); } }
  $('sfCaminho').replaceChildren(...partes.flatMap(([nome, c], i) => { const b = el('button', 'link', nome); b.onclick = () => sfAbrir(c); return i ? [el('span', '', '›'), b] : [b]; }));
  if (!pasta) { sfVez++; return sfMostrar(raizes.map((r) => ({ nome: r, caminho: r, dir: true })), true); }
  const itens = await sfCarregar(() => pedir('sfoglia-elenco', { nome: $('sfNome').value, id: v.id, pasta }));
  if (itens) sfMostrar(itens);
}
/** Mostra por partes: uma pasta de fotos pode ter milhares de arquivos. */
function sfMostrar(itens, raizes, ondeEsta) {
  const c = $('sfItens'); c.replaceChildren(); c.scrollTop = 0;
  if (!itens.length) return c.append(el('p', 'vazio', ondeEsta ? t('Nada encontrado.') : t('Pasta vazia.')));
  let i = 0;
  const mais = () => {
    for (const x of itens.slice(i, i += 200)) {
      const l = el('div', 'conv'), vedi = !x.dir && PREVIA.test(x.nome);
      const n = x.dir || vedi ? el('button', 'link t', x.nome) : el('span', 't', x.nome);
      if (ondeEsta) n.title = x.caminho;
      if (x.dir) n.onclick = () => sfAbrir(x.caminho); else if (vedi) n.onclick = () => sfVer(x);
      const b = el('a', '', x.dir ? '.zip' : t('Baixar')); b.href = sfUrl(x); b.setAttribute('aria-label', `${t('Baixar')} ${x.nome}`);
      l.append(n, el('span', 'tag', x.dir ? '' : `${fmt(x.tam)} · ${quando(x.data)}`), b); c.append(l);
    }
    if (i < itens.length) { const b = el('button', 'link', t('Mostrar mais ({n})', { n: (itens.length - i).toLocaleString(t.locale()) })); b.onclick = () => { b.remove(); mais(); }; c.append(b); }
  };
  mais();
}
function sfVer(x) {
  const e = el(/\.(mp4|mov|m4v|webm)$/i.test(x.nome) ? 'video' : /\.(mp3|m4a)$/i.test(x.nome) ? 'audio' : 'img');
  if (e.tagName !== 'IMG') e.controls = true; else e.alt = x.nome;
  e.onerror = () => $('sfPrevia').replaceChildren(el('p', 'vazio', t('Não dá para mostrar este arquivo aqui: use Baixar.')));
  e.src = sfUrl(x, true); $('sfPrevia').replaceChildren(e); $('sfVerNome').textContent = x.caminho; $('sfVer').showModal();
}
$('sfVer').onclose = () => $('sfPrevia').replaceChildren();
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
  const b = el('button', 'link', t('Pastas salvas')); b.onclick = () => sfAbrir(null);
  $('sfCaminho').replaceChildren(b, el('span', '', '› ' + (r.total > r.itens.length ? t('{a} resultados, mostrando {b}', { a: r.total.toLocaleString(t.locale()), b: r.itens.length }) : t('{a} resultados', { a: r.total }))));
  sfMostrar(r.itens, false, true);
};

// ---------- comandos ----------
$('form2fa').onsubmit = async (ev) => { ev.preventDefault(); if (await mandar(ev.submitter, 'senha-telegram', { senha: $('senha2fa').value })) $('form2fa').reset(); };
$('formNome').onsubmit = async (ev) => { ev.preventDefault(); if (await mandar(ev.submitter, 'dispositivo', { nome: $('dispositivo').value }, t('Nome do dispositivo salvo.'))) { preenchido = false; atualizar(); } };
$('idioma').onchange = (ev) => mandar(ev.target, 'idioma', { idioma: ev.target.value });
$('formCifra').onsubmit = async (ev) => {
  ev.preventDefault();
  if (!$('cifraRepete').classList.contains('oculto') && !$('cifraNova').classList.contains('oculto') && $('cifraSenha').value !== $('cifraSenha2').value) return toast(t('As senhas não são iguais.'), true);
  if (await mandar($('btCifraLiga'), 'cifra-liga', { senha: $('cifraSenha').value }, t('Criptografia ligada.'))) $('formCifra').reset();
};
$('btCifraDesliga').onclick = (ev) => mandar(ev.target, 'cifra-desliga', null, t('Criptografia desligada.'));
$('formSenha').onsubmit = async (ev) => { ev.preventDefault(); if (await mandar(ev.submitter, 'senha-pagina', { atual: $('senhaAtual').value, nova: $('senhaNova').value }, t('Senha trocada.'))) $('formSenha').reset(); };
$('btDesconectar').onclick = (ev) => { if (confirm(t('Desconectar este servidor do Telegram?'))) mandar(ev.target, 'disconnetti'); };

async function atualizar() {
  try { desenhar(await pedir('stato')); mostrar('semServico', false); } catch (e) { if (!e.acesso) mostrar('semServico', true); }
}
aplicarIdioma(window.I18N.doSistema(navigator.language));
(async function ciclo() { if ($('acesso').classList.contains('oculto') && !document.hidden) await atualizar(); setTimeout(ciclo, 2000); })();
