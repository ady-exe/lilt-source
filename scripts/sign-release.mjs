// Signs dist/SHA256SUMS.txt with the Lilt release key and writes
// dist/SHA256SUMS.txt.sig. The private key is never stored in this repository.
//
// Usage: node scripts/sign-release.mjs
// Key path: LILT_RELEASE_KEY or ~/.lilt/release-signing-key.pem
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sumsPath = join(root, 'dist', 'SHA256SUMS.txt');
const sigPath = join(root, 'dist', 'SHA256SUMS.txt.sig');
const keyPath = process.env.LILT_RELEASE_KEY || join(homedir(), '.lilt', 'release-signing-key.pem');

if (!existsSync(sumsPath)) {
  console.error('dist/SHA256SUMS.txt is missing. Run npm run package first.');
  process.exit(1);
}
if (!existsSync(keyPath)) {
  console.error(`Release signing key not found at ${keyPath}. Set LILT_RELEASE_KEY or run node scripts/release-keygen.mjs.`);
  process.exit(1);
}

const privateKey = createPrivateKey(readFileSync(keyPath, 'utf8'));
if (privateKey.asymmetricKeyType !== 'ed25519') {
  console.error('The release signing key must be an Ed25519 private key.');
  process.exit(1);
}
const publicKey = createPublicKey(privateKey);
const publicDer = publicKey.export({ type: 'spki', format: 'der' });
const keyId = createHash('sha256').update(publicDer).digest('hex').slice(0, 16);
const embedded = readFileSync(join(root, 'src', 'updateSigningKey.ts'), 'utf8');
const embeddedId = /UPDATE_SIGNING_KEY_ID\s*=\s*'([0-9a-f]+)'/.exec(embedded)?.[1];
if (!embeddedId || embeddedId !== keyId) {
  console.error(`This key (${keyId}) does not match the key embedded in src/updateSigningKey.ts (${embeddedId ?? 'missing'}).`);
  process.exit(1);
}

const sums = readFileSync(sumsPath);
const sumsText = sums.toString('utf8');
const sumLines = sumsText.split(/\r?\n/).filter((line) => line.trim().length > 0);
if (sumLines.length === 0 || sumLines.some((line) => !/^[a-f0-9]{64}  [A-Za-z0-9._+-]+$/.test(line))) {
  console.error('dist/SHA256SUMS.txt does not look like a Lilt checksum file.');
  process.exit(1);
}
const signature = sign(null, sums, privateKey).toString('base64');
const manifest = {
  version: 1,
  algorithm: 'ed25519',
  keyId,
  file: 'SHA256SUMS.txt',
  signature,
};
writeFileSync(sigPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
console.log(`Signed dist/SHA256SUMS.txt with key ${keyId}.`);
console.log(`  dist/SHA256SUMS.txt.sig (${manifest.signature.length} base64 chars)`);
