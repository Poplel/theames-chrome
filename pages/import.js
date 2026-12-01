import { openTheame, sha256Hex } from "../lib/theame.js";
import * as store from "../lib/store.js";

const $ = (id) => document.getElementById(id);
async function importFiles(files) {
  const added = [];
  for (const file of files) {
    try {
      if (!/\.theame$/i.test(file.name)) throw new Error("not a .theame file");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const t = await openTheame(file.name, bytes); // a valid archive and manifest
      const sha = await sha256Hex(bytes);
      await store.putTheme({ file: file.name, bytes: bytes.buffer, sha256: sha, trusted: sha, source: "file", addedAt: Date.now() });
      added.push(t.manifest.name);
    } catch (e) { $("msg").textContent = `${file.name}: ${e.message}`; $("msg").className = "msg bad"; return; }
  }
  if (!added.length) return;
  await chrome.runtime.sendMessage({ kind: "popup", action: "changed" });
  $("msg").textContent = "Added " + added.join(", ");
  $("msg").className = "msg ok";
  setTimeout(() => window.close(), 1200);
}
$("pick").onclick = () => $("file").click();
$("file").onchange = (e) => importFiles([...e.target.files]);
const drop = $("drop");
drop.ondragover = (e) => { e.preventDefault(); drop.style.outline = "2px solid var(--accent)"; };
drop.ondragleave = () => (drop.style.outline = "");
drop.ondrop = (e) => { e.preventDefault(); drop.style.outline = ""; importFiles([...e.dataTransfer.files]); };
