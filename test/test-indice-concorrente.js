'use strict';
// Dois computadores salvando o índice quase ao mesmo tempo não podem apagar os arquivos um do outro.
// Uso: node test/test-indice-concorrente.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { Engine } = require('../src/engine');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tdisk-concorrente-'));
const e = new Engine({ dataDir: dir, rclonePath: '/nao/existe', config: {}, log: () => {} });
const parte = (id) => ({ msgId: id, size: 10 });

// Windows: criou X e salvou o índice (mensagem 83) — a base dele agora tem X
e.index.mkdirp('/Pasta');
e.index.putFile('/Pasta/antigo.txt', { size: 10, parts: [parte(1)] });
e.index.putFile('/Pasta/X.txt', { size: 10, parts: [parte(2)] });
const salvo83 = e.index.toJSON();
salvo83.baseId = 82;
e._gravarBase(salvo83);
e.config.lastBackupMsgId = 83;

// Mac: salvou a mensagem 84 sem ter visto a 83 (partiu da 82): não tem X
const mac84 = JSON.parse(JSON.stringify(salvo83));
mac84.nodes = mac84.nodes.filter((n) => n.path !== '/Pasta/X.txt');
mac84.baseId = 82;
e._aplicarRemoto({ msgId: 84, data: mac84 });
assert.ok(e.index.get('/Pasta/X.txt'), 'X sumiu: o índice do Mac não tinha visto X, não é uma exclusão');
assert.ok(e.index.get('/Pasta/antigo.txt'));
console.log('OK: índices salvos ao mesmo tempo não apagam arquivos');

// Agora o Mac viu a 84 do jeito juntado e apagou "antigo.txt" de verdade (índice 85 parte da 84)
const base84 = e.index.toJSON(); // o que este computador conhece da 84 depois de juntar
const mac85 = JSON.parse(JSON.stringify(base84));
mac85.nodes = mac85.nodes.filter((n) => n.path !== '/Pasta/antigo.txt');
mac85.baseId = 84;
e._gravarBase(base84);
e._aplicarRemoto({ msgId: 85, data: mac85 });
assert.ok(!e.index.get('/Pasta/antigo.txt'), 'exclusão feita no outro computador não foi aplicada');
assert.ok(e.index.get('/Pasta/X.txt'), 'X sumiu junto com a exclusão do outro arquivo');
console.log('OK: exclusão de verdade no outro computador continua valendo');

// Índice antigo (sem baseId, versões anteriores): nunca apaga nada
const velho = JSON.parse(JSON.stringify(e.index.toJSON()));
velho.nodes = velho.nodes.filter((n) => n.path !== '/Pasta/X.txt');
delete velho.baseId;
e._aplicarRemoto({ msgId: 86, data: velho });
assert.ok(e.index.get('/Pasta/X.txt'), 'índice sem baseId apagou um arquivo');
console.log('OK: índice de versão antiga não apaga arquivos');

console.log('\nTUDO OK');
process.exit(0);
