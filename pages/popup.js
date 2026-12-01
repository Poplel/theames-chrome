// The toolbar popup: everything Theames does, in one place. Teams pages can't reach it, so every
// change here is the user's own (see background.js: what a page may ask for is much narrower).
import * as store from "../lib/store.js";
import { browse } from "../lib/market.js";

const $ = (id) => document.getElementById(id);
const call = (action, payload) => chrome.runtime.sendMessage({ kind: "popup", action, payload }).then((r) => {
  if (!r || !r.ok) throw new Error((r && r.error) || "no reply");
  return r.data;
});
function el(tag, props = {}, kids = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "text") e.textContent = v;
    else if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== false) e.setAttribute(k, v === true ? "" : v);
  }
  kids.filter(Boolean).forEach((c) => e.appendChild(typeof c === "string" ? document.createTextNode(c) : c));
  return e;
}
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
/** A button that needs a second click within 4 s. */
function twoStep(label, again, run, cls) {
  let armed = null;
  const b = el("button", { text: label, class: cls, onclick: () => {
    if (!armed) { b.textContent = again; armed = setTimeout(() => { armed = null; b.textContent = label; }, 4000); return; }
    clearTimeout(armed); b.disabled = true; run();
  } });
  return b;
}

$("version").textContent = "v" + chrome.runtime.getManifest().version;
// Opened from the Theames item in Teams' menu: in the page (embedded) or, where Teams won't allow
// that, in a small window.
const mode = new URLSearchParams(location.search).has("embedded") ? "embedded" : new URLSearchParams(location.search).has("window") ? "window" : "popup";
document.documentElement.classList.add(mode);
const closeMe = () => (mode === "embedded" ? parent.postMessage({ theames: "close" }, "*") : window.close());
if (mode !== "popup") {
  $("close").hidden = false;
  $("close").onclick = closeMe;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMe(); });
}
document.querySelectorAll("nav button").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll("nav button").forEach((x) => x.classList.toggle("on", x === b));
  ["themes", "add", "settings"].forEach((t) => ($("tab-" + t).hidden = t !== b.dataset.tab));
  if (b.dataset.tab === "settings") renderSettings();
}));

