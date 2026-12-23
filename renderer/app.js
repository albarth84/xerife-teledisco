// Interface do T-Disk (sem Node: só window.api via preload)
const $ = (id) => document.getElementById(id);
const api = window.api;
const { t } = window.I18N;
let estado = null;
let telaAtual = 'unidade';
let aba = 'qr';
let qrPedido = false;

const fmt = (b) => {
  if (!b) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.min(Math.floor(Math.log(b) / Math.log(1024)), u.length - 1);
  return t.num(b / 1024 ** i, i ? 1 : 0) + ' ' + u[i];
};
const n = (x) => Number(x || 0).toLocaleString(t.locale());

// ---------- idioma: textos fixos da página (data-t, data-t-ph) ----------
const originais = new WeakMap();
const normaliza = (s) => s.replace(/\s+/g, ' ').trim();
function traduzirPagina() {
  for (const el of document.querySelectorAll('[data-t]')) {
    if (!originais.has(el)) originais.set(el, normaliza(el.innerHTML));
    el.innerHTML = t(originais.get(el));
  }
  for (const el of document.querySelectorAll('[data-t-ph]')) {
    if (!el.dataset.tPh) el.dataset.tPh = el.placeholder;
    el.placeholder = t(el.dataset.tPh);
  }
  document.documentElement.lang = t.locale();
}
let idiomaAtual = null;
function aplicarIdioma(s) {
  document.documentElement.classList.add('plat-' + s.plataforma);
  if (s.idioma === idiomaAtual) return;
  idiomaAtual = window.I18N.setIdioma(s.idioma);
  traduzirPagina();
  if (conversas) desenharConversas();
  bkMontado = false;
  pastasAssin = '';
  previa();
}
const MAC = () => estado && estado.plataforma === 'darwin';

function toast(msg, erro) {
  const t = $('toast');
  t.textContent = msg; t.className = 'toast' + (erro ? ' erro' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('oculto'), erro ? 7000 : 3500);
}

async function chamar(botao, fn, ...args) {
  if (botao) botao.disabled = true;
  const erroEl = botao && botao.closest('.cartao') ? botao.closest('.cartao').querySelector('.erro-inline') : null;
  if (erroEl) erroEl.classList.add('oculto');
  try {
    const r = await api[fn](...args);
    if (!r.ok) { toast(r.error, true); if (erroEl) { erroEl.textContent = r.error; erroEl.classList.remove('oculto'); } return null; }
    return r.data === undefined ? true : r.data;
  } finally { if (botao) botao.disabled = false; }
}

function mostrar(id) {
  for (const s of document.querySelectorAll('.tela')) s.classList.toggle('oculto', s.id !== id);
}

