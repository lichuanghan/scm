/**
 * Real-browser path check (vm.SourceTextModule).
 *
 * The jsdom UI check mounts the SPA with npm's Vue package, so Node's
 * case-insensitive package resolution can hide a bare specifier that a browser
 * cannot resolve (e.g. `from 'Vue'`). That failure leaves the page stuck on the
 * "Loading..." boot screen with a green test suite.
 *
 * This check loads the actual ESM graph with a browser-like linker: only
 * relative/absolute specifiers resolve, and Vue/VueI18n come from the vendored
 * global builds loaded exactly as index.html does. Run with
 * `node --experimental-vm-modules tools/browser-path-check.mjs`.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createApp } from '../src/server.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let checks = 0;
function check(condition, label) {
  if (!condition) throw new Error(`Browser path check failed: ${label}`);
  checks += 1;
  console.log(`  ok ${checks} - ${label}`);
}

const server = createApp().listen(0);
await new Promise((resolve) => server.once('listening', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const nativeFetch = globalThis.fetch;

// Reproduce index.html: classic global builds first, then the module entry point.
const dom = new JSDOM(
  '<!doctype html><html lang="en"><head><title>Overseas Sourcing MVP</title></head>'
  + '<body><div id="app"><div class="boot">Loading the Vue demo workspace...</div></div></body></html>',
  { url: origin, runScripts: 'outside-only', pretendToBeVisual: true },
);
const win = dom.window;
win.scrollTo = () => {};
win.eval(fs.readFileSync(path.join(root, 'vendor/vue.global.prod.js'), 'utf8'));
win.eval(fs.readFileSync(path.join(root, 'vendor/vue-i18n.global.prod.js'), 'utf8'));
check(typeof win.Vue?.createApp === 'function' && typeof win.VueI18n?.createI18n === 'function',
  'index.html script order exposes Vue and VueI18n globals');

win.fetch = (url, opts) => nativeFetch(
  typeof url === 'string' && url.startsWith('/') ? `${origin}${url}` : url, opts,
);
const ctx = vm.createContext(win);
const cache = new Map();
function loadModule(file) {
  if (cache.has(file)) return cache.get(file);
  const mod = new vm.SourceTextModule(fs.readFileSync(file, 'utf8'), {
    context: ctx,
    identifier: path.relative(root, file),
    initializeImportMeta(meta) { meta.url = `file://${file}`; },
  });
  cache.set(file, mod);
  return mod;
}
async function linkGraph(entry) {
  await entry.link((specifier, referencing) => {
    if (!specifier.startsWith('./') && !specifier.startsWith('../') && !specifier.startsWith('/')) {
      throw new Error(`browser-unresolvable specifier '${specifier}' in ${referencing.identifier}`);
    }
    const base = path.dirname(path.join(root, referencing.identifier));
    return loadModule(path.resolve(base, specifier));
  });
}

const entry = loadModule(path.join(root, 'public/js/app.js'));
await linkGraph(entry);
await entry.evaluate();
check(true, 'full ESM graph links and evaluates with browser-only resolution');

const appEl = () => win.document.getElementById('app');
for (let i = 0; i < 200 && !win.document.querySelector('nav.nav button'); i += 1) await delay(20);
check(win.document.querySelectorAll('nav.nav button').length === 7, 'SPA mounts with all seven module navigation buttons');
check(!appEl().innerHTML.includes('Loading the Vue demo'), 'boot placeholder is replaced (page renders)');

const bundleRes = await nativeFetch(`${origin}/api/i18n/messages?lang=en`);
const en = (await bundleRes.json()).data.bundle;
const zhRes = await nativeFetch(`${origin}/api/i18n/messages?lang=zh-CN`);
const zh = (await zhRes.json()).data.bundle;
check(win.document.title === en['app.title'], 'page title comes from the language bundle');

const navButtons = [...win.document.querySelectorAll('nav.nav button')];
const portalButton = navButtons.find((b) => (b.textContent || '').trim() === en['nav.portal']);
check(Boolean(portalButton), 'English portal navigation label is present');
portalButton.click();
await delay(60);
check((win.document.body.textContent || '').includes(en['portal.publishNew']), 'portal view renders on navigation');

const zhButton = [...win.document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === en['lang.zh']);
zhButton.click();
await delay(60);
check(/[\u4e00-\u9fff]/.test(win.document.body.textContent || ''), 'switching to Chinese renders Chinese UI');
const enButton = [...win.document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === zh['lang.en']);
enButton.click();
await delay(60);
check(!/[\u4e00-\u9fff]/.test(win.document.body.textContent || ''), 'switching back to English leaves no CJK residue');

console.log(`BROWSER_PATH_PASS checks=${checks}`);
await new Promise((resolve) => server.close(resolve));
process.exit(0);
