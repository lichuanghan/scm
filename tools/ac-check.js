import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pack = JSON.parse(fs.readFileSync(path.join(root, 'data/messages.json'), 'utf8'));
const enKeys = new Set(Object.keys(pack.en));
const zhKeys = new Set(Object.keys(pack['zh-CN']));

const files = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p);
    else if (/\.(js|html)$/.test(entry.name) && !p.includes('node_modules')) files.push(p);
  }
}
walk(path.join(root, 'src'));
walk(path.join(root, 'public'));
// Test files intentionally reference a missing key to exercise the fallback (AC-2).
const sourceFiles = files.slice();

const usedKeys = new Set();
const cjk = /[\u4e00-\u9fff]/;
const hardcoded = [];
for (const file of sourceFiles) {
  const source = fs.readFileSync(file, 'utf8');
  for (const m of source.matchAll(/\bt\(['"]([\w.-]+)['"]/g)) usedKeys.add(m[1]);
  for (const m of source.matchAll(/data-i18n=['"]([\w.-]+)['"]/g)) usedKeys.add(m[1]);
  if (file.includes(`${path.sep}public${path.sep}`) && cjk.test(source)) hardcoded.push(path.relative(root, file));
}

const unknown = [...usedKeys].filter((k) => !enKeys.has(k) || !zhKeys.has(k)).sort();
// Language autonyms (e.g. lang.zh = "中文") are intentionally written in their own language.
const enWithCjk = Object.entries(pack.en)
  .filter(([k, v]) => !k.startsWith('lang.') && cjk.test(String(v)))
  .map(([k]) => k);
const zhMissing = [...enKeys].filter((k) => !zhKeys.has(k)).sort();
const enMissing = [...zhKeys].filter((k) => !enKeys.has(k)).sort();

console.log('=== AC-1 / AC-2 static checks ===');
console.log(`i18n keys referenced in code: ${usedKeys.size}`);
console.log(`unknown keys referenced: ${unknown.length ? unknown.join(', ') : 'none'}`);
console.log(`en keys missing zh-CN translation: ${zhMissing.length ? zhMissing.join(', ') : 'none'}`);
console.log(`zh-CN keys missing en translation: ${enMissing.length ? enMissing.join(', ') : 'none'}`);
console.log(`English values containing CJK characters: ${enWithCjk.length ? enWithCjk.join(', ') : 'none'}`);
console.log(`Frontend files containing hardcoded CJK text: ${hardcoded.length ? hardcoded.join(', ') : 'none'}`);

const pass = !unknown.length && !zhMissing.length && !enMissing.length && !enWithCjk.length && !hardcoded.length;
console.log(`RESULT: ${pass ? 'PASS' : 'FAIL'}`);
process.exit(pass ? 0 : 1);