function render(s) {
  estado = s;
  aplicarIdioma(s);
  const logado = s.status === 'conectado' || s.status === 'montado';
  document.querySelector('nav').classList.toggle('oculto', !logado);
  $('usuario').innerHTML = s.user ? `${t('Connesso come')}<br><b></b>` : '';
  if (s.user) $('usuario').querySelector('b').textContent = s.user.name || s.user.phone;

  $('semChave').classList.toggle('oculto', !!s.hasApi);
  if (!logado) {
    mostrar('telaLogin');
    const reconectando = s.status === 'reconectando';
    $('passoReconectando').classList.toggle('oculto', !reconectando);
    $('dicaReconectando').textContent = s.semRede ? t('Niente internet o Telegram non ha risposto. Nuovo tentativo automatico... (l\'accesso resta salvato)') : t('Uso l\'accesso salvato. Non serve scansionare di nuovo.');
    const inicio = s.status === 'desconectado' || s.status === 'aguardando-qr';
    $('abas').classList.toggle('oculto', !inicio);
    $('passoQr').classList.toggle('oculto', !(inicio && aba === 'qr'));
    $('passoTel').classList.toggle('oculto', !(inicio && aba === 'tel'));
    $('passoCod').classList.toggle('oculto', s.status !== 'aguardando-codigo');
    $('passoSenha').classList.toggle('oculto', s.status !== 'aguardando-senha');
    document.querySelectorAll('.aba').forEach((x) => x.classList.toggle('ativo', x.dataset.aba === aba));
    if (s.qr) { $('qrImg').src = s.qr.dataUrl; $('qrCarregando').classList.add('oculto'); }
    else { $('qrImg').removeAttribute('src'); $('qrCarregando').classList.remove('oculto'); }
    // QR Code começa sozinho, sem clicar em nada
    if (s.hasApi && aba === 'qr' && s.status === 'desconectado' && !qrPedido) { qrPedido = true; api.qrIniciar(); }
    if (s.status === 'aguardando-qr') qrPedido = true;
  } else {
    qrPedido = false;
    mostrar({ unidade: 'telaUnidade', sync: 'telaSync', backup: 'telaBackup', opcoes: 'telaOpcoes', registro: 'telaRegistro' }[telaAtual]);
    renderSync(s.sync);
  }

  // painel da unidade
  const m = s.mounted;
  $('disco').classList.toggle('montado', !!m);
  $('discoTitulo').textContent = m && !MAC() ? `T-Disk (${m.letter}:)` : 'T-Disk';
  $('discoSub').textContent = m ? (MAC() ? t('Montata — aprila dal Finder come un disco normale') : t('Montata — aprila da Esplora file come un disco normale')) : (logado ? t('Pronta per il montaggio') : t('Disconnesso'));
  $('discoUso').textContent = t('{u} usati · spazio illimitato', { u: fmt(s.stats.bytes) });
  $('pontoMontagem').textContent = m ? m.letter : (s.pontoMontagem || '');
  $('btPontoMontagem').classList.toggle('oculto', !!m);
  $('btMontar').classList.toggle('oculto', !!m);
  $('btAbrir').classList.toggle('oculto', !m);
  $('btDesmontar').classList.toggle('oculto', !m);
  $('letra').disabled = !!m;
  const sel = $('letra');
  const letras = [...new Set([...(m ? [m.letter] : []), ...s.freeLetters])].sort();
  const atual = m ? m.letter : (sel.value || s.letter);
  if (sel.dataset.l !== letras.join()) {
    sel.innerHTML = letras.map((L) => `<option value="${L}">${L}:</option>`).join('');
    sel.dataset.l = letras.join();
  }
  sel.value = letras.includes(atual) ? atual : (letras.includes(s.letter) ? s.letter : letras[letras.length - 1] || '');
  $('nArq').textContent = n(s.stats.files);
  $('nPastas').textContent = n(s.stats.dirs);
  $('nUso').textContent = fmt(s.stats.bytes);
  $('nModo').textContent = m ? (m.mode === 'rclone' ? t('Completa') : m.mode === 'nfs' ? 'NFS' : t('Nativa')) : '—';
  $('avisoWinfsp').classList.toggle('oculto', s.winfsp);
  $('avisoFuse').classList.toggle('oculto', !(m && m.mode === 'nfs'));
  if (s.channel) $('nomeCanal').textContent = s.channel.title;
  const mi = s.miniaturas;
  $('infoMiniaturas').textContent = !mi || !mi.ligado ? t('Disattivato.') : !s.mounted ? t('Inizia quando l\'unità è montata.')
    : mi.total ? t('{a} di {b} pronti', { a: n(mi.feitos), b: n(mi.total) }) + (mi.rodando ? t(' — in preparazione...') : mi.feitos >= mi.total ? ' ✓' : '') : (mi.ativo ? t('Avvio...') : '');
  $('infoPrevias').textContent = s.previas ? t('In uso: {a} di {b} ({c} anteprime)', { a: fmt(s.previas.bytes), b: fmt(s.previas.limite), c: n(s.previas.arquivos) }) : (s.cachePreviasMB === 0 ? t('Disattivata: niente viene salvato sul disco.') : '');
  $('infoPastaCache').textContent = s.pastaCache || '';
  renderCifra(s.cifra);
  renderAtualizacao(s.atualizacao);
  renderBackup(s.backup);

  const at = $('atividade');
  if (!s.activity.length) at.innerHTML = `<p class="vazio">${t('Nessun trasferimento in corso.')}</p>`;
  else {
    at.innerHTML = '';
    for (const a of s.activity) {
      const pct = a.total ? Math.min(100, (a.done / a.total) * 100) : 0;
      const el = document.createElement('div');
      el.className = 'item';
      el.innerHTML = `<span class="tipo"></span><span class="nome"></span><span></span><div class="barra"><i style="width:${pct.toFixed(1)}%"></i></div>`;
      el.children[0].textContent = t(a.type);
      el.children[1].textContent = a.name;
      el.children[2].textContent = a.total ? `${fmt(a.done)} / ${fmt(a.total)}` : fmt(a.done);
      at.appendChild(el);
    }
  }
  const log = $('log');
  const fim = log.scrollTop + log.clientHeight >= log.scrollHeight - 10;
  log.textContent = s.log.join('\n');
  if (fim) log.scrollTop = log.scrollHeight;
}

// ---------- eventos ----------
document.querySelectorAll('.nav').forEach((b) => b.addEventListener('click', async () => {
  document.querySelectorAll('.nav').forEach((x) => x.classList.toggle('ativo', x === b));
  telaAtual = b.dataset.tela;
  if (telaAtual === 'opcoes') carregarOpcoes();
  if (telaAtual === 'sync' && !conversas) carregarConversas();
  if (telaAtual === 'backup' && !bkVersoes) carregarVersoes();
  if (estado) render(estado);
}));

// mesma regra do engine.js: sem código do país, Brasil (app em português) ou Itália (app em italiano)
function normalizaTelefone(p) {
  let s = String(p || '').trim();
  const temMais = s.startsWith('+') || s.startsWith('00');
  let d = s.replace(/[^0-9]/g, '');
  if (s.startsWith('00')) d = d.slice(2);
  const idioma = window.I18N.idioma();
  if (!temMais && idioma === 'it' && d.length <= 10) d = '39' + d;
  // Brasil: tira o 0 antes do DDD (+55 0 92 ...) e confere o formato
  if (d.startsWith('55')) {
    d = '55' + d.slice(2).replace(/^0+/, '');
    const resto = d.slice(2);
    if (resto.length !== 10 && resto.length !== 11) return null;
  }
  if (d.length < 8) return null;
  return '+' + d;
}

