'use strict';
// Testa a sincronização sem Telegram: importação organizada por pastas, não duplicar,
// não apagar mensagens de outras conversas e a mesclagem do índice entre 2 computadores.
const assert = require('assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { IndexStore } = require('../src/index-store');
const { importarConversas, mesclarIndices, categoria, nomeSeguro } = require('../src/sync');
const { DriveServer } = require('../src/webdav');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tdsync-'));

// mensagens falsas da conversa "Messaggi salvati"
const msgs = [
  { id: 10, date: 1700000000, info: { name: 'foto_1.jpg', size: 1000, mime: 'image/jpeg', thumb: 'y' } },
  { id: 11, date: 1700000100, info: { name: 'App Legal.apk', size: 5000, mime: 'application/vnd.android.package-archive' } },
  { id: 12, date: 1700000200, info: { name: 'contrato.pdf', size: 300, mime: 'application/pdf' } },
  { id: 13, date: 1700000300, info: null }, // figurinha
  { id: 14, date: 1700000400, info: { name: 'contrato.pdf', size: 301, mime: 'application/pdf' } }, // mesmo nome
  { id: 15, date: 1700000500, info: { name: 'filme:parte 1?.mkv', size: 9000, mime: 'video/x-matroska' } },
];
const tg = {
  async *varrerMidia(ref, minId) { for (const m of msgs) if (m.id > minId) yield { msg: { id: m.id, date: m.date }, info: m.info }; },
};

(async () => {
  // categorias
  assert.strictEqual(categoria('a.EXE'), 'Programmi');
  assert.strictEqual(categoria('x', 'video/mp4'), 'Video');
  assert.strictEqual(categoria('x.rar'), 'Archivi');
  assert.strictEqual(categoria('x.qqq'), 'Altro');
  assert.strictEqual(nomeSeguro('a:b?c.'), 'a_b_c');

  const index = new IndexStore(path.join(tmp, 'i.json'));
  const chat = { key: 'self', title: 'Messaggi salvati', kind: 'salvas', ref: { type: 'self' }, on: true };
  index.meta.sync = { chats: { self: chat } };
  const n1 = await importarConversas(tg, index, [chat]);
  assert.strictEqual(n1, 5, 'deveria importar 5 arquivos');
  const raiz = '/Telegram/Messaggi salvati';
  assert.ok(index.get(raiz + '/Foto/foto_1.jpg'));
  assert.ok(index.get(raiz + '/Programmi/App Legal.apk'));
  assert.ok(index.get(raiz + '/Documenti/contrato.pdf'));
  assert.ok(index.get(raiz + '/Documenti/contrato (2).pdf'), 'nome repetido vira (2)');
  assert.ok(index.get(raiz + '/Video/filme_parte 1_.mkv'), 'nome inválido no Windows corrigido');
  assert.strictEqual(chat.lastId, 15);
  const foto = index.get(raiz + '/Foto/foto_1.jpg');
  assert.deepStrictEqual(foto.parts[0], { msgId: 10, size: 1000, chat: { type: 'self' }, thumb: 'y' });
  assert.strictEqual(foto.mtime, 1700000000 * 1000, 'data do arquivo = data da mensagem');
  console.log('OK: importa e organiza por pastas');

  // de novo: nada duplicado; mesmo apagando lastId (varre tudo), reconhece o que já veio
  chat.lastId = 0;
  index.move(raiz + '/Programmi/App Legal.apk', '/App renomeado.apk');
  const n2 = await importarConversas(tg, index, [chat]);
  assert.strictEqual(n2, 0, 'não pode duplicar (nem o que foi movido/renomeado)');
  msgs.push({ id: 20, date: 1700001000, info: { name: 'novo.zip', size: 10, mime: 'application/zip' } });
  const n3 = await importarConversas(tg, index, [chat]);
  assert.strictEqual(n3, 1);
  assert.ok(index.get(raiz + '/Archivi/novo.zip'));
  console.log('OK: sincronização incremental sem duplicar');

  // apagar arquivo importado NÃO apaga mensagem da conversa original; do canal sim
  const apagadas = [];
  const srv = new DriveServer({ index, storage: { deleteMessages: async (ids) => apagadas.push(...ids) }, tmpDir: tmp, token: 'x', log: () => {} });
  index.putFile('/meu.txt', { size: 3, parts: [{ msgId: 999, size: 3 }] });
  await srv._deleteOrphans(index.remove(raiz + '/Foto/foto_1.jpg'));
  await srv._deleteOrphans(index.remove('/meu.txt'));
  assert.deepStrictEqual(apagadas, [999], 'só a mensagem do canal do TeleDisco pode ser apagada');
  console.log('OK: apagar na unidade não apaga a mensagem original');

  // mesclagem entre 2 computadores
  const mk = (nodes, meta) => ({ rev: 1, nodes: [{ path: '/', type: 'dir' }, ...nodes], meta: meta || {} });
  const f = (p, id, mtime = 1) => ({ path: p, type: 'file', size: 1, parts: [{ msgId: id, size: 1 }], mtime });
  const base = mk([f('/a.txt', 1), f('/b.txt', 2), f('/c.txt', 3), { path: '/P', type: 'dir' }]);
  const local = mk([f('/a.txt', 1), f('/c.txt', 33, 5), { path: '/P', type: 'dir' }, f('/P/local.txt', 4)]); // apagou b, mudou c
  const remoto = mk([f('/a.txt', 1), f('/b.txt', 2), f('/c.txt', 3), f('/remoto.txt', 5)], { sync: { chats: { self: { on: true, lastId: 50, at: 2 } } } }); // apagou P, criou remoto
  const { json, igualAoRemoto } = mesclarIndices(base, local, remoto);
  const paths = json.nodes.map((n) => n.path).sort();
  assert.deepStrictEqual(paths, ['/P/local.txt', '/a.txt', '/c.txt', '/remoto.txt']);
  assert.strictEqual(json.nodes.find((n) => n.path === '/c.txt').parts[0].msgId, 33, 'mudança local mantida');
  assert.strictEqual(json.meta.sync.chats.self.lastId, 50);
  assert.strictEqual(igualAoRemoto, false);
  const idx2 = new IndexStore(path.join(tmp, 'j.json'));
  idx2.fromJSON(json);
  assert.ok(idx2.get('/P/local.txt'), 'pasta recriada para o arquivo novo');
  const r2 = mesclarIndices(remoto, remoto, remoto);
  assert.strictEqual(r2.igualAoRemoto, true);
  console.log('OK: mesclagem entre computadores');

  // cestino: ripristinato su un computer non torna dall'altro; eliminati da entrambi si sommano
  const v = (q) => ({ p: '/x', s: 1, parts: [], q }), con = (cestino) => ({ rev: 1, conosce: ['cestino'], nodes: [], meta: { cestino } });
  const mc = mesclarIndices(con({ a: v(1), b: v(2) }), con({ b: v(2), c: v(3) }), con({ a: v(1), b: v(2), d: v(4) }));
  assert.deepStrictEqual(Object.keys(mc.json.meta.cestino).sort(), ['b', 'c', 'd']); assert.strictEqual(mc.igualAoRemoto, false);
  const vecchia = { rev: 5, nodes: [], meta: { cestino: {} } }; // versione che non conosce il cestino
  const mv = mesclarIndices(con({ a: v(1) }), con({ a: v(1), b: v(2) }), vecchia); assert.deepStrictEqual(Object.keys(mv.json.meta.cestino).sort(), ['a', 'b']); assert.strictEqual(mv.igualAoRemoto, false);
  assert.deepStrictEqual(Object.keys(mesclarIndices(vecchia, con({}), con({ a: v(1) })).json.meta.cestino), ['a'], 'e poi le versioni nuove si riallineano');
  // cartella eliminata, o in attesa di Telegram: l'altro computer non può rimettere i suoi file nel cestino
  const file = { x: { p: '/TM/a', s: 1, parts: [{ msgId: 8, size: 1, chat: { id: '77' } }], q: 1 }, y: { p: '/Altro/b', s: 1, parts: [{ msgId: 9, size: 1, chat: { id: '77' } }], q: 1 }, z: { p: '/TM/c', s: 1, parts: [{ msgId: 3, size: 1 }], q: 1 } };
  const tm = (stato, cestino) => { const j = con(cestino); j.meta.pastas = { '/tm': { path: '/TM', title: 'TM', ref: { id: '77' }, off: true, ...stato } }; return j; };
  const resta = (stato) => Object.keys(mesclarIndices(tm({ at: 1 }, {}), tm({ at: 2, ...stato }, {}), tm({ at: 1 }, file)).json.meta.cestino).sort();
  assert.deepStrictEqual(resta({ elimina: true }), ['y', 'z']); assert.deepStrictEqual(resta({ apagado: true }), ['z']); assert.deepStrictEqual(resta({}), ['x', 'y', 'z']);
  assert.deepStrictEqual(resta({ off: false }), ['x', 'y', 'z'], 'ripristinata: i file restano');
  console.log('OK: cestino condiviso tra i computer');

  // os dois computadores precisam chegar ao mesmo índice, senão reenviam um para o outro sem parar:
  // chats com o mesmo "at" e "sinc" diferente, pastas em outra ordem, arquivo mudado nos dois com o mesmo mtime
  const canal = (id, p) => ({ ref: { id, hash: '1' }, path: p, at: 5, lastId: 1 });
  const lado = (sinc, ordem, size) => ({
    rev: 10,
    nodes: [{ path: '/x.txt', type: 'file', size, mtime: 7, parts: [{ msgId: size }] }],
    meta: { sync: { chats: { self: { title: 'S', at: 3, sinc, lastId: 9 } } }, pastas: Object.fromEntries(ordem.map((p, i) => [p, canal(100 + i, p)])) },
  });
  const pc1 = lado(111, ['/a', '/b'], 1), pc2 = lado(222, ['/b', '/a'], 2);
  pc2.meta.pastas = { '/b': canal(101, '/b'), '/a': canal(100, '/a') };
  const em1 = mesclarIndices(null, pc1, pc2).json, em2 = mesclarIndices(null, pc2, pc1).json;
  assert.strictEqual(mesclarIndices(null, em1, em2).igualAoRemoto, true, 'os dois lados chegam ao mesmo índice');
  assert.strictEqual(mesclarIndices(null, em2, em1).igualAoRemoto, true, 'os dois lados chegam ao mesmo índice');
  console.log('OK: os dois computadores convergem (sem reenviar o índice sem parar)');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('TUDO OK');
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
