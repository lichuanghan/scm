/**
 * Field-level data classification, declared in the model layer (design §4.2).
 * Any field without an explicit annotation defaults to RESTRICTED (fail-closed).
 */
export const LEVEL = Object.freeze({
  PUBLIC: 'PUBLIC',         // may be returned to domestic control after approval
  RESTRICTED: 'RESTRICTED', // masked on view, access logged, not exported by default
  FORBIDDEN: 'FORBIDDEN',   // never leaves the region; blocked at every export
});

export function DataClass(level, extra = {}) {
  if (!Object.values(LEVEL).includes(level)) throw new Error(`Unknown data class: ${level}`);
  return { level, ...extra };
}

const registry = new Map();

export function registerModel(model, fields) {
  registry.set(model, fields);
  return fields;
}

export function modelFields(model) {
  return registry.get(model) || {};
}

export function fieldLevel(model, field) {
  return modelFields(model)[field]?.level || LEVEL.RESTRICTED;
}

export function allClassifiedModels() {
  return [...registry.keys()];
}

export function classificationReport() {
  const report = {};
  for (const [model, fields] of registry) {
    report[model] = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.level]));
  }
  return report;
}