// ---- Themes ---------------------------------------------------------------------------------
let data = null;
async function renderThemes() {
  data = await call("list");
  $("notice").hidden = data.userScripts;
  $("notice").replaceChildren(...(data.userScripts ? [] : ["Mods are off. ", el("button", { class: "link", text: "Allow user scripts", onclick: openDetails })]));
  const sel = data.selection, box = $("themes");
  if (!data.themes.length) {
    box.replaceChildren(el("div", { class: "empty" }, ["No themes yet. ", el("button", { class: "link", text: "Add some", onclick: () => document.querySelector('nav [data-tab="add"]').click() })]));
    return;
  }
  const cards = [el("div", { class: "card" }, [
    el("label", { class: "part" }, [el("input", { type: "radio", name: "bg", "data-bg": "", checked: !sel.background, onchange: saveSelection }), el("span", { class: "kind", text: "background" }), "Teams default"]),
    el("label", { class: "part" }, [el("input", { type: "radio", name: "chat", "data-chat": "", checked: !sel.chats, onchange: saveSelection }), el("span", { class: "kind", text: "chats" }), "Teams default"]),
    el("label", { class: "part" }, [el("input", { type: "radio", name: "icon", "data-icon": "", checked: !sel.icon, onchange: saveSelection }), el("span", { class: "kind", text: "icon" }), "Teams default"]),
    el("label", { class: "part" }, [el("input", { type: "radio", name: "icon", "data-icon": "@theames", checked: sel.icon === "@theames", onchange: saveSelection }), el("span", { class: "kind", text: "icon" }), "Theames"]),
  ])];
  for (const t of data.themes) {
    const off = t.trust !== "trusted";
    const parts = [
      ...t.mods.map((m) => part("checkbox", "mod", t.file + "::" + m, (sel.mods || []).includes(t.file + "::" + m), "mod", m, off)),
      ...t.backgrounds.map((b) => part("radio", "bg", t.file + "::" + b, sel.background === t.file + "::" + b, "background", b, off)),
      ...t.chats.map((c) => part("radio", "chat", t.file + "::" + c, sel.chats === t.file + "::" + c, "chats", c, off)),
      t.hasIcon ? part("radio", "icon", t.file, sel.icon === t.file, "icon", t.name, off) : null,
    ].filter(Boolean);
    const vars = t.variables.length ? el("div", { class: "vars" }, t.variables.map((v) => variable(t, v, off))) : null;
    const upd = el("input", { type: "checkbox", checked: t.autoUpdate, onchange: (e) => call("setThemeAutoUpdate", { file: t.file, on: e.target.checked }) });
    cards.push(el("div", { class: "card" }, [
      el("div", { class: "theme-head" }, [el("strong", { text: t.name }), el("span", { class: "muted small grow", text: t.version })]),
      off ? el("div", { class: "untrusted" }, ["Changed since you added it, so it's off. ",
        twoStep("Trust", "Trust this version?", () => call("trust", { file: t.file }).then(renderThemes), "link")]) : null,
      ...parts, vars,
      el("div", { class: "foot" }, [el("label", { class: "check grow" }, [upd, "Check for updates"]),
        twoStep("Remove", "Remove?", () => call("remove", { file: t.file }).then(renderThemes), "link")]),
    ]));
  }
  box.replaceChildren(...cards);
}
function part(type, group, ref, checked, kind, name, disabled) {
  const input = el("input", { type, name: type === "radio" ? group : undefined, ["data-" + group]: ref, checked, disabled, onchange: saveSelection });
  return el("label", { class: "part" }, [input, el("span", { class: "kind", text: kind }), name]);
}
function saveSelection() {
  const q = (s) => document.querySelector(s);
  call("setSelection", {
    mods: [...document.querySelectorAll("[data-mod]:checked")].map((i) => i.dataset.mod),
    background: (q("[data-bg]:checked") || {}).dataset?.bg || null,
    chats: (q("[data-chat]:checked") || {}).dataset?.chat || null,
    icon: (q("[data-icon]:checked") || {}).dataset?.icon || null,
  }).catch((e) => alert(e.message));
}
function variable(t, v, disabled) {
  const set = debounce((value) => call("setVariable", { file: t.file, name: v.name, value }), 120);
  let input;
  if (v.type === "range") input = el("input", { type: "range", min: v.min ?? 0, max: v.max ?? 10, step: v.step ?? 1, value: v.value, disabled, oninput: (e) => set(e.target.value) });
  else if (v.type === "toggle") input = el("input", { type: "checkbox", checked: /^(1|true|on|yes)$/i.test(v.value), disabled, onchange: (e) => set(e.target.checked ? "1" : "0") });
  else input = el("input", { type: "color", value: /^#[0-9a-f]{6}$/i.test(v.value) ? v.value : "#000000", disabled, oninput: (e) => set(e.target.value) });
  const reset = el("button", { class: "link", text: "reset", title: "Back to the theme's default", onclick: () => call("setVariable", { file: t.file, name: v.name, value: null }).then(renderThemes) });
  return el("div", { class: "var" }, [el("label", { text: v.label }), input, v.value !== v.default ? reset : null]);
}

// ---- Updates ----------------------------------------------------------------------------------
let pollTimer = null;
async function renderUpdates() {
  const u = await call("getUpdates");
  const box = $("updates");
  box.hidden = !u.available.length && !u.installing;
  const rows = u.available.map((o) => el("div", { class: "upd" }, [
    el("span", { class: "grow", text: `${o.name} ${o.from ? o.from + " → " : ""}${o.to}` }),
    el("button", { class: "primary", text: "Update", disabled: u.installing, onclick: () => call("installUpdates", { which: o.id }).then(watch) }),
  ]));
  box.replaceChildren(el("h3", { text: u.installing ? "Installing…" : "Updates" }), ...rows,
    u.available.length > 1 ? el("div", { class: "row" }, [el("button", { text: "Update all", disabled: u.installing, onclick: () => call("installUpdates", { which: "all" }).then(watch) })]) : null);
  if (!$("tab-settings").hidden) renderSettings(u);
  return u;
}
function watch() {
  clearTimeout(pollTimer);
  renderUpdates().then((u) => {
    if (u.checking || u.installing) pollTimer = setTimeout(watch, 800);
    else renderThemes();
  });
}

// ---- Add --------------------------------------------------------------------------------------
$("browse").onclick = async () => {
  $("add-msg").textContent = "Loading…";
  let items;
  try { items = (await browse()).filter((m) => m.ok); } // a file that doesn't match its published hash isn't shown
  catch (e) { $("add-msg").textContent = "Couldn't load the marketplace."; return; }
  const have = new Map((await store.allThemes()).map((r) => [r.file, r]));
  $("add-msg").textContent = "";
  $("market").replaceChildren(...items.map((m) => {
    const mine = have.get(m.file);
    const label = !mine ? "Install" : mine.trusted === m.sha256 ? "Installed" : "Replace";
    const b = el("button", { class: label === "Install" ? "primary" : "", text: label, disabled: label === "Installed", onclick: async () => {
      b.disabled = true;
      await store.putTheme({ file: m.file, bytes: m.bytes.buffer, sha256: m.sha256, trusted: m.sha256, source: "marketplace", addedAt: Date.now() });
      await call("changed");
      b.textContent = "Installed";
      renderThemes();
    } });
    return el("div", { class: "market-item" }, [
      el("div", { class: "grow" }, [el("strong", { text: m.manifest.name }), " ", el("span", { class: "muted small", text: m.manifest.version }), el("div", { text: m.manifest.description })]),
      b,
    ]);
  }));
};
// A file picker closes an extension popup on some systems, so importing opens a small window.
$("import").onclick = () => chrome.windows.create({ url: chrome.runtime.getURL("pages/import.html"), type: "popup", width: 420, height: 260 });

// ---- Settings -----------------------------------------------------------------------------
// Edge keeps the same page at edge://extensions
const isEdge = (navigator.userAgentData?.brands || []).some((b) => /Edge/i.test(b.brand)) || / Edg\//.test(navigator.userAgent);
function openDetails() { chrome.tabs.create({ url: (isEdge ? "edge" : "chrome") + "://extensions/?id=" + chrome.runtime.id }); }
$("open-details").onclick = openDetails;
async function renderSettings(u) {
  u = u || await call("getUpdates");
  const on = data ? data.userScripts : true;
  $("us-status").textContent = on ? "On." : "Off: turn on “Allow user scripts” in the extension's details to run mods.";
  $("open-details").hidden = on;
  $("auto-check").checked = u.auto;
  const when = u.lastCheck && !u.checking ? " · " + new Date(u.lastCheck * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
  $("update-status").textContent = (u.message || "") + when;
  $("update-status").className = "small grow " + (u.error ? "bad" : "muted");
  $("check-now").disabled = u.checking || u.installing;
}
$("auto-check").onchange = (e) => call("setAutoCheck", { on: e.target.checked }).then(() => watch());
$("check-now").onclick = () => call("checkUpdates").then(() => watch());
$("diagnose").onclick = async () => {
  const tab = mode === "embedded" ? await chrome.tabs.getCurrent() : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  const teams = tab && /^https:\/\/(teams\.microsoft\.com|teams\.cloud\.microsoft|teams\.live\.com)\//.test(tab.url || "");
  if (!teams) { $("diag-msg").textContent = "Open the Teams tab first."; return; }
  try {
    const report = await chrome.tabs.sendMessage(tab.id, { kind: "push", push: "diagnose" });
    await navigator.clipboard.writeText(JSON.stringify({ extension: chrome.runtime.getManifest().version, ...report }, null, 1));
    $("diag-msg").textContent = `Copied (${report.surfaces.length} surfaces).`;
  } catch (e) { $("diag-msg").textContent = "Couldn't read that tab. Reload it and try again."; }
};
$("uninstall").replaceWith(twoStep("Remove Theames…", "Click again to remove", async () => {
  await call("uninstall").catch(() => {});
  chrome.management.uninstallSelf({ showConfirmDialog: true }).catch(() => {});
}, "danger"));

renderThemes().then(watch);
