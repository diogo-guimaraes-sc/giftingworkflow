#!/usr/bin/env node
// Runs after every build: fails it if anything Airtable-secret ends up in the public files.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const PATTERNS = [/pat[A-Za-z0-9]{14}\.[a-f0-9]{64}/, /api\.airtable\.com/];
const walk = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const hits = walk('dist').filter((f) => /\.(js|html|css|map|json|txt)$/.test(f))
  .filter((f) => PATTERNS.some((re) => re.test(readFileSync(f, 'utf8'))));
if (hits.length) {
  console.error(`Build blocked: Airtable token or API calls found in public files:\n  ${hits.join('\n  ')}`);
  process.exit(1);
}
console.log('check-no-secrets: public build has no Airtable token or API calls.');
