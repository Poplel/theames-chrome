// Reading .theame files (ZIP archives with a manifest.json) in the browser — the same rules as
// the Theames app (ms-teams-injector/src/theame.rs): mods, backgrounds, chat styles, variables.

const td = new TextDecoder();

// ---- ZIP (stored or deflated entries; what .theame files use) --------------------------------
function u16(b, o) { return b[o] | (b[o + 1] << 8); }
function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }

export function readZip(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
    if (u32(b, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a ZIP archive");
  const count = u16(b, eocd + 10);
  let p = u32(b, eocd + 16);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (u32(b, p) !== 0x02014b50) throw new Error("bad ZIP directory");
    const method = u16(b, p + 10), csize = u32(b, p + 20), usize = u32(b, p + 24);
    const nlen = u16(b, p + 28), xlen = u16(b, p + 30), clen = u16(b, p + 32), local = u32(b, p + 42);
    const name = td.decode(b.subarray(p + 46, p + 46 + nlen));
    entries.set(name, { method, csize, usize, local });
    p += 46 + nlen + xlen + clen;
  }
  async function read(name) {
    const e = entries.get(name);
    if (!e) throw new Error(`missing ${name}`);
    if (u32(b, e.local) !== 0x04034b50) throw new Error("bad ZIP entry");
    const start = e.local + 30 + u16(b, e.local + 26) + u16(b, e.local + 28);
    const data = b.subarray(start, start + e.csize);
    if (e.method === 0) return data.slice();
    if (e.method !== 8) throw new Error(`unsupported compression in ${name}`);
    const out = new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")));
    return new Uint8Array(await out.arrayBuffer());
  }
  return { names: [...entries.keys()], read, readText: async (n) => td.decode(await read(n)) };
}

// ---- manifest --------------------------------------------------------------------------------
export async function openTheame(file, bytes) {
  const zip = readZip(bytes);
  let m;
  try { m = JSON.parse(await zip.readText("manifest.json")); }
  catch (e) { throw new Error(`${file}: ${String(e.message).startsWith("missing") ? "missing manifest.json" : "invalid manifest.json"}`); }
  if (!m || typeof m.name !== "string") throw new Error(`${file}: the manifest has no name`);
  const arr = (x) => (Array.isArray(x) ? x : []);
  const manifest = {
    name: m.name,
    version: String(m.version || ""),
    author: String(m.author || ""),
    description: String(m.description || ""),
    mods: arr(m.mods).filter((x) => x && x.name && x.entry),
    backgrounds: arr(m.backgrounds).filter((x) => x && x.name).map((x) => ({ ...x, file: x.file || "", transparent: x.transparent !== false })),
    chats: arr(m.chats).filter((x) => x && x.name && x.file),
    icon: m.icon || null,
    variables: arr(m.variables).filter((x) => x && x.name).map((x) => ({ ...x, label: x.label || "", type: x.type || "color", default: String(x.default ?? "") })),
    replaces: arr(m.replaces).map(String),
  };
  return { file, manifest, zip };
}

/** Defaults plus the user's saved values (only for variables the theme declares). */
export function variableValues(manifest, saved) {
  const vals = {};
  for (const v of manifest.variables) vals[v.name] = v.default;
  for (const [k, v] of Object.entries(saved || {})) if (k in vals) vals[k] = String(v);
  return vals;
}

// ---- {{variables}} -------------------------------------------------------------------------
const isOn = (v) => !["", "0", "false", "off", "no"].includes(String(v).trim().toLowerCase());

function applyConditionals(text, vars) {
  let out = "", rest = text;
  for (;;) {
    const start = rest.indexOf("{{");
    if (start < 0) break;
    const after = rest.slice(start + 2);
    const sigil = after[0];
    if (sigil !== "#" && sigil !== "^") { out += rest.slice(0, start + 2); rest = after; continue; }
    const nameEnd = after.indexOf("}}");
    if (nameEnd < 0) break;
    const name = after.slice(1, nameEnd).trim();
    const bodyStart = after.slice(nameEnd + 2);
    const close = `{{/${name}}}`;
    const closeAt = bodyStart.indexOf(close);
    if (closeAt < 0) { out += rest.slice(0, start + 2); rest = after; continue; }
    out += rest.slice(0, start);
    const on = name in vars ? isOn(vars[name]) : false;
    if (on === (sigil === "#")) out += applyConditionals(bodyStart.slice(0, closeAt), vars);
    rest = bodyStart.slice(closeAt + close.length);
  }
  return out + rest;
}

function hexToRgb(value) {
  let h = String(value).trim().replace(/^#/, "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  if (!/^[0-9a-f]{6}$/i.test(h)) return value;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).join(", ");
}

/** `{{name}}` / `{{name|rgb}}` after `{{#name}}…{{/name}}` / `{{^name}}…{{/name}}`. Unknown names stay. */
export function substitute(text, vars) {
  if (!text.includes("{{")) return text;
  text = applyConditionals(text, vars);
  if (!Object.keys(vars).length || !text.includes("{{")) return text;
  let out = "", rest = text;
  for (;;) {
    const start = rest.indexOf("{{");
    if (start < 0) break;
    const after = rest.slice(start + 2);
    const end = after.indexOf("}}");
    if (end < 0) return out + rest;
    out += rest.slice(0, start);
    const token = after.slice(0, end).trim();
    const bar = token.indexOf("|");
    const name = (bar < 0 ? token : token.slice(0, bar)).trim();
    const mod = bar < 0 ? "" : token.slice(bar + 1).trim();
    if (name in vars) out += mod === "rgb" ? hexToRgb(vars[name]) : vars[name];
    else out += rest.slice(start, start + 2 + end + 2);
    rest = after.slice(end + 2);
  }
  return out + rest;
}

export function mimeFor(name) {
  const ext = name.split(".").pop().toLowerCase();
  return { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" }[ext] || "application/octet-stream";
}

// ---- small helpers ---------------------------------------------------------------------------
export async function sha256Hex(bytes) {
  const d = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export function base64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** "1.2.10" > "1.2.9". Anything that isn't a number counts as 0. */
export function newer(a, b) {
  const p = (s) => String(s).trim().replace(/^v/, "").split(".").map((x) => parseInt(x, 10) || 0);
  const x = p(a), y = p(b), n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; }
  return false;
}
