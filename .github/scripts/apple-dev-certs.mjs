/**
 * Revokes the Apple Development certificate an iOS release build creates (owner 2026-12-08). Xcode's automatic
 * signing on a fresh runner makes a new development certificate every time, and Apple stops at a few: build 47 failed
 * with "Your account has reached the maximum number of certificates".
 *
 *   node apple-dev-certs.mjs snapshot <file>   before the build: the development certificates there already
 *   node apple-dev-certs.mjs revoke-new <file> after it: revokes only those not in <file>
 *
 * Uses the App Store Connect API key the build already has (ASC_KEY_ID, ASC_ISSUER_ID, the .p8 under
 * ~/.appstoreconnect). Distribution certificates are never listed or touched. This repo's logs are public: only counts
 * are printed, never ids, names or tokens.
 */
import { createPrivateKey, sign } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';

const { ASC_KEY_ID, ASC_ISSUER_ID } = process.env;
const API = 'https://api.appstoreconnect.apple.com';

/** A 10-minute App Store Connect token (ES256 JWT). */
export function ascToken(keyPem, keyId, issuerId, nowSec = Math.floor(Date.now() / 1000)) {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const data = `${part({ alg: 'ES256', kid: keyId, typ: 'JWT' })}.${part({ iss: issuerId, iat: nowSec, exp: nowSec + 600, aud: 'appstoreconnect-v1' })}`;
  const sig = sign('sha256', Buffer.from(data), { key: createPrivateKey(keyPem), dsaEncoding: 'ieee-p1363' });
  return `${data}.${sig.toString('base64url')}`;
}

function token() {
  const pem = readFileSync(`${homedir()}/.appstoreconnect/private_keys/AuthKey_${ASC_KEY_ID}.p8`, 'utf8');
  return ascToken(pem, ASC_KEY_ID, ASC_ISSUER_ID);
}

async function call(method, url) {
  const res = await fetch(url.startsWith('http') ? url : `${API}${url}`, { method, headers: { Authorization: `Bearer ${token()}` } });
  if (!res.ok) throw new Error(`${method} certificates: HTTP ${res.status}`);
  return res.status === 204 ? null : res.json();
}

/** The ids of every development certificate on the team. */
async function developmentCertificates() {
  const ids = [];
  let next = '/v1/certificates?filter[certificateType]=DEVELOPMENT,IOS_DEVELOPMENT&fields[certificates]=certificateType&limit=200';
  while (next) {
    const page = await call('GET', next);
    ids.push(...page.data.map((c) => c.id));
    next = page.links?.next;
  }
  return ids;
}

async function main() {
  const [command, file] = process.argv.slice(2);
  if (command === 'snapshot' && file) {
    const ids = await developmentCertificates();
    writeFileSync(file, JSON.stringify(ids));
    console.log(`Development certificates before the build: ${ids.length}`);
  } else if (command === 'revoke-new' && file) {
    // No snapshot (it failed, or the build stopped first): revoke nothing rather than guess.
    if (!existsSync(file)) return console.log('No snapshot: nothing revoked');
    const before = new Set(JSON.parse(readFileSync(file, 'utf8')));
    const created = (await developmentCertificates()).filter((id) => !before.has(id));
    for (const id of created) await call('DELETE', `/v1/certificates/${id}`);
    console.log(`Revoked the ${created.length} development certificate(s) this build created`);
  } else {
    console.error('usage: apple-dev-certs.mjs snapshot|revoke-new <file>');
    process.exit(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
