// Installed themes (IndexedDB: the .theame bytes, where they came from, the hash that was trusted)
// and settings (chrome.storage.local).

const DB = "theames", STORE = "themes";

function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "file" });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
function tx(mode, fn) {
  return db().then((d) => new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => res(out && "result" in out ? out.result : out);
    t.onerror = () => rej(t.error);
  }));
}

/** [{ file, bytes: ArrayBuffer, sha256, trusted, source, addedAt }] sorted by file name. */
export async function allThemes() {
  const list = await tx("readonly", (s) => s.getAll());
  return list.sort((a, b) => a.file.localeCompare(b.file));
}
export const getTheme = (file) => tx("readonly", (s) => s.get(file));
export const putTheme = (rec) => tx("readwrite", (s) => s.put(rec));
export const deleteTheme = (file) => tx("readwrite", (s) => s.delete(file));

const DEFAULTS = {
  selection: { mods: [], background: null, chats: null, icon: null },
  variables: {},          // file -> { name -> value }
  themeUpdatesOff: [],    // files whose "Check for updates" is off
  autoCheck: true,
};
export async function config() {
  const { config } = await chrome.storage.local.get("config");
  return { ...DEFAULTS, ...(config || {}) };
}
export async function saveConfig(c) {
  await chrome.storage.local.set({ config: c });
}