function previa() { const v = $('tel').value.trim(); const num = normalizaTelefone(v); $('telPrevia').textContent = v ? (num ? t('Il codice verrà inviato a: ') + num : t('Numero incompleto: inserisci prefisso + numero.')) : ''; }
$('tel').addEventListener('input', previa);
document.querySelectorAll('.aba').forEach((b) => b.addEventListener('click', () => {
  aba = b.dataset.aba;
  document.querySelectorAll('.aba').forEach((x) => x.classList.toggle('ativo', x === b));
  if (aba === 'tel') { api.qrCancelar(); setTimeout(() => $('tel').focus(), 50); }
  else qrPedido = false; // volta a gerar o QR
  if (estado) render(estado);
}));
api.aoErro((m) => { toast(m, true); qrPedido = aba === 'qr'; setTimeout(() => { qrPedido = false; if (estado) render(estado); }, 5000); });
$('btCodigo').onclick = async () => {
  const r = await chamar($('btCodigo'), 'enviarCodigo', $('tel').value);
  if (r) { $('dicaCod').textContent = r.viaApp ? t('Il codice è arrivato nell\'app di Telegram (chat "Telegram").') : t('Il codice è stato inviato via SMS.'); setTimeout(() => $('cod').focus(), 50); }
};
$('btVoltarTel').onclick = () => { aba = 'tel'; render({ ...estado, status: 'desconectado' }); };
$('btEntrar').onclick = async () => {
  const r = await chamar($('btEntrar'), 'entrar', $('cod').value);
  if (r && !r.needPassword) toast(t('Connesso! Montaggio dell\'unità...'));
  if (r && r.needPassword) setTimeout(() => $('senha').focus(), 50);
};
$('btSenha').onclick = async () => {
  const r = await chamar($('btSenha'), 'senha', $('senha').value);
  $('senha').value = '';
  if (r) toast(t('Connesso! Montaggio dell\'unità...'));
};
for (const [inp, bt] of [['tel', 'btCodigo'], ['cod', 'btEntrar'], ['senha', 'btSenha']]) {
  $(inp).addEventListener('keydown', (e) => { if (e.key === 'Enter') $(bt).click(); });
}

$('btMontar').onclick = async () => {
  toast(t('Montaggio dell\'unità...'));
  if (await chamar($('btMontar'), 'montar', MAC() ? undefined : $('letra').value)) toast(MAC() ? t('Unità montata! Aprila dal Finder.') : t('Unità montata! Aprila da Esplora file.'));
};
$('btAbrir').onclick = () => api.abrirUnidade();
$('btOutraConta').onclick = () => { qrPedido = false; api.pararReconexao(); };
$('btWinfsp').onclick = async () => { toast(t('Installazione di WinFsp... conferma il permesso di Windows.')); if (await chamar($('btWinfsp'), 'instalarWinfsp')) toast(t('WinFsp installato! Ora l\'unità accetta file di qualsiasi dimensione.')); };
$('btFuse').onclick = async () => {
  toast(t('Download e installazione di FUSE-T... macOS chiederà la password del Mac.'));
  const r = await chamar($('btFuse'), 'instalarFuse');
  if (r) toast(r.remontado === true ? t('FUSE-T installato! L\'unità è stata rimontata con l\'invio diretto.') : r.remontado === 'depois' ? t('FUSE-T installato! Verrà usato quando gli invii saranno finiti e l\'unità verrà rimontata.') : t('FUSE-T installato.'));
};
$('btPontoMontagem').onclick = async () => { const p = await chamar($('btPontoMontagem'), 'escolherPontoMontagem'); if (p) { estado.pontoMontagem = p; render(estado); } };
$('btDesmontar').onclick = () => chamar($('btDesmontar'), 'desmontar');
$('letra').addEventListener('focus', () => api.letras());

let pastaCacheEscolhida; // undefined = não mudou; '' = padrão
const modoEscolhido = () => (document.querySelector('input[name=modoEnvio]:checked') || {}).value || 'direto';
const atualizaModo = () => $('lblCache').classList.toggle('oculto', modoEscolhido() !== 'cache');
document.querySelectorAll('input[name=modoEnvio]').forEach((r) => r.addEventListener('change', atualizaModo));
async function carregarOpcoes() {
  const o = await chamar(null, 'opcoes');
  if (!o) return;
  const si = $('optIdioma');
  if (si.options.length === 1) for (const [v, nome] of o.idiomas) si.add(new Option(nome, v));
  si.value = o.idioma;
  $('optDispositivo').value = o.nomeDispositivo;
  $('optAtualizarAuto').checked = o.atualizarAuto;
  $('optAutoMount').checked = o.autoMount;
  $('optAutoStart').checked = o.autoStart;
  $('optCache').value = o.cacheSizeGB;
  $('optMiniaturas').checked = o.miniaturas;
  document.querySelectorAll('input[name=modoEnvio]').forEach((r) => { r.checked = r.value === o.modoEnvio; });
  const sel = $('optPrevias');
  if (![...sel.options].some((x) => Number(x.value) === o.cachePreviasMB)) sel.add(new Option(`${o.cachePreviasMB} MB`, String(o.cachePreviasMB)));
  sel.value = String(o.cachePreviasMB);
  pastaCacheEscolhida = undefined;
  $('infoPastaCache').textContent = o.pastaCache;
  atualizaModo();
}
$('btPastaCache').onclick = async () => {
  const p = await chamar($('btPastaCache'), 'escolherPastaCache');
  if (p) { pastaCacheEscolhida = p; $('infoPastaCache').textContent = p + '  ' + t('(fai clic su Salva)'); }
};
$('btPastaPadrao').onclick = () => { pastaCacheEscolhida = ''; $('infoPastaCache').textContent = t('Cartella predefinita (fai clic su Salva)'); };
// idioma e atualização automática valem na hora, sem precisar de Salvar
$('optIdioma').onchange = () => chamar(null, 'salvarOpcoes', { idioma: $('optIdioma').value });
$('optDispositivo').onchange = async () => { const r = await chamar(null, 'salvarOpcoes', { nomeDispositivo: $('optDispositivo').value }); if (r) { $('optDispositivo').value = r; toast(t('Nome del dispositivo salvato.')); } };
$('optAtualizarAuto').onchange = () => chamar(null, 'salvarOpcoes', { atualizarAuto: $('optAtualizarAuto').checked });
$('btSalvarOpc').onclick = async () => {
  const o = { autoMount: $('optAutoMount').checked, autoStart: $('optAutoStart').checked, cacheSizeGB: Number($('optCache').value), miniaturas: $('optMiniaturas').checked, modoEnvio: modoEscolhido(), cachePreviasMB: Number($('optPrevias').value) };
  if (pastaCacheEscolhida !== undefined) o.pastaCache = pastaCacheEscolhida;
  const r = await chamar($('btSalvarOpc'), 'salvarOpcoes', o);
  if (!r) return;
  pastaCacheEscolhida = undefined;
  toast(r.remontar === 'feito' ? t('Impostazioni salvate. L\'unità è stata rimontata con la nuova modalità.') : r.remontar === 'depois' ? t('Impostazioni salvate. La nuova modalità varrà quando gli invii saranno finiti e l\'unità verrà rimontata.') : t('Impostazioni salvate.'));
  carregarOpcoes();
};

