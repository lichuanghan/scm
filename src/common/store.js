import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const DB_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data/db.json');

let state = null;

export function initStore() {
  if (state) return state;
  if (fs.existsSync(DB_FILE)) {
    state = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (!state.collections) state.collections = {};
    if (!state._seq) state._seq = {};
  } else {
    state = { _seq: {}, collections: {} };
    persist();
  }
  return state;
}

export function getState() {
  return initStore();
}

export function collection(name) {
  const s = initStore();
  if (!s.collections[name]) s.collections[name] = [];
  return s.collections[name];
}

export function put(name, value) {
  collection(name).push(value);
  persist();
  return value;
}

export function nextId(name, prefix = 'id') {
  const s = initStore();
  s._seq[name] = (s._seq[name] || 0) + 1;
  return `${prefix}_${String(s._seq[name]).padStart(6, '0')}`;
}

export function persist() {
  const s = initStore();
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(s, null, 2), 'utf8');
}

export function resetStore() {
  state = { _seq: {}, collections: {} };
  persist();
  return state;
}
