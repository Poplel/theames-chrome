// The marketplace (where theme files come from) and the hashes server (what they must match).
// Same rules as the Theames app: a marketplace file is only installed or offered when its SHA-256
// is listed on the hashes server, which is a different server from the marketplace.

import { openTheame, sha256Hex, newer } from "./theame.js";

export const MARKET = "https://media.pophosting.xyz/assets/Theames/Themes/";
export const HASHES = "https://hashes.pophosting.xyz/theames/themes/SHA256SUMS.txt";

/** The .theame links in a folder listing: [{ file, url }]. */
export function listedTheames(html, base) {
  const out = [];
  const re = /href\s*=\s*(["'])(.*?)\1/gi;
  let m;
  while ((m = re.exec(html))) {
    const href = m[2].replace(/&amp;/g, "&");
    if (!/\.theame$/i.test(href)) continue;
    const url = new URL(href, base).href;
    const file = decodeURIComponent(url.split("/").pop());
    if (file && !/[/\\]/.test(file) && !out.some((x) => x.file === file)) out.push({ file, url });
  }
  return out;
}

/** A `shasum -a 256` listing: Map file -> hex. */
export function parseSums(text) {
  const map = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(line);
    if (m) map.set(m[2], m[1].toLowerCase());
  }
  return map;
}

async function get(url, as) {
  const r = await fetch(url, { cache: "no-store", credentials: "omit" });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return as === "bytes" ? new Uint8Array(await r.arrayBuffer()) : r.text();
}

/** Everything on the marketplace, each checked against the hashes server.
 *  [{ file, url, ok, reason?, bytes?, sha256?, manifest? }] */
export async function browse() {
  const [listing, sums] = await Promise.all([get(MARKET), get(HASHES).then(parseSums)]);
  const out = [];
  for (const { file, url } of listedTheames(listing, MARKET)) {
    try {
      const bytes = await get(url, "bytes");
      const sha256 = await sha256Hex(bytes);
      const want = sums.get(file);
      const t = await openTheame(file, bytes);
      if (!want) out.push({ file, url, ok: false, reason: "no published hash", manifest: t.manifest });
      else if (want !== sha256) out.push({ file, url, ok: false, reason: "doesn't match its published hash", manifest: t.manifest });
      else out.push({ file, url, ok: true, bytes, sha256, manifest: t.manifest });
    } catch (e) {
      out.push({ file, url, ok: false, reason: String(e.message || e) });
    }
  }
  return out;
}

/** Newer marketplace copies of installed themes (and themes that `replace` installed ones). */
export async function planUpdates(installed, off) {
  const market = await browse();
  const mine = [];
  for (const rec of installed) {
    if (off.some((o) => o.toLowerCase() === rec.file.toLowerCase())) continue;
    try { mine.push({ file: rec.file, manifest: (await openTheame(rec.file, rec.bytes)).manifest }); } catch {}
  }
  const steps = [];
  for (const m of market.filter((x) => x.ok)) {
    const same = mine.find((x) => x.file.toLowerCase() === m.file.toLowerCase());
    const replaces = mine.filter((x) => x !== same && m.manifest.replaces.some((r) =>
      r.toLowerCase() === x.manifest.name.toLowerCase() || r.toLowerCase() === x.file.toLowerCase() || (r + ".theame").toLowerCase() === x.file.toLowerCase()))
      .map((x) => x.file);
    const update = same ? newer(m.manifest.version, same.manifest.version) || replaces.length > 0 : replaces.length > 0;
    if (update) steps.push({ file: same ? same.file : m.file, bytes: m.bytes, sha256: m.sha256, manifest: m.manifest, from: same ? same.manifest.version : "", replaces });
  }
  return { steps, skipped: market.filter((x) => !x.ok) };
}