// ---------- criptografia opcional ----------
function renderCifra(c) {
  if (!c) return;
  $('cifraNova').classList.toggle('oculto', c.existe);
  $('cifraDesbloq').classList.toggle('oculto', !c.precisaSenha);
  $('cifraAtiva').classList.toggle('oculto', !(c.existe && c.desbloqueada));
  if (document.activeElement !== $('optCifrar')) $('optCifrar').checked = c.ligado;
  $('cifraStatus').textContent = !c.existe ? t('Disattivata.')
    : c.precisaSenha ? t('Questo account ha file cifrati. Inserisci la password per aprirli su questo computer.')
    : c.ligado ? t('🔒 Attiva: i prossimi file inviati saranno cifrati.') : t('Disattivata per i prossimi invii (i file già cifrati continuano ad aprirsi).');
}
const limpaSenhas = () => ['cifraSenha1', 'cifraSenha2', 'cifraSenhaDesbloq', 'cifraAtual', 'cifraNova1', 'cifraNova2'].forEach((id) => { $(id).value = ''; });
$('btCifraLigar').onclick = async () => {
  if ($('cifraSenha1').value.length < 6) return toast(t('La password deve avere almeno 6 caratteri.'), true);
  if ($('cifraSenha1').value !== $('cifraSenha2').value) return toast(t('Le due password non coincidono.'), true);
  if (!confirm(t('Annota questa password in un luogo sicuro. Se la dimentichi, nessuno potrà aprire i file cifrati. Attivare la crittografia?'))) return;
  if (await chamar($('btCifraLigar'), 'cifraLigar', $('cifraSenha1').value)) { limpaSenhas(); toast(t('Crittografia attivata.')); }
};
$('btCifraDesbloq').onclick = async () => {
  if (await chamar($('btCifraDesbloq'), 'cifraDesbloquear', $('cifraSenhaDesbloq').value)) { limpaSenhas(); toast(t('Password accettata: i file cifrati ora si aprono qui.')); }
};
$('optCifrar').onchange = async () => {
  const r = await chamar(null, $('optCifrar').checked ? 'cifraLigar' : 'cifraDesligar', '');
  if (r) toast($('optCifrar').checked ? t('I prossimi file saranno cifrati.') : t('Crittografia disattivata per i prossimi invii.'));
};
$('btCifraTrocar').onclick = async () => {
  if ($('cifraNova1').value !== $('cifraNova2').value) return toast(t('Le due nuove password non coincidono.'), true);
  if (await chamar($('btCifraTrocar'), 'cifraTrocar', $('cifraAtual').value, $('cifraNova1').value)) { limpaSenhas(); toast(t('Password cambiata.')); }
};
$('btBackup').onclick = async () => { if (await chamar($('btBackup'), 'backup')) toast(t('Indice salvato nel canale.')); };
$('btDados').onclick = () => api.abrirDados();
$('btLimparPrevias').onclick = async () => { if (await chamar($('btLimparPrevias'), 'limparPrevias')) toast(t('Cache di caricamento svuotata.')); };
$('btSair').onclick = async () => {
  if (!confirm(t('Uscire dall\'account? L\'unità verrà smontata. I file restano nel canale di Telegram.'))) return;
  await chamar($('btSair'), 'sair');
};

