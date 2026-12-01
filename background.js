// Theames for Chrome/Edge: the service worker. It does what the Theames app does for the desktop
// Teams, inside the browser: keeps the installed themes, builds the selected theme for each
// Teams tab, runs mods (chrome.userScripts, in the page's own world), checks the marketplace for
// updates against the hashes server, and asks before installing or trusting anything.
//
// Who may ask for what:
//  - Teams pages (bootstrap.js via shim.js -> relay.js): only the current theme, to run their mods,
//    and the change counter. Nothing a script in Teams does can change settings, trust or install.
//  - The toolbar popup (an extension page): everything else.

import { openTheame, substitute, variableValues, mimeFor, base64, sha256Hex } from "./lib/theame.js";
import * as store from "./lib/store.js";
import { planUpdates, MARKET } from "./lib/market.js";

const TEAMS = [/^https:\/\/teams\.microsoft\.com\//, /^https:\/\/teams\.cloud\.microsoft\//, /^https:\/\/teams\.live\.com\//];
const isTeams = (url) => TEAMS.some((r) => r.test(url || ""));
const VERSION = chrome.runtime.getManifest().version;

// ---- small state kept per browser session (the worker itself comes and goes) ----------------
async function session(key, fallback) { const r = await chrome.storage.session.get(key); return r[key] ?? fallback; }
async function setSession(obj) { await chrome.storage.session.set(obj); }
async function bump() { await setSession({ version: Date.now() }); await pushAll("apply"); }

/** Tell every open Teams tab (relay.js) something now: "apply" the theme again, or "uninstall". */
async function pushAll(push) {
  for (const t of await chrome.tabs.query({ url: ["https://teams.microsoft.com/*", "https://teams.cloud.microsoft/*", "https://teams.live.com/*"] })) {
    chrome.tabs.sendMessage(t.id, { kind: "push", push }).catch(() => {});
  }
}
async function badge() {
  const n = (await session("offers", [])).length;
  await chrome.action.setBadgeText({ text: n ? String(n) : "" });
  await chrome.action.setBadgeBackgroundColor({ color: "#5b5fc7" });
}

// ---- themes ---------------------------------------------------------------------------------
/** An installed theme, opened, with its trust state ("trusted" | "changed"). */
async function load(rec) {
  const sha = await sha256Hex(rec.bytes);
  const t = await openTheame(rec.file, rec.bytes);
  return { ...t, rec, sha, trust: sha === rec.trusted ? "trusted" : "changed" };
}
async function loadAll() {
  const out = [];
  for (const rec of await store.allThemes()) {
    try { out.push(await load(rec)); } catch (e) { console.warn("[theames]", rec.file, e.message); }
  }
  return out;
}
const split = (ref) => { const i = (ref || "").indexOf("::"); return i < 0 ? [ref, ""] : [ref.slice(0, i), ref.slice(i + 2)]; };

async function list() {
  const cfg = await store.config();
  const themes = (await loadAll()).map((t) => {
    const vals = variableValues(t.manifest, cfg.variables[t.file]);
    return {
      file: t.file, name: t.manifest.name, version: t.manifest.version, author: t.manifest.author,
      mods: t.manifest.mods.map((m) => m.name), backgrounds: t.manifest.backgrounds.map((b) => b.name), chats: t.manifest.chats.map((c) => c.name),
      hasIcon: !!t.manifest.icon, // in the browser: the Teams tab's icon
      autoUpdate: !cfg.themeUpdatesOff.some((f) => f.toLowerCase() === t.file.toLowerCase()),
      trust: t.trust, sha256: t.sha,
      variables: t.manifest.variables.map((v) => ({ name: v.name, label: v.label || v.name, type: v.type, default: v.default, min: v.min, max: v.max, step: v.step, value: vals[v.name] ?? v.default })),
    };
  });
  return { themes, selection: cfg.selection, theamesIcon: true, version: VERSION };
}

/** The selected parts of trusted themes, as the page applies them. Mods are returned by hash; their
 *  code is kept here and run by `runMods` (never sent to the page). */
async function buildTheme() {
  const cfg = await store.config();
  const sel = cfg.selection;
  const byFile = new Map((await loadAll()).filter((t) => t.trust === "trusted").map((t) => [t.file, t]));
  const theme = { background: "", background_color: "", transparent: false, chats: "", mods: [] };
  const vars = (t) => variableValues(t.manifest, cfg.variables[t.file]);
  if (sel.background) {
    const [f, n] = split(sel.background), t = byFile.get(f), bg = t && t.manifest.backgrounds.find((b) => b.name === n);
    if (bg) {
      theme.transparent = bg.transparent;
      if (bg.color) theme.background_color = substitute(bg.color, vars(t));
      else if (bg.file) theme.background = `data:${mimeFor(bg.file)};base64,${base64(await t.zip.read(bg.file))}`;
    }
  }
  if (sel.chats) {
    const [f, n] = split(sel.chats), t = byFile.get(f), c = t && t.manifest.chats.find((x) => x.name === n);
    if (c) theme.chats = substitute(await t.zip.readText(c.file), vars(t));
  }
  const code = {};
  for (const ref of sel.mods || []) {
    const [f, n] = split(ref), t = byFile.get(f), m = t && t.manifest.mods.find((x) => x.name === n);
    if (!m) continue;
    const src = substitute(await t.zip.readText(m.entry), vars(t));
    const hash = await sha256Hex(new TextEncoder().encode(src));
    code[hash] = { name: ref, src };
    theme.mods.push({ name: ref, source: "sha:" + hash, file: hash });
  }
  await setSession({ modCode: code });
  return theme;
}

/** Run mods (by hash) in one Teams tab, in the page's own world. bootstrap.js only runs a mod
 *  that page asked for, in that exact version. */
async function runMods(tabId, hashes) {
  if (!userScriptsOn()) throw new Error("Mods need “Allow user scripts”: open the Theames extension's details in chrome://extensions and turn it on.");
  let code = await session("modCode", {});
  if (hashes.some((h) => !code[h])) { await buildTheme(); code = await session("modCode", {}); }
  const js = hashes.filter((h) => code[h]).map((h) => ({
    code: `window.__theamesRunMod && window.__theamesRunMod(${JSON.stringify(code[h].name)}, ${JSON.stringify(h)}, function () {\n${code[h].src}\n});`,
  }));
  if (js.length) await chrome.userScripts.execute({ target: { tabId }, world: "MAIN", js, injectImmediately: true });
}

function userScriptsOn() {
  try { chrome.userScripts.getScripts(); return true; } catch { return false; }
}

// ---- updates --------------------------------------------------------------------------------
async function status() {
  const cfg = await store.config();
  const st = await session("update", { checking: false, installing: false, lastCheck: null, message: "", error: false });
  const offers = await session("offers", []);
  return { auto: cfg.autoCheck, version: VERSION, ...st, available: offers.map(({ id, name, from, to, replaces }) => ({ id, name, from, to, replaces })) };
}
async function setStatus(patch) { await setSession({ update: { ...(await session("update", {})), ...patch } }); }

async function check() {
  const st = await session("update", {});
  if (st.checking || st.installing) return;
  await setStatus({ checking: true, message: "Checking for updates…", error: false });
  try {
    const cfg = await store.config();
    const { steps, skipped } = await planUpdates(await store.allThemes(), cfg.themeUpdatesOff);
    skipped.forEach((s) => console.log("[theames]", s.file + ":", s.reason, "- not offered"));
    // keep what was checked (by hash), so what's installed is exactly what was offered
    const offers = steps.map((s) => ({ id: s.file, name: s.manifest.name, from: s.from, to: s.manifest.version, replaces: s.replaces, sha256: s.sha256, url: new URL(encodeURIComponent(s.file), MARKET).href }));
    await setSession({ offers });
    await badge();
    await setStatus({ checking: false, lastCheck: Math.floor(Date.now() / 1000), message: offers.length ? `${offers.length} update${offers.length > 1 ? "s" : ""} available` : "Everything is up to date" });
  } catch (e) {
    await setStatus({ checking: false, lastCheck: Math.floor(Date.now() / 1000), message: "Couldn't check the themes: " + e.message, error: true });
  }
}

async function install(which) {
  const st = await session("update", {});
  if (st.checking || st.installing) return;
  await setStatus({ installing: true, message: "Installing…", error: false });
  const offers = await session("offers", []);
  const take = offers.filter((o) => which === "all" || o.id.toLowerCase() === String(which).toLowerCase());
  const done = [];
  try {
    const cfg = await store.config();
    for (const o of take) {
      const r = await fetch(o.url, { cache: "no-store", credentials: "omit" });
      const bytes = new Uint8Array(await r.arrayBuffer());
      if ((await sha256Hex(bytes)) !== o.sha256) throw new Error(`${o.id} changed since it was checked; not installing it`);
      await store.putTheme({ file: o.id, bytes: bytes.buffer, sha256: o.sha256, trusted: o.sha256, source: "marketplace", addedAt: Date.now() });
      for (const old of o.replaces) { await store.deleteTheme(old); migrate(cfg, old, o.id); }
      done.push(`${o.name} to ${o.to}`);
    }
    await store.saveConfig(cfg);
    await setSession({ offers: offers.filter((o) => !take.includes(o)) });
    await badge();
    await bump();
    await setStatus({ installing: false, message: done.length ? "Updated " + done.join(", ") : "Nothing to install" });
  } catch (e) {
    await setStatus({ installing: false, message: "Couldn't update: " + e.message, error: true });
  }
}

/** Move the user's choices from a replaced theme file to its successor (same part names). */
function migrate(cfg, oldFile, newFile) {
  const mv = (ref) => (ref && ref.startsWith(oldFile + "::") ? newFile + ref.slice(oldFile.length) : ref);
  cfg.selection.mods = [...new Set((cfg.selection.mods || []).map(mv))];
  cfg.selection.background = mv(cfg.selection.background);
  cfg.selection.chats = mv(cfg.selection.chats);
  if (cfg.variables[oldFile]) { cfg.variables[newFile] = { ...cfg.variables[oldFile], ...(cfg.variables[newFile] || {}) }; delete cfg.variables[oldFile]; }
}

chrome.alarms.onAlarm.addListener(async (a) => { if (a.name === "check" && (await store.config()).autoCheck) check(); });
chrome.runtime.onInstalled.addListener(() => chrome.alarms.create("check", { delayInMinutes: 1, periodInMinutes: 360 }));
chrome.runtime.onStartup.addListener(() => chrome.alarms.create("check", { delayInMinutes: 1, periodInMinutes: 360 }));


// ---- the tab icon -------------------------------------------------------------------------------
/** The selected icon as a data: URL ("@theames" = Theames' own), or null for Teams' own. */
async function iconData() {
  const icon = (await store.config()).selection.icon;
  if (!icon) return null;
  if (icon === "@theames") {
    const r = await fetch(chrome.runtime.getURL("icons/128.png"));
    return "data:image/png;base64," + base64(new Uint8Array(await r.arrayBuffer()));
  }
  const rec = await store.getTheme(icon);
  if (!rec) return null;
  const t = await load(rec);
  if (t.trust !== "trusted" || !t.manifest.icon) return null;
  return `data:${mimeFor(t.manifest.icon)};base64,${base64(await t.zip.read(t.manifest.icon))}`;
}

// A different theme, mod, background or chat style: Teams tabs reload (once, after a burst of
// clicks) for a clean switch. A tab with the panel open waits until it's closed (shim.js).
let reloadTimer = null;
function scheduleReload() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => pushAll("reload"), 700);
}

