'use strict';
// Cópia semanal dos backups do Proxmox (Telegram falso): node test/test-proxmox.js
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { IndexStore } = require('../src/index-store');
const { DriveServer } = require('../src/webdav');
const { aPodar, maisRecentes } = require('../src/proxmox');
const { CopiaProxmox } = require('../server/copia-proxmox');

const msgs = new Map();
let seq = 1, falharEm = null;
const storage = {
  novoEnvio({ nome }) { const ch = []; return { async escrever(b) { ch.push(Buffer.from(b)); }, async concluir() { if (falharEm && nome.includes(falharEm)) throw new Error('rede caiu'); const d = Buffer.concat(ch); msgs.set(seq, d); return { msgId: seq++, size: d.length }; }, cancelar() {} }; },
  async deleteMessages(ids) { for (const i of ids) msgs.delete(i); },
  async *readRange(pt, s, e) { yield msgs.get(pt.msgId).subarray(s, e + 1); },
};
const b = (tipo, id, dia, ext) => `vzdump-${tipo}-${id}-2026_12_${dia}-02_00_00.${ext}`;

(async () => {
  assert.deepStrictEqual(maisRecentes([b('qemu', 1, 20, 'vma.zst'), b('qemu', 1, 21, 'vma.zst'), b('qemu', 1, 22, 'vma.dat'), b('qemu', 1, 22, 'log'), b('lxc', 2, 19, 'tar.zst'), 'x.iso']), [b('lxc', 2, 19, 'tar.zst'), b('qemu', 1, 21, 'vma.zst')], 'ignora backup ainda em gravação');
  // um backup que falhou (só .log) não conta entre os mantidos
  assert.deepStrictEqual(aPodar([b('qemu', 1, 19, 'vma.zst'), b('qemu', 1, 19, 'vma.zst.notes'), b('qemu', 1, 20, 'vma.zst'), b('qemu', 1, 21, 'log'), b('qemu', 1, 22, 'vma.zst'), 'meu.txt'], 2), [b('qemu', 1, 19, 'vma.zst'), b('qemu', 1, 19, 'vma.zst.notes')]);
  console.log('OK: quais enviar e quais apagar');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tdisk-pve-'));
  const dump = path.join(tmp, 'dump'); fs.mkdirSync(dump);
  const index = new IndexStore(path.join(tmp, 'i.json'));
  const server = new DriveServer({ index, storage, token: 'tok', log: () => {} });
  server.carenciaApagar = 0;
  await server.listen(0);
  let estado = {}; const avisos = [];
  const c = new CopiaProxmox({ engine: { index, server, token: 'tok' }, origem: dump, destino: '/Proxmox/pxmx', manter: 2, dias: [0], hora: 6, lerEstado: () => estado, salvarEstado: (e) => { estado = e; }, avisar: (m) => { avisos.push(m); } });
  const grava = (n, tam) => { const d = crypto.randomBytes(tam); fs.writeFileSync(path.join(dump, n), d); return d; };

  const v1 = grava(b('qemu', 101, 20, 'vma.zst'), 3e6); grava(b('qemu', 101, 20, 'vma.zst.notes'), 20); grava(b('lxc', 100, 20, 'tar.zst'), 1e6);
  falharEm = 'qemu';
  let r = await c.copiar();
  assert.strictEqual(r.falhas.length, 1); assert.ok(!estado.ultima); assert.strictEqual(avisos.length, 1);
  assert.ok(index.get(`/Proxmox/pxmx/${b('lxc', 100, 20, 'tar.zst')}`), 'a falha de um não para os outros');
  assert.strictEqual(c.devida(), false, 'espera 1 h para tentar de novo');
  assert.strictEqual(c.devida(new Date(Date.now() + 3700e3)), true);
  falharEm = null;
  r = await c.copiar();
  assert.strictEqual(r.falhas.length, 0); assert.strictEqual(r.enviados, 1, 'só envia o que faltava');
  assert.strictEqual(c.devida(new Date(Date.now() + 3700e3)), false);
  const lido = Buffer.from(await (await fetch(`http://127.0.0.1:${server.port}/Proxmox/pxmx/${b('qemu', 101, 20, 'vma.zst')}`, { headers: { Authorization: `Basic ${Buffer.from('x:tok').toString('base64')}` } })).arrayBuffer());
  assert.ok(lido.equals(v1), 'o backup baixado é idêntico');
  assert.strictEqual((await fetch(`http://127.0.0.1:${server.port}/`, { headers: { Authorization: 'Bearer nao' } })).status, 401);
  console.log('OK: falha avisa e tenta de novo; o backup volta idêntico');

  for (const d of [21, 22]) { grava(b('qemu', 101, d, 'vma.zst'), 1000); await c.copiar(); }
  assert.deepStrictEqual(index.list('/Proxmox/pxmx').map((n) => path.basename(n.path)).sort(), [b('lxc', 100, 20, 'tar.zst'), b('qemu', 101, 21, 'vma.zst'), b('qemu', 101, 22, 'vma.zst')]);
  assert.strictEqual(msgs.size, 3, 'os antigos somem do Telegram');
  // horário: domingo 6 h
  assert.strictEqual(new Date(c._marcado(new Date(2026, 11, 23, 10))).toDateString(), new Date(2026, 11, 20).toDateString());
  assert.strictEqual(new Date(c._marcado(new Date(2026, 11, 20, 5))).toDateString(), new Date(2026, 11, 13).toDateString());
  // todos os dias às 6 h; e uma cópia que passou do horário seguinte não conta como feita para ele
  c.dias = [0, 1, 2, 3, 4, 5, 6];
  assert.strictEqual(c._marcado(new Date(2026, 11, 23, 10)), new Date(2026, 11, 23, 6).getTime());
  assert.strictEqual(c._marcado(new Date(2026, 11, 23, 10), 1), new Date(2026, 11, 24, 6).getTime());
  estado = { ultimaInicio: new Date(2026, 11, 22, 23).getTime(), ultima: new Date(2026, 11, 23, 8).getTime() };
  assert.strictEqual(c.devida(new Date(2026, 11, 23, 9)), true);
  c.dias = [3]; // quarta
  assert.strictEqual(c._marcado(new Date(2026, 11, 23, 6), 1), new Date(2026, 11, 30, 6).getTime());
  console.log('OK: limpeza e programação\nTUDO OK');
  await server.close(); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(0);
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