// ---------- sincronização ----------
let conversas = null;
const quando = (ms) => (ms ? new Date(ms).toLocaleString(t.locale(), { dateStyle: 'short', timeStyle: 'short' }) : '');
function renderSync(sy) {
  if (!sy) return;
  const st = $('syncStatus');
  if (sy.rodando) {
    const p = sy.progresso;
    st.textContent = p ? t('Sincronizzazione di "{c}"... {v} controllati, {n} nuovi', { c: p.conversa, v: p.vistos, n: p.novos }) : t('Sincronizzazione...');
  } else if (sy.ultimo) st.textContent = t('Ultima sincronizzazione: {q} · {m} chat selezionate', { q: quando(sy.ultimo), m: sy.marcadas });
  else st.textContent = sy.marcadas ? t('{m} chat selezionate. Fai clic su Sincronizza ora.', { m: sy.marcadas }) : t('Non ancora sincronizzato. Seleziona le chat qui sotto e fai clic su Sincronizza ora.');
  $('syncBarra').classList.toggle('oculto', !sy.rodando);
  $('btSincronizar').disabled = !!sy.rodando;
  if (document.activeElement !== $('optSyncAuto')) $('optSyncAuto').checked = sy.auto;
  if (!agendaMexida) {
    $('syncModo').value = sy.modo;
    const si = $('syncIntervalo');
    if (![...si.options].some((x) => Number(x.value) === sy.intervaloMin)) si.add(new Option(t('{n} minuti', { n: sy.intervaloMin }), String(sy.intervaloMin)));
    si.value = String(sy.intervaloMin);
    $('syncHorario').value = sy.horario;
    atualizaAgenda();
  }
  $('syncProxima').textContent = !sy.auto ? t('Sincronizzazione automatica disattivata.') : !sy.marcadas ? t('Seleziona almeno una chat perché la sincronizzazione automatica funzioni.') : sy.proxima ? t('Prossima sincronizzazione: {q}', { q: quando(Math.max(sy.proxima, Date.now())) }) : '';
  desenharPastas(sy.pastas || []);
}
let pastasAssin = '';
function desenharPastas(lista) {
  const assin = JSON.stringify(lista);
  if (assin === pastasAssin) return;
  pastasAssin = assin;
  const el = $('listaPastas');
  if (!lista.length) { el.innerHTML = `<p class="vazio">${t('Ancora nessuna cartella. Crea una cartella nell\'unità o un canale privato su Telegram.')}</p>`; return; }
  el.innerHTML = '';
  for (const p of lista) {
    const row = document.createElement('div');
    row.className = 'conv';
    row.innerHTML = '<span class="t"></span><span class="tag"></span>';
    row.querySelector('.t').textContent = p.path.slice(1) + (p.title && p.title !== p.path.slice(1) ? '  ' + t('(canale "{c}")', { c: p.title }) : '');
    row.querySelector('.tag').textContent = p.apagado ? t('canale eliminato su Telegram') : p.off ? t('fuori dall\'unità') : t('{n} file · sincronizzata', { n: p.arquivos });
    if (p.off) {
      if (p.eliminaAlle) row.querySelector('.tag').textContent = t('verrà eliminata da Telegram: {q}', { q: quando(p.eliminaAlle) });
      const b = document.createElement('button');
      b.className = 'sec'; b.textContent = p.eliminaAlle ? t('Annulla eliminazione') : t('Riporta nell\'unità');
      b.onclick = async () => { if (await chamar(b, 'reativarPasta', p.chave)) toast(t('Cartella di nuovo nell\'unità. I file compariranno a poco a poco.')); };
      const x = document.createElement('button');
      x.className = 'perigo'; x.textContent = t('Elimina ora');
      x.onclick = async () => { if (confirm(t('Eliminare per sempre da Telegram il canale "{c}" e tutto il suo contenuto?', { c: p.title }))) await chamar(x, 'eliminaCanale', p.chave); };
      row.append(b, x);
    }
    el.appendChild(row);
  }
}
const rotulo = { salvas: 'Messaggi salvati', canal: 'Canale', grupo: 'Gruppo' }; // traduzido ao desenhar
function desenharConversas() {
  const lista = $('listaConv');
  const f = $('filtroConv').value.trim().toLowerCase();
  lista.innerHTML = '';
  const mostrar = conversas.filter((c) => !f || c.title.toLowerCase().includes(f));
  if (!mostrar.length) { lista.innerHTML = `<p class="vazio">${t('Nessuna chat trovata.')}</p>`; return; }
  for (const c of mostrar) {
    const el = document.createElement('label');
    el.className = 'conv';
    el.innerHTML = '<input type="checkbox"><span class="t"></span><span class="tag"></span>';
    el.querySelector('input').checked = c.on;
    el.querySelector('input').onchange = (e) => { c.on = e.target.checked; };
    el.querySelector('.t').textContent = c.title;
    el.querySelector('.tag').textContent = [rotulo[c.kind] && t(rotulo[c.kind]), c.kind !== 'salvas' && c.criador ? t('tuo') : '', c.jaSincronizada ? t('sincronizzata') : ''].filter(Boolean).join(' · ');
    lista.appendChild(el);
  }
}
async function carregarConversas() {
  $('listaConv').innerHTML = `<p class="vazio">${t('Caricamento delle tue chat...')}</p>`;
  const r = await chamar(null, 'conversas');
  if (!r) { $('listaConv').innerHTML = `<p class="vazio">${t('Impossibile caricare le chat.')}</p>`; return; }
  conversas = r;
  desenharConversas();
}
const escolha = () => (conversas || []).map(({ key, title, kind, ref, on }) => ({ key, title, kind, ref, on }));
$('filtroConv').addEventListener('input', () => conversas && desenharConversas());
$('btMarcarMeus').onclick = () => { if (!conversas) return; conversas.forEach((c) => { c.on = c.kind === 'salvas' || c.criador; }); desenharConversas(); };
$('btDesmarcar').onclick = () => { if (!conversas) return; conversas.forEach((c) => { c.on = false; }); desenharConversas(); };
$('btSalvarConv').onclick = async () => { if (conversas && await chamar($('btSalvarConv'), 'salvarSync', { conversas: escolha() })) toast(t('Selezione salvata.')); };
$('optSyncAuto').onchange = () => chamar(null, 'salvarSync', { conversas: [], auto: $('optSyncAuto').checked });
let agendaMexida = false;
function atualizaAgenda() {
  $('lblIntervalo').classList.toggle('oculto', $('syncModo').value !== 'intervalo');
  $('lblHorario').classList.toggle('oculto', $('syncModo').value !== 'horario');
}
for (const id of ['syncModo', 'syncIntervalo', 'syncHorario']) $(id).addEventListener('input', () => { agendaMexida = true; atualizaAgenda(); });
$('btSalvarAgenda').onclick = async () => {
  const r = await chamar($('btSalvarAgenda'), 'salvarSync', { conversas: [], auto: $('optSyncAuto').checked, modo: $('syncModo').value, intervaloMin: Number($('syncIntervalo').value), horario: $('syncHorario').value });
  if (r) { agendaMexida = false; toast($('syncModo').value === 'horario' ? t('Pianificazione salvata: ogni giorno alle {h}.', { h: $('syncHorario').value }) : t('Pianificazione salvata.')); }
};
$('btSincronizar').onclick = async () => {
  if (conversas && !(await chamar($('btSincronizar'), 'salvarSync', { conversas: escolha() }))) return;
  if (conversas && !conversas.some((c) => c.on)) return toast(t('Seleziona almeno una chat.'), true);
  if (await chamar($('btSincronizar'), 'sincronizar')) toast(t('Sincronizzazione... i file compariranno nella cartella Telegram dell\'unità.'));
};
$('btBuscar').onclick = async () => {
  const r = await chamar($('btBuscar'), 'buscarMudancas');
  if (r !== null) toast(r === true ? t('Modifiche dell\'altro computer applicate.') : t('È già tutto aggiornato.'));
};

