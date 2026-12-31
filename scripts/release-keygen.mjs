// Creates a new Ed25519 key for signing Lilt release checksums.
// The private key is written outside the source tree and never committed.
//
// Usage: node scripts/release-keygen.mjs [--out <path>] [--force]
import { createHash, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const outIndex = process.argv.indexOf('--out');
const keyPath =
  (outIndex !== -1 ? process.argv[outIndex + 1] : '') ||
  process.env.LILT_RELEASE_KEY ||
  join(homedir(), '.lilt', 'release-signing-key.pem');
const force = process.argv.includes('--force');
if (existsSync(keyPath) && !force) {
  console.error(`Refusing to overwrite ${keyPath}. Pass --force only if you mean to replace the release key.`);
  process.exit(1);
}
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const publicPem = publicKey.export({ type: 'spki', format: 'pem' });
const publicDer = publicKey.export({ type: 'spki', format: 'der' });
const keyId = createHash('sha256').update(publicDer).digest('hex').slice(0, 16);
mkdirSync(dirname(resolve(keyPath)), { recursive: true, mode: 0o700 });
writeFileSync(keyPath, privatePem, { mode: 0o600, flag: force ? 'w' : 'wx' });
console.log(`Created release signing key ${keyId} at ${resolve(keyPath)}.`);
console.log('Back it up somewhere safe; losing it means future releases cannot be verified by this key.');
console.log('');
console.log('Replace the constants in src/updateSigningKey.ts with:');
console.log(`export const UPDATE_SIGNING_KEY_ID = '${keyId}';`);
console.log('export const UPDATE_SIGNING_PUBLIC_KEY = `' + publicPem.trimEnd());
console.log('`;');
