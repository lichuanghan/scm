/**
 * DOM-level UI check without a browser: mounts the real Vue SPA in jsdom against
 * a live in-process server, exercises login, language switch and demo pipeline,
 * then asserts the English UI has no CJK residue (AC-1) and validation feedback works.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createApp } from '../src/server.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let checks = 0;
function check(condition, label) {
  if (!condition) throw new Error(`UI check failed: ${label}`);
  checks += 1;
  console.log(`  ok ${checks} - ${label}`);
}

const server = createApp().listen(0);
await new Promise((resolve) => server.once('listening', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const nativeFetch = globalThis.fetch;
globalThis.fetch = (url, options) =>
  nativeFetch(typeof url === 'string' && url.startsWith('/') ? `${origin}${url}` : url, options);

const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
  url: origin, pretendToBeVisual: true, runScripts: 'outside-only',
});
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.localStorage = dom.window.localStorage;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.SVGElement = dom.window.SVGElement;
globalThis.Element = dom.window.Element;
globalThis.Node = dom.window.Node;
globalThis.MouseEvent = dom.window.MouseEvent;
globalThis.Event = dom.window.Event;
globalThis.DocumentFragment = dom.window.DocumentFragment;
dom.window.scrollTo = () => {};

// Browser path: the vendored global builds must expose the expected globals.
const probe = new JSDOM('<!doctype html><html><body></body></html>', { url: origin, runScripts: 'outside-only' });
probe.window.eval(fs.readFileSync(path.join(root, 'vendor/vue.global.prod.js'), 'utf8'));
probe.window.eval(fs.readFileSync(path.join(root, 'vendor/vue-i18n.global.prod.js'), 'utf8'));
check(typeof probe.window.Vue?.createApp === 'function'
  && typeof probe.window.VueI18n?.createI18n === 'function', 'vendored Vue and vue-i18n global builds load');

// Browser ES modules cannot resolve bare specifiers such as `from 'Vue'` without an
// import map. Node/jsdom can (case-insensitive package lookup), which masked a
// real-browser boot failure and left the page stuck on "Loading...". Scan the
// entire frontend graph so this class of bug always fails the build.
function frontendModules(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...frontendModules(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}
const specifierRe = /(?:^|\s)(?:from|import)\s*['"]([^'"]+)['"]/g;
const moduleFiles = frontendModules(path.join(root, 'public/js'));
for (const file of moduleFiles) {
  const source = fs.readFileSync(file, 'utf8');
  for (const match of source.matchAll(specifierRe)) {
    const spec = match[1];
    if (!spec.startsWith('./') && !spec.startsWith('../') && !spec.startsWith('/')) {
      throw new Error(`UI check failed: browser-unresolvable bare specifier '${spec}' in ${path.relative(root, file)}`);
    }
  }
}
check(moduleFiles.length >= 10, `frontend module graph has no bare specifiers (${moduleFiles.length} modules scanned)`);

// jsdom path: use one shared npm Vue copy so lifecycle hooks and renderer agree.
const vuePkg = await import('vue');
const vueI18nPkg = await import('vue-i18n');
globalThis.Vue = vuePkg;
globalThis.VueI18n = vueI18nPkg;

await import('../public/js/app.js');
const core = await import('../public/js/core.js');
const flow = await import('../public/js/demoFlow.js');

for (let i = 0; i < 200 && !core.session.ready; i += 1) await delay(20);
check(core.session.ready, 'Vue app mounted and language bundles loaded');

const bodyText = () => document.body.textContent || '';
function buttonByText(text) {
  const found = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === text);
  if (!found) throw new Error(`button not found: ${text}`);
  return found;
}
function click(text) {
  buttonByText(text).click();
}
function setInput(element, value) {
  element.value = value;
  element.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

const en = core.session.bundles.en;
const zh = core.session.bundles['zh-CN'];
check(document.title === en['app.title'], `document title from language pack: ${en['app.title']}`);
check([...document.querySelectorAll('nav.nav button')].length === 7, 'seven module navigation buttons rendered');
check(bodyText().includes(en['nav.portal']), 'English navigation label rendered');

const bundleRes = await nativeFetch(`${origin}/vendor/vue.global.prod.js`);
check(bundleRes.status === 200, 'vendored Vue bundle served over HTTP');

click(en['ui.signIn']);
await delay(30);
check(core.session.loginOpen, 'login dialog opens');
click(en['auth.sendOtp']);
await delay(80);
check(core.session.loginStep === 2, 'OTP step shown after password check');
click(en['auth.verifyOtp']);
await delay(80);
if (core.session.loginStep === 3) {
  click(en['auth.verifyMfa']);
  await delay(80);
}
check(Boolean(core.auth.token), 'OTP and MFA login yields a token');
check(bodyText().includes(core.auth.email), 'signed-in identity shown in shell');

await flow.runAll(true);
check(core.session.logs.length === 9 && core.session.logs.every((x) => x.ok), 'nine-step pipeline completed via Vue runtime');
check(bodyText().includes(en['common.success']) || bodyText().includes(en['demo.runAll']), 'result feedback rendered in DOM');

click(en['nav.portal']);
await delay(40);
check(bodyText().includes(en['portal.publishNew']), 'portal view rendered with publish action');

await core.setLang('zh-CN');
await delay(40);
check(bodyText().includes(zh['nav.portal']), 'Chinese navigation label rendered after switch');

await core.setLang('en');
await delay(40);
const cjk = /[\u4e00-\u9fff]/;
if (cjk.test(bodyText())) {
  const text = bodyText();
  const at = text.search(cjk);
  console.error('CJK residue sample:', JSON.stringify(text.slice(Math.max(0, at - 120), at + 160)));
}
check(!cjk.test(bodyText()), 'English UI has no CJK residue after language switch (AC-1)');
check(bodyText().includes(en['nav.portal']), 'English navigation restored after switch');

click(en['portal.publishNew']);
await delay(60);
const dateInputs = [...document.querySelectorAll('input[type="datetime-local"]')];
check(dateInputs.length === 2, 'publication period form rendered');
setInput(dateInputs[0], '2026-12-08T00:00');
setInput(dateInputs[1], '2026-12-09T00:00');
click(en['portal.form.submit']);
await delay(150);
check(bodyText().includes('PUBLICATION_TOO_SHORT'), 'short publication period is blocked with visible reason (AC-4)');

console.log(`UI_CHECK_PASS checks=${checks}`);
await new Promise((resolve) => server.close(resolve));
process.exit(0);