// ---------- atualizações ----------
function renderAtualizacao(a) {
  if (!a) return;
  $('atuVersao').textContent = t('Versione installata: {v}', { v: a.versao });
  const nova = a.nova;
  $('atuStatus').textContent = a.erro ? a.erro
    : a.verificando ? t('Ricerca aggiornamenti...')
    : a.baixando ? t('Download della versione {v}... {a} di {b}', { v: nova.versao, a: fmt(a.baixando.feito), b: fmt(a.baixando.total) })
    : nova ? (a.baixado ? t('Versione {v} scaricata e pronta da installare.', { v: nova.versao }) : t('Nuova versione disponibile: {v}', { v: nova.versao }))
    : a.ultima ? t('Hai la versione più recente (controllato il {q}).', { q: quando(a.ultima) }) : '';
  $('atuStatus').classList.toggle('erro-inline', !!a.erro);
  $('atuBarra').classList.toggle('oculto', !a.baixando);
  if (a.baixando) $('atuBarra').firstElementChild.style.width = (a.baixando.total ? Math.min(100, (a.baixando.feito / a.baixando.total) * 100) : 5).toFixed(1) + '%';
  $('atuNotas').classList.toggle('oculto', !(nova && nova.notas));
  if (nova) $('atuNotas').textContent = nova.notas || '';
  $('btAtuInstalar').classList.toggle('oculto', !(nova && nova.arquivo));
  $('btAtuInstalar').disabled = !!a.baixando;
  $('btAtuInstalar').textContent = a.baixado ? t('Installa ora') : t('Scarica e installa');
  $('btAtuVerificar').disabled = !!a.verificando;
}
$('btAtuVerificar').onclick = () => chamar($('btAtuVerificar'), 'atualizacaoVerificar');
$('btAtuPagina').onclick = () => api.atualizacaoPagina();
$('btAtuInstalar').onclick = async () => {
  const r = await chamar($('btAtuInstalar'), 'atualizacaoInstalar');
  if (!r) return;
  if (r.feito === 'dmg') toast(t('Trascina T-Disk in Applicazioni, sostituisci la versione vecchia e riaprilo.'));
  else if (r.feito === 'pasta') toast(t('La nuova versione portatile è stata scaricata: chiudi T-Disk e usa il nuovo .exe.'));
  else if (r.feito === 'instalando') toast(t('Apertura del programma di installazione...'));
};

api.aoMudarEstado(render);
chamar(null, 'estado').then((s) => s && render(s));

// ---------- Backup deste computador ----------
let bkMontado = false, bkVersoes = null, bkPasta = null, bkCarregando = 0;
const elem = (tag, classe, texto) => { const e = document.createElement(tag); if (classe) e.className = classe; if (texto !== undefined) e.textContent = texto; return e; };
const dataHora = (ms) => new Date(ms).toLocaleString(t.locale(), { dateStyle: 'medium', timeStyle: 'short' });
const ver = (id, sim) => $(id).classList.toggle('oculto', !sim);

