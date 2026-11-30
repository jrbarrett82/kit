// node tests/sshkey.test.mjs  (verifies against ssh-keygen and openssl when present)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blowfishEncryptBlock, bcryptPbkdf } from '../web/tools/lib/bcrypt-pbkdf.js';
import { KINDS, generate, exportPair, parseOpensshPrivate } from '../web/tools/lib/sshkey.js';

const hex = a => a.map(x => x.toString(16).padStart(8, '0')).join('');
// Blowfish (Schneier's published vectors)
assert.equal(hex(blowfishEncryptBlock(new Uint8Array(8), 0, 0)), '4ef997456198dd78');
assert.equal(hex(blowfishEncryptBlock(new Uint8Array(8).fill(255), 0xffffffff, 0xffffffff)), '51866fd5b85ecb8a');
assert.equal(hex(blowfishEncryptBlock(Uint8Array.from([0x30, 0, 0, 0, 0, 0, 0, 0]), 0x10000000, 1)), '7d856f9a613063f2');
await assert.rejects(bcryptPbkdf(new Uint8Array(0), new Uint8Array(16), 48, 16), /bad parameters/);

const has = cmd => { try { execFileSync(cmd, cmd === 'ssh-keygen' ? ['-?'] : ['version'], { stdio: 'ignore' }); return true; } catch (e) { return e.status != null && cmd === 'ssh-keygen'; } };
const SSH = has('ssh-keygen'), OSSL = has('openssl');
const dir = mkdtempSync(join(process.env.KIT_TMP || tmpdir(), 'kit-sshkey-'));
const run = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const put = (name, text) => { const p = join(dir, name); writeFileSync(p, text); chmodSync(p, 0o600); return p; };
let checks = 0;

try {
  // 1. bcrypt_pbkdf known vector: a key ssh-keygen encrypted, decrypted by our code.
  if (SSH) {
    for (const t of ['ed25519', 'rsa']) {
      const f = join(dir, `ref_${t}`);
      run('ssh-keygen', ['-q', '-t', t, ...(t === 'rsa' ? ['-b', '2048'] : []), '-N', 'pa55 word', '-a', '16', '-C', 'ref', '-f', f]);
      const parsed = await parseOpensshPrivate(readFileSync(f, 'utf8'), 'pa55 word');
      assert.equal(parsed.kdf, 'bcrypt'); assert.equal(parsed.rounds, 16);
      const pubFile = readFileSync(`${f}.pub`, 'utf8').split(' ');
      assert.equal(Buffer.from(parsed.pub).toString('base64'), pubFile[1], `ssh-keygen ${t} key decrypts with our bcrypt_pbkdf`);
      await assert.rejects(parseOpensshPrivate(readFileSync(f, 'utf8'), 'nope'), /Wrong passphrase/);
      checks += 2;
    }
  }

  // 2. Every key type, plain and passphrase-protected.
  for (const kind of Object.keys(KINDS)) {
    if (kind === 'rsa-4096' || kind === 'rsa-3072') continue; // same code path as 2048; keeps the test fast
    const pair = await generate(kind);
    for (const pass of ['', 'kit pass']) {
      const out = await exportPair(kind, pair, { comment: 'test@kit', passphrase: pass, iterations: 2048 });
      const [type, b64pub, comment] = out.publicLine.trim().split(' ');
      assert.equal(type, KINDS[kind].ssh); assert.equal(comment, 'test@kit');
      assert.equal(out.encrypted, !!pass);
      assert.match(out.openssh, /^-----BEGIN OPENSSH PRIVATE KEY-----\n/);
      assert.match(out.pkcs8Pem, pass ? /^-----BEGIN ENCRYPTED PRIVATE KEY-----/ : /^-----BEGIN PRIVATE KEY-----/);
      // our own parser round-trips it
      const back = await parseOpensshPrivate(out.openssh, pass);
      assert.equal(Buffer.from(back.pub).toString('base64'), b64pub);
      if (!SSH) continue;
      const tag = `${kind}${pass ? '_enc' : ''}`;
      const priv = put(tag, out.openssh), pubF = put(`${tag}.pub`, out.publicLine), p8 = put(`${tag}.p8.pem`, out.pkcs8Pem);
      const pw = ['-P', pass];
      // ssh-keygen -y rebuilds the same public key from our OpenSSH private key ...
      const y = run('ssh-keygen', ['-y', ...pw, '-f', priv]).trim().split(' ');
      assert.equal(y[1], b64pub, `ssh-keygen -y matches (${tag})`);
      // ... and from our PKCS#8 PEM
      const y8 = run('ssh-keygen', ['-y', ...pw, '-f', p8]).trim().split(' ');
      assert.equal(y8[1], b64pub, `ssh-keygen -y on PKCS#8 matches (${tag})`);
      // fingerprint
      const l = run('ssh-keygen', ['-l', '-E', 'sha256', '-f', pubF]);
      assert.ok(l.includes(out.fingerprint), `fingerprint ${out.fingerprint} vs ${l}`);
      checks += 3;
      if (OSSL) {
        run('openssl', ['pkey', '-in', p8, '-passin', `pass:${pass || 'unused'}`, '-noout']);
        const spki = run('openssl', ['pkey', '-in', p8, '-passin', `pass:${pass || 'unused'}`, '-pubout']);
        assert.equal(spki, out.spkiPem, `openssl derives the same SPKI (${tag})`);
        if (pass) assert.throws(() => run('openssl', ['pkey', '-in', p8, '-passin', 'pass:wrong', '-noout']));
        checks += 2;
      }
    }
  }
  // 3. One big RSA key through ssh-keygen too (different modulus sizes exercise mpint padding).
  if (SSH) {
    const out = await exportPair('rsa-4096', await generate('rsa-4096'), { comment: 'big' });
    const y = run('ssh-keygen', ['-y', '-f', put('rsa4096', out.openssh)]).trim().split(' ');
    assert.equal(y[1], out.publicLine.split(' ')[1]);
    checks++;
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`sshkey: all tests passed (${checks} checks against ${[SSH && 'ssh-keygen', OSSL && 'openssl'].filter(Boolean).join(' + ') || 'nothing external'})`);
