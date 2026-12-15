#!/usr/bin/env node
// Makes the three dashboard passwords and the DASHBOARD_KEYS value for Netlify.
//
//   node scripts/make-dashboard-passwords.mjs <out-dir>          # all three new
//   node scripts/make-dashboard-passwords.mjs <out-dir> design   # change one (e.g. designer left)
//
// Writes (keep <out-dir> outside the repo; never commit these):
//   <out-dir>/passwords.private.md  the passwords to hand out
//   <out-dir>/dashboard-keys.json   paste as DASHBOARD_KEYS on Netlify (hashes only)
// A changed password stops working once the new DASHBOARD_KEYS is deployed; everyone using
// it sees the password box again.
import { createHash, randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const GROUPS = {
  team: { name: 'Team', who: 'Diogo, Wiz, John, Daniel, Daniela: every page' },
  design: { name: 'Designer', who: 'the designer: /dashboard/design' },
  fulfill: { name: 'Allegra', who: 'print shop: /dashboard/fulfill' },
};
// No 0/o/1/l/i: easy to read out and type. 4 groups of 5 = ~100 bits of randomness.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const makePassword = () =>
  Array.from({ length: 4 }, () =>
    Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')
  ).join('-');
const hash = (pw) => createHash('sha256').update(pw.trim().toLowerCase()).digest('hex');

const [outDir, ...only] = process.argv.slice(2);
if (!outDir || only.some((r) => !GROUPS[r])) {
  console.error(`usage: node scripts/make-dashboard-passwords.mjs <out-dir> [${Object.keys(GROUPS).join('|')} ...]`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true, mode: 0o700 });
const keysFile = join(outDir, 'dashboard-keys.json');
const pwFile = join(outDir, 'passwords.private.md');
const hashes = only.length && existsSync(keysFile) ? JSON.parse(readFileSync(keysFile, 'utf8')) : {};
const passwords = only.length && existsSync(pwFile) ? parse(readFileSync(pwFile, 'utf8')) : {};

for (const [role, g] of Object.entries(GROUPS)) {
  if (only.length && !only.includes(role)) continue;
  for (const [h, v] of Object.entries(hashes)) if (v.role === role) delete hashes[h];
  const pw = makePassword();
  hashes[hash(pw)] = { role, name: g.name };
  passwords[role] = pw;
}

writeFileSync(keysFile, JSON.stringify(hashes) + '\n', { mode: 0o600 });
writeFileSync(
  pwFile,
  '# Gifting dashboard passwords (private)\n\nSite: https://giftingworkflow.netlify.app (same links as before)\n\n' +
    Object.entries(GROUPS).filter(([r]) => passwords[r])
      .map(([r, g]) => `- ${r}: ${passwords[r]}  (${g.who})`).join('\n') + '\n',
  { mode: 0o600 }
);
console.log(`Wrote ${pwFile} and ${keysFile} (${only.length ? `changed: ${only.join(', ')}` : 'all new'}).`);

function parse(text) {
  const out = {};
  for (const m of text.matchAll(/^- (\w+): (\S+)/gm)) out[m[1]] = m[2];
  return out;
}
