import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const PACK_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data/messages.json');
const PACK = JSON.parse(fs.readFileSync(PACK_FILE, 'utf8'));
const DEFAULT_LANG = 'en';

const missingKeysSeen = new Set();

export function availableLanguages() {
  return Object.keys(PACK);
}

/**
 * Resolve a message. Lookup order: requested language -> English fallback -> [key] placeholder.
 * Every miss is logged (server console) and recorded for the test report (AC-2).
 */
export function t(key, args = {}, lang = DEFAULT_LANG) {
  let text = PACK[lang]?.[key];
  if (text === undefined) {
    missingKeysSeen.add(`${lang}:${key}`);
    console.warn(`[i18n] missing key lang=${lang} key=${key} -> fallback=${DEFAULT_LANG}`);
    text = PACK[DEFAULT_LANG]?.[key];
  }
  if (text === undefined) {
    missingKeysSeen.add(`${DEFAULT_LANG}:${key}`);
    console.warn(`[i18n] missing key in fallback lang=${DEFAULT_LANG} key=${key} -> placeholder`);
    text = `[${key}]`;
  }
  return String(text).replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(args, name) ? String(args[name]) : match,
  );
}

/** English-first merged bundle for the client, so any client-side gap still renders English. */
export function messages(lang = DEFAULT_LANG) {
  return { ...(PACK[DEFAULT_LANG] || {}), ...(PACK[lang] || {}) };
}

export function rawPack() {
  return PACK;
}

export function missingKeys() {
  return [...missingKeysSeen].sort();
}

export function clearMissingKeys() {
  missingKeysSeen.clear();
}
