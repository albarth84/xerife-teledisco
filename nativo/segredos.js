'use strict';
// config.json com os segredos cifrados pela chave que o app nativo guarda no sistema (Keychain / DPAPI).
// Na primeira vez lê os segredos da versão com Electron; eles ficam no arquivo como estavam, então dá para voltar.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SEGREDOS = ['apiHash', 'session', 'chaveCifra', 'backupSenha'];

/** safeStorage do Electron. Mac: senha do Keychain (AES-128-CBC). Windows: chave do "Local State" (AES-256-GCM). */
function abrirElectron(b64, antiga, plataforma = process.platform) {
  const b = Buffer.from(b64, 'base64');
  if (!antiga || b.subarray(0, 3).toString() !== 'v10') throw new Error('manca la chiave precedente');
  if (plataforma === 'darwin') {
    const d = crypto.createDecipheriv('aes-128-cbc', crypto.pbkdf2Sync(antiga, 'saltysalt', 1003, 16, 'sha1'), Buffer.alloc(16, ' '));
    return Buffer.concat([d.update(b.subarray(3)), d.final()]).toString('utf8');
  }
  const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(antiga, 'base64'), b.subarray(3, 15));
  d.setAuthTag(b.subarray(-16));
  return Buffer.concat([d.update(b.subarray(15, -16)), d.final()]).toString('utf8');
}

class Config {
  /**
   * @param {string} dir  pasta de dados
   * @param {string} chave  32 bytes em base64, guardados no sistema pelo app
   * @param {string} [antiga]  chave da versão com Electron
   */
  constructor(dir, { chave, antiga, log }) {
    this.dir = dir; this.arq = path.join(dir, 'config.json'); this.antiga = antiga; this.log = log || (() => {});
    this.chave = Buffer.from(chave || '', 'base64');
    if (this.chave.length !== 32) throw new Error('chiave non valida');
    this.naoLidos = {}; // o que não consegui decifrar volta para o arquivo como estava
    this.electron = {};
  }
  _cifrar(v) {
    const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', this.chave, iv);
    const d = Buffer.concat([c.update(v, 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), d]).toString('base64');
  }
  _abrir(e) {
    const b = Buffer.from(e, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', this.chave, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  }
  _abrirAntigo(e) {
    if (!e.startsWith('l1:')) return abrirElectron(e, this.antiga);
    const b = Buffer.from(e.slice(3), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', fs.readFileSync(path.join(this.dir, 'chave-local.bin')), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  }
  ler() {
    let raw = {};
    for (const f of [this.arq, this.arq + '.bak']) {
      try { raw = JSON.parse(fs.readFileSync(f, 'utf8')); break; } catch (e) { if (e.code !== 'ENOENT') this.log(`${path.basename(f)} illeggibile: ${e.message}`); }
    }
    const cfg = { ...raw };
    for (const k of SEGREDOS) {
      const novo = raw[k + 'Enc2'], velho = raw[k + 'Enc'];
      delete cfg[k + 'Enc2']; delete cfg[k + 'Enc'];
      if (velho) this.electron[k] = velho;
      for (const [e, abrir, onde] of [[novo, (x) => this._abrir(x), 'nuovo'], [velho, (x) => this._abrirAntigo(x), 'Electron']]) {
        if (!e || cfg[k]) continue;
        try { cfg[k] = abrir(e); this.log(`${k}: letto (${onde})`); } catch (err) { if (onde === 'nuovo') this.naoLidos[k] = e; this.log(`${k}: impossibile decifrare (${onde}): ${err.message}`); }
      }
    }
    return cfg;
  }
  /** O login pode ser recuperado da versão com Electron, se o app der a chave dela? */
  precisaChaveAntiga() {
    try { const r = JSON.parse(fs.readFileSync(this.arq, 'utf8')); return SEGREDOS.some((k) => r[k + 'Enc'] && !r[k + 'Enc'].startsWith('l1:')) && !SEGREDOS.some((k) => r[k + 'Enc2']); } catch { return false; }
  }
  salvar(cfg) {
    const out = { ...cfg };
    for (const k of SEGREDOS) {
      if (out[k]) { out[k + 'Enc2'] = this._cifrar(out[k]); delete this.naoLidos[k]; } else if (this.naoLidos[k]) out[k + 'Enc2'] = this.naoLidos[k];
      if (this.electron[k]) out[k + 'Enc'] = this.electron[k];
      delete out[k];
    }
    const txt = JSON.stringify(out, null, 2), tmp = this.arq + '.tmp';
    fs.writeFileSync(tmp, txt, { mode: 0o600 });
    fs.renameSync(tmp, this.arq);
    try { fs.writeFileSync(this.arq + '.bak', txt, { mode: 0o600 }); } catch {}
  }
}

module.exports = { Config, abrirElectron, SEGREDOS };
