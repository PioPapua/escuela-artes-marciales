// Llama a la capa de datos del proceso principal. Lanza un Error con el mensaje legible si algo falla.
// Después de cualquier operación que modifica datos, avisa a toda la interfaz para que las tablas se recarguen solas.
const listeners = new Set();
let version = 0;
const MUTATION = /^(save|delete|set|register|deactivate|reactivate|change|void|restore)/;

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export const dataVersion = () => version;
export function notifyChange() {
  version += 1;
  for (const fn of listeners) fn(version);
}

export async function call(method, args) {
  const res = await window.backend.call(method, args);
  if (res.error) throw new Error(res.error);
  if (MUTATION.test(method)) notifyChange();
  return res.data;
}
export const backup = {
  export: () => window.backend.exportBackup(),
  import: async () => {
    const r = await window.backend.importBackup();
    if (r && !r.error && !r.canceled) notifyChange();
    return r;
  },
  pick: () => window.backend.pickBackup(),
  apply: async (file) => {
    const r = await window.backend.applyBackup(file);
    if (r && !r.error) notifyChange();
    return r;
  },
  undoInfo: () => window.backend.restoreUndoInfo(),
  openLocal: () => window.backend.openLocalBackups(),
  undo: async () => {
    const r = await window.backend.undoRestore();
    if (r && !r.error) notifyChange();
    return r;
  },
};
