// Isolated world, document_start: gives the page-world shim a private MessageChannel port (handed
// over before any Teams script runs), relays its requests to the service worker, and passes the
// extension's pushes (apply now, uninstall, diagnose) to it.
(() => {
  const ch = new MessageChannel();
  const replies = new Map();
  let ref = 0;
  ch.port1.onmessage = async (e) => {
    const d = e.data || {};
    if (d.reply) { const r = replies.get(d.reply); if (r) { replies.delete(d.reply); r(d.report); } return; }
    const { id, msg } = d;
    let res;
    try { res = await chrome.runtime.sendMessage({ kind: "req", action: msg.action, payload: msg.payload }); }
    catch (err) { res = { ok: false, error: String(err && err.message || err) }; }
    ch.port1.postMessage({ id, res: res || { ok: false, error: "no reply from the Theames extension" } });
  };
  window.postMessage({ __theamesPort: 1, panel: chrome.runtime.getURL("pages/popup.html") }, location.origin, [ch.port2]);

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !msg || msg.kind !== "push") return;
    if (msg.push === "diagnose") {
      const r = ++ref;
      replies.set(r, reply);
      ch.port1.postMessage({ push: "diagnose", ref: r });
      return true;
    }
    ch.port1.postMessage({ push: msg.push });
  });
})();