// ---- requests ---------------------------------------------------------------------------------
/** From a Teams tab. */
async function pageRequest(action, payload, tabId) {
  switch (action) {
    case "getTheme": return { data: await buildTheme() };
    case "__events": return { data: { version: await session("version", 1) } };
    case "__ready": return { data: { ok: true } };
    case "getUpdates": return { data: await status() };          // read-only: the in-page prompt
    case "getIcon": return { data: await iconData() };
    case "__openPanelWindow": // the menu item, where Teams won't allow the panel in the page
      await chrome.windows.create({ url: chrome.runtime.getURL("pages/popup.html?window=1"), type: "popup", width: 440, height: 640, focused: true });
      return { data: { ok: true } };
    case "__loadMods": await runMods(tabId, (payload.files || []).filter((h) => /^[0-9a-f]{64}$/.test(h))); return { data: { ok: true } };
    default: throw new Error("not allowed from a page: " + action);
  }
}

/** From the toolbar popup (an extension page; Teams can't reach it). */
async function popupRequest(action, payload) {
  const cfg = await store.config();
  switch (action) {
    case "list": return { data: { ...(await list()), userScripts: userScriptsOn() } };
    case "setSelection":
      cfg.selection = { mods: payload.mods || [], background: payload.background || null, chats: payload.chats || null, icon: payload.icon || null };
      await store.saveConfig(cfg); await setSession({ version: Date.now() }); scheduleReload(); return { data: { ok: true } };
    case "setVariable": {
      const v = (cfg.variables[payload.file] ||= {});
      if (payload.value == null) delete v[payload.name]; else v[payload.name] = String(payload.value);
      await store.saveConfig(cfg); await bump(); return { data: { ok: true } };
    }
    case "getUpdates": return { data: await status() };
    case "setAutoCheck": cfg.autoCheck = !!payload.on; await store.saveConfig(cfg); if (cfg.autoCheck) check(); return { data: await status() };
    case "setThemeAutoUpdate":
      cfg.themeUpdatesOff = cfg.themeUpdatesOff.filter((f) => f.toLowerCase() !== String(payload.file).toLowerCase());
      if (!payload.on) cfg.themeUpdatesOff.push(payload.file);
      await store.saveConfig(cfg); return { data: { ok: true } };
    case "checkUpdates": check(); await new Promise((r) => setTimeout(r, 50)); return { data: await status() };
    case "installUpdates": install(payload && payload.which || "all"); await new Promise((r) => setTimeout(r, 50)); return { data: await status() };
    case "trust": { // the user clicked Trust in the popup
      const rec = await store.getTheme(payload.file);
      if (!rec) throw new Error("no such theme");
      rec.trusted = await sha256Hex(rec.bytes);
      await store.putTheme(rec); await setSession({ version: Date.now() }); scheduleReload(); return { data: { trusted: true } };
    }
    case "remove": {
      await store.deleteTheme(payload.file);
      const ref = (r) => r && r.startsWith(payload.file + "::");
      cfg.selection.mods = (cfg.selection.mods || []).filter((r) => !ref(r));
      if (ref(cfg.selection.background)) cfg.selection.background = null;
      if (ref(cfg.selection.chats)) cfg.selection.chats = null;
      delete cfg.variables[payload.file];
      if (cfg.selection.icon === payload.file) cfg.selection.icon = null;
      await store.saveConfig(cfg); await setSession({ version: Date.now() }); scheduleReload(); return { data: { ok: true } };
    }
    case "changed": await bump(); return { data: { ok: true } };   // the popup added a theme itself
    case "uninstall": await pushAll("uninstall"); return { data: { ok: true } };
    default: throw new Error("unknown action: " + action);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !msg) return;
  let work;
  if (msg.kind === "popup" && sender.url && sender.url.startsWith(chrome.runtime.getURL("pages/"))) work = popupRequest(String(msg.action), msg.payload ?? {});
  else if (msg.kind === "req" && sender.tab && isTeams(sender.tab.url)) work = pageRequest(String(msg.action), msg.payload ?? {}, sender.tab.id);
  else return;
  work.then((r) => reply({ ok: true, data: r.data }))
    .catch((e) => reply({ ok: false, error: String(e.message || e) }));
  return true;
});

chrome.runtime.onStartup.addListener(badge);
