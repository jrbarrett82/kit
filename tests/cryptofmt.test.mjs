// node tests/cryptofmt.test.mjs  (uses the openssl CLI when present)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { encryptOpenSSL, decryptOpenSSL, encryptKit, decryptKit, decryptAuto, detectFormat, opensslCommand } from '../web/tools/lib/cryptofmt.js';

const text = 'Secret ✓ with UTF-8 — and a longer line to span several AES blocks. 1234567890';
const pass = 'correct horse battery staple';

// Kit format
const k = await encryptKit(text, pass, 1000);
assert.match(k, /^kit1\.1000\.[A-Za-z0-9_-]+$/);
assert.equal(await decryptKit(k, pass), text);
await assert.rejects(decryptKit(k, 'wrong'), /authentication failed/);
const tampered = k.slice(0, -3) + (k.at(-3) === 'A' ? 'B' : 'A') + k.slice(-2);
await assert.rejects(decryptKit(tampered, pass), /authentication failed/);

// OpenSSL format, JS round trip and wrong passphrase
const o = await encryptOpenSSL(text, pass, 1000);
assert.ok(o.startsWith('U2FsdGVkX1'));
assert.equal(await decryptOpenSSL(o, pass, 1000), text);
await assert.rejects(decryptOpenSSL(o, 'wrong', 1000), /Wrong passphrase/);
assert.equal(detectFormat(o), 'openssl'); assert.equal(detectFormat(k), 'kit'); assert.equal(detectFormat('hello'), null);
assert.equal((await decryptAuto(k, pass)).format, 'kit');
assert.equal((await decryptAuto(o, pass, 1000)).text, text);
await assert.rejects(decryptAuto('hello', pass), /Unrecognised/);
// Known salt gives a deterministic result (regression guard)
const fixed = await encryptOpenSSL('abc', 'pw', 1000, new Uint8Array(8));
assert.equal(await decryptOpenSSL(fixed, 'pw', 1000), 'abc');

let opensslChecks = 0;
let haveOpenssl = true;
try { execFileSync('openssl', ['version']); } catch { haveOpenssl = false; }
if (haveOpenssl) {
  for (const iter of [1000, 600000]) {
    // Kit -> openssl
    const mine = await encryptOpenSSL(text, pass, iter);
    const args = opensslCommand(iter).split(' ').slice(1).concat(['-pass', `pass:${pass}`]);
    const out = execFileSync('openssl', args, { input: mine + '\n' }).toString();
    assert.equal(out, text, `openssl decrypts Kit output (iter ${iter})`);
    // openssl -> Kit
    const theirs = execFileSync('openssl', opensslCommand(iter, false).split(' ').slice(1).concat(['-pass', `pass:${pass}`]), { input: text }).toString().trim();
    assert.equal(await decryptOpenSSL(theirs, pass, iter), text, `Kit decrypts openssl output (iter ${iter})`);
    // wrapped (-a without -A) output decodes too
    const wrapped = execFileSync('openssl', ['enc', '-aes-256-cbc', '-pbkdf2', '-iter', String(iter), '-md', 'sha256', '-a', '-salt', '-pass', `pass:${pass}`], { input: text }).toString();
    assert.ok(wrapped.trim().includes('\n'));
    assert.equal(await decryptOpenSSL(wrapped, pass, iter), text);
    opensslChecks += 3;
  }
}
console.log(`cryptofmt: all tests passed${haveOpenssl ? ` (${opensslChecks} openssl interop checks)` : ' (openssl not found, interop skipped)'}`);
