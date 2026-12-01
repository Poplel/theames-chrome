// Page world, document_start, before bootstrap.js: connects bootstrap.js to the extension through
// the private port relay.js hands over (taken before any Teams script can see it).
//  - The Theames item in Teams' "…" menu opens the extension's own popup page in the page (a frame
//    Teams' scripts can't reach into), for installs where the toolbar isn't reachable (a Teams web
//    app). If Teams won't allow the frame, it opens in a small window instead.
//  - Surfaces: bootstrap.js also learns Teams-on-the-web's own surface colours.
//  - The tab's icon follows the selected theme icon.
(function () {
  if (window.__theamesShim) return;
  window.__theamesShim = true;
  window.__theamesAdaptiveSurfaces = true;
  var port = null, queue = [], waiting = {}, seq = 0, panelUrl = null;

  window.addEventListener("message", function take(e) {
    if (port || e.source !== window || !e.data || !e.data.__theamesPort || !e.ports || !e.ports[0]) return;
    e.stopImmediatePropagation();
    window.removeEventListener("message", take, true);
    panelUrl = e.data.panel;
    port = e.ports[0];
    port.onmessage = function (m) {
      var d = m.data || {};
      if (d.push) return onPush(d);
      var w = waiting[d.id]; if (w) { delete waiting[d.id]; w(d.res); }
    };
    queue.splice(0).forEach(function (q) { port.postMessage(q); });
  }, true);

  function ask(action, payload) {
    return new Promise(function (resolve) {
      var id = ++seq, msg = { id: id, msg: { action: action, payload: payload == null ? null : payload } };
      waiting[id] = resolve;
      if (port) port.postMessage(msg); else queue.push(msg);
    });
  }

  // bootstrap.js -> the extension (a page may only read: the theme, update status, its mods)
  window.__theamesSend = function (raw) {
    var req = JSON.parse(raw);
    ask(req.action, req.payload).then(function (res) {
      res = res || {};
      if (typeof window.__theamesOnResponse === "function")
        window.__theamesOnResponse(JSON.stringify({ id: req.id, ok: !!res.ok, data: res.data, error: res.error }));
    });
  };
  window.__theamesLoadMods = function (files) { return ask("__loadMods", { files: files }); };

  // ---- the panel: the extension's popup page, in the page ------------------------------------
  var reloadAfterClose = false;
  function closePanel() {
    var p = document.getElementById("theames-panel");
    if (p) p.remove();
    document.removeEventListener("keydown", onKey, true);
    if (reloadAfterClose) location.reload();
  }
  function onKey(e) { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePanel(); } }
  window.__theamesExternalPanel = function () {
    if (document.getElementById("theames-panel") || !panelUrl) return;
    var url = panelUrl + "?embedded=1";
    var overlay = document.createElement("div");
    overlay.id = "theames-panel";
    overlay.style.cssText = "position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45)";
    var box = document.createElement("div");
    box.style.cssText = "position:relative;width:440px;max-width:94vw;height:620px;max-height:90vh;border-radius:12px;overflow:hidden;box-shadow:0 16px 50px rgba(0,0,0,.6);background:#1f1f23";
    var frame = document.createElement("iframe");
    frame.setAttribute("title", "Theames");
    frame.style.cssText = "width:100%;height:100%;border:0;display:block";
    overlay.addEventListener("click", function (e) { if (e.target === overlay) closePanel(); });
    box.appendChild(frame); overlay.appendChild(box);
    document.body.appendChild(overlay);
    document.addEventListener("keydown", onKey, true);
    // Teams' policy may forbid the frame: then the same page opens in a small window
    var loaded = false;
    frame.addEventListener("load", function () { loaded = true; });
    var blocked = function (e) {
      if (!/frame-src|child-src|default-src/.test(e.violatedDirective || "") || String(e.blockedURI || "").indexOf("chrome-extension") !== 0) return;
      useWindow();
    };
    function useWindow() {
      document.removeEventListener("securitypolicyviolation", blocked, true);
      if (!overlay.isConnected) return;
      overlay.remove();
      document.removeEventListener("keydown", onKey, true);
      ask("__openPanelWindow");
    }
    document.addEventListener("securitypolicyviolation", blocked, true);
    setTimeout(function () { if (!loaded) useWindow(); }, 4000);
    frame.src = url;
  };
  // the panel page asks to be closed (its own Escape)
  window.addEventListener("message", function (e) {
    if (panelUrl && e.origin === new URL(panelUrl).origin && e.data && e.data.theames === "close") closePanel();
  });

  // ---- the extension -> this page ---------------------------------------------------------------
  function onPush(d) {
    if (d.push === "apply" && typeof window.__theamesApplyTheme === "function") { lastVersion = null; window.__theamesApplyTheme(); updateIcon(); }
    if (d.push === "reload") { if (document.getElementById("theames-panel")) reloadAfterClose = true; else location.reload(); }
    if (d.push === "uninstall") cleanup();
    if (d.push === "diagnose") port.postMessage({ reply: d.ref, report: diagnose() });
  }
  function cleanup() {
    try { window.__theamesCleanup && window.__theamesCleanup(); } catch (e) {}
    ["theames-background", "theames-chats", "theames-transparency", "theames-update-prompt", "theames-panel"].forEach(function (id) { var s = document.getElementById(id); if (s) s.remove(); });
    setIcon(null);
  }

  // changes made while this tab wasn't listening: re-apply when the extension's version moves
  var lastVersion = null;
  function poll() {
    ask("__events").then(function (res) {
      var ev = res && res.ok && res.data;
      if (ev) {
        if (lastVersion !== null && ev.version !== lastVersion) {
          if (typeof window.__theamesApplyTheme === "function") window.__theamesApplyTheme();
          updateIcon();
        }
        lastVersion = ev.version;
      }
      setTimeout(poll, 5000);
    });
  }
  setTimeout(poll, 1500);

  // ---- the tab icon -------------------------------------------------------------------------------
  // Teams swaps its own icon (e.g. for unread messages); while a theme icon is on, every icon link
  // Teams sets points at ours instead, and gets its own address back when the theme icon is off.
  var iconUrl = null, iconObs = null;
  function isIcon(n) { return n && n.tagName === "LINK" && /(^|\s)icon(\s|$)/i.test(n.getAttribute("rel") || ""); }
  function point(link) {
    if (!link.hasAttribute("data-theames-orig")) link.setAttribute("data-theames-orig", link.getAttribute("href") || "");
    if (link.getAttribute("href") !== iconUrl) link.setAttribute("href", iconUrl);
  }
  function setIcon(url) {
    iconUrl = url;
    var links = [].slice.call(document.querySelectorAll("link[rel~=icon], link[rel~=Icon]"));
    if (!url) {
      if (iconObs) { iconObs.disconnect(); iconObs = null; }
      links.forEach(function (l) {
        if (l.id === "theames-favicon") return l.remove();
        if (l.hasAttribute("data-theames-orig")) { l.setAttribute("href", l.getAttribute("data-theames-orig")); l.removeAttribute("data-theames-orig"); }
      });
      return;
    }
    if (!links.length) {
      var own = document.createElement("link");
      own.id = "theames-favicon"; own.rel = "icon";
      (document.head || document.documentElement).appendChild(own);
      links = [own];
    }
    links.forEach(point);
    if (!iconObs) {
      iconObs = new MutationObserver(function (muts) {
        if (!iconUrl) return;
        muts.forEach(function (m) {
          if (m.type === "attributes" && isIcon(m.target) && m.target.getAttribute("href") !== iconUrl) {
            m.target.setAttribute("data-theames-orig", m.target.getAttribute("href") || "");
            m.target.setAttribute("href", iconUrl);
          }
          [].forEach.call(m.addedNodes || [], function (n) { if (isIcon(n)) point(n); });
        });
      });
      iconObs.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["href"] });
    }
  }
  function updateIcon() {
    ask("getIcon").then(function (res) { setIcon(res && res.ok ? res.data : null); });
  }
  updateIcon();

  // "Copy layout report": the page's big surfaces and what Theames made of them. Structure only
  // (tags, data-tid, roles, class names, sizes, colours): never any text, names or messages.
  function diagnose() {
    var vw = innerWidth, vh = innerHeight, out = [], tids = {};
    var all = document.body ? document.body.getElementsByTagName("*") : [];
    for (var i = 0; i < all.length && i < 30000; i++) {
      var el = all[i], tid = el.getAttribute("data-tid");
      if (tid) tids[tid] = (tids[tid] || 0) + 1;
      var r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      var big = (r.width >= vw * 0.25 && r.height >= 20) || (r.height >= vh * 0.25 && r.width >= 20) || r.width * r.height >= vw * vh * 0.01;
      if (!big || out.length >= 500) continue;
      var cs = getComputedStyle(el);
      if (cs.backgroundColor === "rgba(0, 0, 0, 0)" && cs.backgroundImage === "none" && !tid) continue;
      out.push({
        tag: el.tagName.toLowerCase(), tid: tid || undefined, role: el.getAttribute("role") || undefined,
        cls: (typeof el.className === "string" ? el.className : "").split(/\s+/).filter(function (c) { return /^(fui-|ui-|app-|ts-)/.test(c); }).slice(0, 4).join(" ") || undefined,
        box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
        bg: cs.backgroundColor, img: cs.backgroundImage !== "none" ? "yes" : undefined,
        cleared: el.hasAttribute("data-theames-clear") || undefined
      });
    }
    return {
      when: new Date().toISOString(), path: location.hostname + location.pathname, viewport: [vw, vh],
      theme: document.documentElement.getAttribute("data-theames-transparent") != null ? "see-through" : "off",
      surfaces: out, tids: tids
    };
  }
})();
