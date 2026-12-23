'use strict';
// Motore finto per guardare le schermate delle app native con dati di esempio (variabile TDISK_MOTOR).
const WIN = process.platform === 'win32', id = 'a'.repeat(64), h = Date.now();
const invia = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const casa = WIN ? 'C:\\Users\\Alberto' : '/Users/alberto', sep = WIN ? '\\' : '/';
const unita = WIN ? 'T' : '/Users/alberto/T-Disk';
const stato = {
  status: 'conectado', idioma: 'it', user: { name: 'Alberto C' }, stats: { files: 18432, dirs: 211, bytes: 3.4e11 }, mounted: { letter: unita, mode: 'rclone' }, letter: 'T', freeLetters: ['S', 'U', 'V'], pontoMontagem: unita, winfsp: true, pastaCache: casa, dataDir: casa,
  activity: [{ type: 'enviando', name: 'Video vacanze.mov', done: 1.2e9, total: 4.1e9 }], log: ['[14:00:00] Connesso come Alberto C', '[14:00:01] Unità montata'], cifra: { existe: true, ligado: true, desbloqueada: true },
  trasferimenti: {
    qui: { nome: 'Computer di prova', corso: [{ tipo: 'enviando', nome: 'Video vacanze.mov', fatto: 1.2e9, totale: 4.1e9, da: h - 2e5 }, { tipo: 'baixando', nome: 'Foto estate.zip', fatto: 3e8, totale: 9e8, da: h - 6e4 }, { tipo: 'enviando', nome: 'Backup di Computer di prova', fatto: 9.9e9, totale: 24.1e9, da: h - 2e6 }], codaN: 14, codaByte: 8.4e9, coda: [{ nome: 'Matrimonio.mp4', s: 6.1e9 }, { nome: 'Progetto.zip', s: 1.1e9 }] },
    altri: [{ nome: 'T-Disk Server', corso: [{ tipo: 'enviando', nome: 'vzdump-qemu-101.vma.zst', fatto: 3.1e9, totale: 0, da: h - 6e5 }], codaN: 0, codaByte: 0, coda: [] }],
  },
  cestino: { file: 12, byte: 5.2e8, cartelle: 1 },
  sync: { modo: 'intervalo', intervaloMin: 15, horario: '03:00', auto: true, marcadas: 2, ultimo: h, pastas: [{ path: '/Foto', title: 'Foto', arquivos: 7, chave: 'f' }] },
  atualizacao: { versao: require('../package.json').version, ultima: h },
  backup: { temSenha: true, nome: 'Computer di prova', pastas: ['Desktop', 'Documents'].map((x) => casa + sep + x), attivo: true, giorni: [1, 2, 3, 4, 5], ora: 13, tieni: [7, 5, 12], nuvola: true, emCurso: 'backup', progresso: { percento: 0.41, fatti: 9.9e9, totali: 24.1e9 }, ultimoBom: h - 9e7, proximo: h + 9e6, ultimo: { ok: true, arquivos: 18234, total: 24e9, novos: 3.1e8, nNaoLidos: 0 } },
};
const azioni = {
  inicio: () => { invia({ ev: 'idioma', data: { idioma: 'it', textos: require('../src/idiomas/it') } }); return {}; }, estado: () => stato, ocupado: () => false, fechar: () => process.exit(0),
  opcoes: () => ({ idioma: 'it', idiomas: [['it', 'Italiano'], ['en', 'English']], dispositivo: 'Computer di prova', autoMount: true, atualizarAuto: true, miniaturas: true, modoEnvio: 'direto', cacheSizeGB: 10, cachePreviasMB: 1024, pastaCache: casa }),
  conversas: () => [{ key: 'self', title: 'Messaggi salvati', kind: 'salvas', on: true }, { key: 'c1', title: 'Foto famiglia', kind: 'canal', criador: true, on: true, jaSincronizada: true }, { key: 'g1', title: 'Gruppo lavoro', kind: 'grupo' }],
  cestinoLista: () => [{ nome: 'Vecchi file', p: '/Vecchi file', dir: true, n: 11, tam: 5.1e8, eliminato: h - 2e8, scade: h + 2.3e9 }, { id: 'x', nome: 'bozza.docx', p: '/bozza.docx', dir: false, tam: 1e7, eliminato: h - 9e7, scade: h + 2.5e9 }],
  bkVersoes: () => [{ id, data: h - 9e7, pastas: stato.backup.pastas, arquivos: 18234, total: 24e9 }], bkListar: (_i, p) => [{ nome: 'Fatture', caminho: `${p}/Fatture`, dir: true, data: h }, { nome: 'nota.pdf', caminho: `${p}/nota.pdf`, tam: 123456, data: h }],
};
let resto = '';
process.stdin.on('data', (d) => { const l = (resto + d).split('\n'); resto = l.pop(); for (const x of l) { const m = JSON.parse(x); if (m.m) invia({ id: m.id, ok: true, data: azioni[m.m] ? azioni[m.m](...m.a) ?? null : null }); } });
process.stdin.on('end', () => process.exit(0));
