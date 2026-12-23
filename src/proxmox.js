'use strict';
// Backups do Proxmox (vzdump) na unidade: o hook do Proxmox envia cada backup para /Proxmox/<nó> e, no fim do
// job, pede ao T-Disk Server para manter só os N mais recentes de cada VM/contêiner.
// Nomes do vzdump: vzdump-qemu-100-2026_12_23-01_00_02.vma.zst (+ .log, .vma.zst.notes), vzdump-lxc-101-....tar.zst
const NOME = /^vzdump-(qemu|lxc|openvz)-(\d+)-(\d{4}_\d\d_\d\d-\d\d_\d\d_\d\d)\./;

const ehArquivo = (nome) => !/\.(log|notes)$/.test(nome); // o backup em si (não o log/notas dele)

/**
 * Quais arquivos apagar para ficar com os 'manter' backups mais recentes de cada VM/contêiner.
 * Só conta backup que tem o arquivo (um job que falhou deixa só o .log e não pode tirar o lugar de um bom).
 * O .log e o .notes vão embora junto com o backup; os mais novos que o último backup mantido ficam.
 */
function aPodar(nomes, manter) {
  const n = Math.max(1, Math.floor(Number(manter) || 0));
  const porMaquina = new Map(); // "qemu-100" -> [{nome, data}]
  for (const nome of nomes) {
    const m = NOME.exec(nome);
    if (!m) continue;
    const k = `${m[1]}-${m[2]}`;
    if (!porMaquina.has(k)) porMaquina.set(k, []);
    porMaquina.get(k).push({ nome, data: m[3] });
  }
  const apagar = [];
  for (const itens of porMaquina.values()) {
    // a data no nome (AAAA_MM_DD-hh_mm_ss) ordena como texto
    const backups = [...new Set(itens.filter((x) => ehArquivo(x.nome)).map((x) => x.data))].sort().reverse();
    if (backups.length <= n) continue;
    const limite = backups[n - 1]; // o mais antigo que fica
    for (const x of itens) if (x.data < limite) apagar.push(x.nome);
  }
  return apagar.sort();
}

module.exports = { aPodar, NOME };