function renderBackup(b) {
  document.querySelector('[data-tela=backup]').classList.toggle('oculto', !b || !b.disponivel);
  if (!b) return;
  if (!bkMontado) { // formulários: só uma vez, para não apagar o que a pessoa está digitando
    bkMontado = true;
    $('bkNome').value = b.nome;
    // 7/1/2024 foi domingo
    $('bkDias').replaceChildren(...[1, 2, 3, 4, 5, 6, 0].map((d) => { const l = elem('label'), i = elem('input'); i.type = 'checkbox'; i.value = d; i.checked = b.giorni.includes(d); l.append(i, new Date(2024, 0, 7 + d).toLocaleDateString(t.locale(), { weekday: 'long' })); return l; }));
    $('bkOra').replaceChildren(...Array.from({ length: 24 }, (_, h) => new Option(`${String(h).padStart(2, '0')}:00`, h)));
    $('bkAttivo').checked = b.attivo; $('bkOra').value = b.ora; $('bkNuvola').checked = b.nuvola;
    ['bkG', 'bkS', 'bkM'].forEach((k, i) => { $(k).value = b.tieni[i]; });
  }
  ver('bkInicio', !b.temSenha); ver('bkPronto', b.temSenha);
  $('bkTitulo').textContent = b.nome;
  const u = b.ultimo, p = b.progresso, linhas = [];
  if (b.emCurso === 'backup') linhas.push(b.fase === 'limpeza' ? t('Eliminazione delle versioni vecchie...') : b.fase === 'conferencia' ? t('Controllo del backup su Telegram...') : p && p.totali ? t('Backup in corso: {a} di {b}.', { a: fmt(p.fatti), b: fmt(p.totali) }) : t('Preparazione del backup...'));
  if (b.emCurso === 'ripristino') linhas.push(p && p.totali ? t('Ripristino in corso: {a} di {b}.', { a: fmt(p.fatti), b: fmt(p.totali) }) : t('Preparazione del ripristino...'));
  linhas.push(b.ultimoBom ? t('Ultimo backup: {d}', { d: dataHora(b.ultimoBom) }) : t('Ancora nessun backup completo.'));
  if (u && u.ok) linhas.push(t('{a} file, {b} in totale; {c} nuovi l\'ultima volta.', { a: n(u.arquivos), b: fmt(u.total), c: fmt(u.novos) }));
  if (u && u.interrotto && !b.emCurso) linhas.push(t('L\'ultimo è stato interrotto: il prossimo riparte da ciò che è già stato inviato.'));
  linhas.push(b.proximo ? t('Prossimo: {d}', { d: dataHora(b.proximo) }) : t('Il backup automatico è disattivato.'));
  $('bkTexto').textContent = linhas.join('\n');
  ver('bkBarra', !!(b.emCurso && p && p.totali)); if (p) $('bkBarra').firstElementChild.style.width = `${p.percento * 100}%`;
  const falhou = !!(u && !u.ok && !u.interrotto && !b.emCurso);
  ver('bkErro', falhou); if (falhou) $('bkErro').textContent = `${t('L\'ultimo backup non è riuscito ({d})', { d: dataHora(u.fim) })}\n${u.mensagem}`;
  const nl = $('bkNaoLidos'), tem = !!(u && u.ok && u.nNaoLidos);
  nl.classList.toggle('oculto', !tem);
  if (tem) { nl.firstElementChild.textContent = t('{n} elementi non sono stati letti e sono rimasti fuori', { n: u.nNaoLidos }); nl.lastElementChild.textContent = u.naoLidos.join('\n') + (MAC() ? '\n\n' + t('Se sono intere cartelle, dai a T-Disk l\'"Accesso completo al disco" in Impostazioni di Sistema > Privacy e sicurezza e riapri l\'app.') : ''); }
  ver('btBkFazer', !b.emCurso); $('btBkFazer').disabled = !b.pastas.length;
  ver('btBkParar', b.emCurso === 'backup' || b.emCurso === 'ripristino');
  const chave = JSON.stringify([b.pastas, idiomaAtual]);
  if ($('bkPastas').dataset.k !== chave) {
    $('bkPastas').dataset.k = chave;
    $('bkPastas').replaceChildren(...(b.pastas.length ? b.pastas.map((x) => { const d = elem('div', 'pasta'), bt = elem('button', 'link', t('Togli')); bt.setAttribute('aria-label', `${t('Togli')} ${x}`); bt.onclick = () => chamar(bt, 'bkTirar', x); d.append(elem('span', '', x), bt); return d; }) : [elem('p', 'vazio', t('Nessuna cartella scelta.'))]));
  }
  if (renderBackup.bom !== undefined && renderBackup.bom !== b.ultimoBom) carregarVersoes(); // terminou um backup novo
  renderBackup.bom = b.ultimoBom;
}

async function carregarVersoes() {
  if (!estado || !estado.backup || !estado.backup.temSenha) return;
  const v = await chamar($('btBkVersoes'), 'bkVersoes');
  if (!v) return;
  bkVersoes = v;
  const antes = $('bkVersao').value;
  $('bkVersao').replaceChildren(...(v.length ? v.map((x) => new Option(`${dataHora(x.data)} · ${n(x.arquivos)} ${t('file')} · ${fmt(x.total)}`, x.id)) : [new Option(t('Ancora nessun backup completo.'), '')]));
  if (v.some((x) => x.id === antes)) $('bkVersao').value = antes; else abrirPasta(null);
}
/** Caminho como o restic guarda: C:\\Fotos vira /C/Fotos. */
const noRestic = (p) => p.replace(/^([A-Za-z]):/, '/$1').replace(/\\/g, '/').replace(/(.)\/$/, '$1');
/** Mostra uma pasta do backup escolhido; null = as pastas salvas. */
async function abrirPasta(pasta) {
  const v = (bkVersoes || []).find((x) => x.id === $('bkVersao').value), caixa = $('bkItens'), vez = ++bkCarregando;
  bkPasta = pasta; $('btBkRestaurar').disabled = true;
  ver('bkItens', !!v); if (!v) { $('bkCaminho').replaceChildren(); return; }
  const raizes = v.pastas.map(noRestic), raiz = pasta && raizes.find((r) => pasta === r || pasta.startsWith(r + '/'));
  const partes = [[t('Cartelle salvate'), null]];
  if (raiz) { partes.push([raiz.split('/').pop(), raiz]); let c = raiz; for (const x of pasta.slice(raiz.length).split('/').filter(Boolean)) { c += '/' + x; partes.push([x, c]); } }
  $('bkCaminho').replaceChildren(...partes.flatMap(([nome, c], i) => { const b = elem('button', 'link', nome); b.onclick = () => abrirPasta(c); return i ? [elem('span', '', '›'), b] : [b]; }));
  let itens;
  if (!pasta) itens = raizes.map((r) => ({ nome: r, caminho: r, dir: true, raiz: true }));
  else {
    caixa.replaceChildren(elem('p', 'vazio', t('Apertura...')));
    itens = await chamar(null, 'bkListar', v.id, pasta);
    if (vez !== bkCarregando) return;
    if (!itens) itens = [];
  }
  desenharItens(itens);
}
function desenharItens(itens, busca) {
  const caixa = $('bkItens');
  $('btBkRestaurar').disabled = true;
  caixa.replaceChildren(...(itens.length ? itens.map((x) => {
    const l = elem('div', 'conv'), i = elem('input'); i.type = 'checkbox'; i.dataset.c = x.caminho; i.setAttribute('aria-label', x.nome);
    i.onchange = () => { $('btBkRestaurar').disabled = !caixa.querySelector('input:checked'); };
    const nome = elem('button', 'link t', x.nome);
    if (busca) nome.title = x.caminho;
    nome.onclick = () => { if (x.dir) return abrirPasta(x.caminho); toast(t('Recupero da Telegram...')); return chamar(nome, 'bkVer', $('bkVersao').value, x.caminho, x.tam); };
    l.append(i, nome, elem('span', 'tag', x.dir ? '' : `${fmt(x.tam)} · ${dataHora(x.data)}`));
    return l;
  }) : [elem('p', 'vazio', busca ? t('Nessun risultato.') : t('Cartella vuota.'))]));
}
$('bkInicio').onsubmit = async (ev) => {
  ev.preventDefault();
  if ($('bkSenha1').value !== $('bkSenha2').value) return toast(t('Le password non coincidono.'), true);
  const r = await chamar(ev.submitter, 'bkSenha', $('bkSenha1').value, $('bkNome').value);
  if (r) { $('bkSenha1').value = $('bkSenha2').value = ''; toast(r.existia ? t('Trovato un backup esistente.') : t('Ora scegli le cartelle.')); carregarVersoes(); }
};
$('btBkFazer').onclick = () => chamar($('btBkFazer'), 'bkFazer');
$('btBkParar').onclick = () => { if (confirm(t('Fermare? Ciò che è già stato inviato non si perde.'))) chamar($('btBkParar'), 'bkParar'); };
$('btBkAdicionar').onclick = () => chamar($('btBkAdicionar'), 'bkAdicionar');
$('btBkSugeridas').onclick = () => chamar($('btBkSugeridas'), 'bkSugeridas');
$('btBkTodos').onclick = () => document.querySelectorAll('#bkDias input').forEach((i) => { i.checked = true; });
$('bkForm').onsubmit = async (ev) => {
  ev.preventDefault();
  if (await chamar(ev.submitter, 'bkConfigurar', { attivo: $('bkAttivo').checked, giorni: [...document.querySelectorAll('#bkDias input:checked')].map((i) => Number(i.value)), ora: Number($('bkOra').value), tieni: ['bkG', 'bkS', 'bkM'].map((k) => Number($(k).value)), nuvola: $('bkNuvola').checked })) toast(t('Programmazione salvata.'));
};
$('btBkVersoes').onclick = () => carregarVersoes();
$('bkVersao').onchange = () => abrirPasta(null);
$('bkBusca').onsubmit = async (ev) => {
  ev.preventDefault();
  if (!$('bkVersao').value) return;
  const vez = ++bkCarregando; $('btBkRestaurar').disabled = true;
  $('bkItens').replaceChildren(elem('p', 'vazio', t('Apertura...')));
  const r = await chamar(ev.submitter, 'bkBuscar', $('bkVersao').value, $('bkTexto2').value);
  if (vez !== bkCarregando) return;
  if (!r) return abrirPasta(null);
  const b = elem('button', 'link', t('Cartelle salvate')); b.onclick = () => abrirPasta(null);
  $('bkCaminho').replaceChildren(b, elem('span', '', '› ' + (r.total > r.itens.length ? t('{a} risultati, mostrati {b}', { a: n(r.total), b: r.itens.length }) : t('{a} risultati', { a: r.total }))));
  desenharItens(r.itens, true);
};
$('btBkRestaurar').onclick = async () => {
  const marcados = [...document.querySelectorAll('#bkItens input:checked')].map((i) => i.dataset.c);
  const grupos = new Map(); // o restic restaura por pasta
  for (const c of marcados) { const k = c.lastIndexOf('/'), pai = c.slice(0, k) || '/'; if (!grupos.has(pai)) grupos.set(pai, []); grupos.get(pai).push(c.slice(k + 1)); }
  const r = await chamar($('btBkRestaurar'), 'bkRestaurar', $('bkVersao').value, [...grupos]);
  if (r && r !== true) toast(t('Ripristino completato: {n} file in {p}.', { n: n(r.arquivos), p: r.destino }));
};
