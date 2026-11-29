// Web versions of the Android components (android/.../ui/components and ui/shell), shared by every page.
import { recordWav, post, setServer } from "/common.js";

export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  del: (k) => { try { localStorage.removeItem(k); } catch {} },
};

const PATHS = {
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="1"/>',
  keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M4 12l5 5L20 6"/>', checkCircle: '<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>',
  swap: '<path d="M4 8h16M16 4l4 4-4 4M20 16H4M8 12l-4 4 4 4"/>',
  send: '<path d="M3 11l18-8-8 18-2-8z"/>', speaker: '<path d="M4 9h4l5-4v14l-5-4H4zM17 9a4 4 0 0 1 0 6M20 6a8 8 0 0 1 0 12"/>',
  backspace: '<path d="M8 5h13v14H8l-6-7zM11 9l6 6M17 9l-6 6"/>', back: '<path d="M20 12H4M10 6l-6 6 6 6"/>',
  home: '<path d="M3 11l9-8 9 8M5 10v10h14V10"/>', box: '<path d="M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/>',
  store: '<path d="M4 9l1-5h14l1 5M4 9h16M5 9v11h14V9M9 20v-6h6v6"/>',
  counter: '<rect x="4" y="12" width="16" height="9" rx="2"/><path d="M8 12V8h8v4M9 3h6v5M8 16h.01M12 16h.01M16 16h.01"/>',
  kitchen: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M5 10h14M9 6v1M9 13v3"/>',
  owner: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h9"/>',
  share: '<circle cx="6" cy="12" r="3"/><circle cx="18" cy="5" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.7 10.7l6.6-4.3M8.7 13.3l6.6 4.3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>', warning: '<path d="M12 4l10 17H2zM12 10v4M12 17h.01"/>',
  error: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16h.01"/>',
};
export const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${PATHS[name] || ""}</svg>`;

/** Our own mark: a shopping bag with a voice waveform inside. */
export const logo = (size = 112, bag = "#fff", wave = "#00baf2") => `<svg viewBox="0 0 96 96" style="width:${size}px;height:${size}px;stroke:none" aria-hidden="true"><rect x="20" y="34" width="56" height="48" rx="10" fill="${bag}"/><path d="M34 40C34 14 62 14 62 40" fill="none" stroke="${bag}" stroke-width="6" stroke-linecap="round"/><path d="M31 53v10M39.5 47v22M48 41v34M56.5 47v22M65 53v10" fill="none" stroke="${wave}" stroke-width="4.5" stroke-linecap="round"/></svg>`;

export const status = (text, tone = "", ic) => `<span class="status ${tone ? tone + "-tone" : ""}">${ic ? icon(ic) : ""}${esc(text)}</span>`;
export const empty = (title, body, ic, action = "") => `<div class="empty">${ic ? `<div class="badge">${icon(ic)}</div>` : ""}<h2 class="title">${esc(title)}</h2><p class="muted">${esc(body)}</p>${action}</div>`;
export const skeleton = (n = 4) => `<div class="stack">${'<div class="skeleton"></div>'.repeat(n)}</div>`;
const BANNER_ICON = { success: "checkCircle", warning: "warning", error: "error", info: "info" };
export const banner = (text, tone = "info", action) => `<div class="banner ${tone}-tone" role="status">${icon(BANNER_ICON[tone])}<span>${esc(text)}</span>${action ? `<button data-dismiss>${esc(action)}</button>` : ""}</div>`;

/** Banners under the top bar: an offline warning plus one dismissible message. */
export function banners(el) {
  let offline = false, msg = null, tone = "error";
  const draw = () => { el.innerHTML = (offline ? banner("Offline. Trying to reconnect...", "warning") : "") + (msg ? banner(msg, tone, "OK") : ""); };
  el.addEventListener("click", (e) => { if (e.target.closest("[data-dismiss]")) { msg = null; draw(); } });
  return {
    show: (m, t = "error") => { msg = m; tone = t; draw(); },
    clear: () => { msg = null; draw(); },
    online: (ok) => { offline = !ok; draw(); },
  };
}

/** Bottom sheet (like ModalBottomSheet). onDismiss runs only when the person closes it, not when the page calls close(). */
export function sheet(onDismiss, kind = "sheet") {
  const d = document.createElement("dialog"); d.className = kind;
  d.innerHTML = (kind === "sheet" ? '<div class="handle"></div>' : "") + '<div class="body"></div>';
  document.body.append(d); d.showModal();
  const body = d.querySelector(".body"), close = () => { if (d.isConnected) { d.close(); d.remove(); } };
  const dismiss = () => { close(); onDismiss?.(); };
  d.addEventListener("cancel", (e) => { e.preventDefault(); dismiss(); });
  d.addEventListener("close", () => { if (d.isConnected) dismiss(); });
  d.addEventListener("click", (e) => { if (e.target === d) dismiss(); });
  return { el: body, close, set: (html) => { body.innerHTML = html; }, get open() { return d.isConnected; } };
}

export function confirmDialog(title, text, ok = "OK") {
  return new Promise((done) => {
    const s = sheet(() => done(false), "alert");
    s.set(`<h2 class="title">${esc(title)}</h2><p class="muted">${esc(text)}</p><div class="row" style="justify-content:flex-end"><button class="btn tertiary sm" data-no>Cancel</button><button class="btn sm" data-yes>${esc(ok)}</button></div>`);
    s.el.querySelector("[data-no]").onclick = () => { s.close(); done(false); };
    s.el.querySelector("[data-yes]").onclick = () => { s.close(); done(true); };
  });
}

/** One text value in a sheet; resolves null if closed. */
export function askText(title, label, value = "", attrs = "") {
  return new Promise((done) => {
    const s = sheet(() => done(null));
    s.set(`<h2 class="title">${esc(title)}</h2><form class="stack"><label class="field"><span>${esc(label)}</span><input value="${esc(value)}" ${attrs}></label><button class="btn block">Save</button></form>`);
    s.el.querySelector("form").onsubmit = (e) => { e.preventDefault(); const v = s.el.querySelector("input").value; s.close(); done(v); };
    s.el.querySelector("input").focus();
  });
}

/** Dots + number pad. Calls onChange with the digits typed so far; also accepts a hardware keyboard. */
export function pinPad(el, onChange, max = 6) {
  let v = "";
  el.classList.add("stack", "loose"); el.tabIndex = 0;
  el.innerHTML = `<div class="dots" aria-live="polite">${"<i></i>".repeat(max)}</div><div class="pad">${["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"].map((k) => k === "" ? "<span></span>" : `<button type="button" data-k="${k}" aria-label="${k === "⌫" ? "Delete" : k}">${k === "⌫" ? icon("backspace") : k}</button>`).join("")}</div>`;
  const set = (next) => { v = next; el.querySelectorAll(".dots i").forEach((d, i) => d.classList.toggle("on", i < v.length)); onChange(v); };
  const press = (k) => set(k === "⌫" ? v.slice(0, -1) : v.length < max ? v + k : v);
  el.onclick = (e) => { const k = e.target.closest("[data-k]")?.dataset.k; if (k) press(k); };
  el.onkeydown = (e) => { if (/^\d$/.test(e.key)) press(e.key); else if (e.key === "Backspace") press("⌫"); };
  return { reset: () => set(""), get value() { return v; } };
}

export function askPin() {
  return new Promise((done) => {
    const s = sheet(() => done(null));
    s.set(`<div class="center-col"><h2 class="title">Owner PIN</h2><p class="muted">Sales, menu and settings are protected.</p></div><div id="pinpad"></div><button class="btn block" id="unlock" disabled>Unlock</button>`);
    const btn = s.el.querySelector("#unlock"), el = s.el.querySelector("#pinpad");
    const pad = pinPad(el, (v) => (btn.disabled = v.length < 4));
    const go = () => { if (pad.value.length < 4) return; const v = pad.value; s.close(); done(v); };
    btn.onclick = go; el.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); }); el.focus();
  });
}

/** Tap to speak, tap again to stop (stops by itself just under the 30 s speech-to-text limit). */
export function micButton(btn, onAudio, onError) {
  let release = null;
  const set = (state) => {
    btn.dataset.state = state;
    btn.setAttribute("aria-label", state === "idle" ? "Tap to speak" : state === "listening" ? "Listening, tap to stop" : "Working on it");
    btn.innerHTML = state === "processing" ? '<span class="spinner"></span>' : icon(state === "listening" ? "stop" : "mic");
  };
  set("idle");
  btn.addEventListener("click", async () => {
    if (btn.dataset.state === "processing") return;
    if (release) return release();
    const stopped = new Promise((r) => (release = r)), timer = setTimeout(() => release?.(), 28000);
    set("listening");
    try { const wav = await recordWav(stopped); release = null; set("processing"); await onAudio(wav); }
    catch (e) { onError(/Hold the microphone/.test(e.message) ? "That was too short. Tap, speak, then tap again." : "Microphone: " + e.message); }
    finally { clearTimeout(timer); release = null; set("idle"); }
  });
}

export const ROLES = { counter: { label: "Counter", icon: "counter", blurb: "Take orders by voice and collect payment" }, kitchen: { label: "Kitchen", icon: "kitchen", blurb: "See tasks and mark them done" }, owner: { label: "Owner", icon: "owner", blurb: "Sales, menu, team and shop settings" } };

export const choice = (key, title, body, ic, selected = false) => `<button type="button" class="card choice ${selected ? "selected" : ""}" data-choice="${esc(key)}"><span class="badge">${icon(ic)}</span><span class="grow"><span class="label">${esc(title)}</span><br><span class="${selected ? "" : "muted"}">${esc(body)}</span></span>${selected ? icon("check") : ""}</button>`;

/** Open a role on this device. Multi-shop devices sign in first (shop code, plus the PIN for the owner). Returns an error message or null. */
export async function enterRole(role, pin) {
  if (ls.get("multi") === "1" && !ls.get("tok_" + role)) {
    const code = ls.get("code"); if (!code) { location.href = "index.html?pick"; return null; }
    if (role === "owner" && pin === undefined) { pin = await askPin(); if (pin === null) return null; }
    let r; try { r = await post("/api/join", { code, role, pin }); } catch { return "Can't reach the shop."; }
    if (r.error) return r.error;
    ls.set("tok_" + role, r.token);
  }
  ls.set("role", role); try { sessionStorage.setItem("role", role); } catch {}
  location.href = role + ".html"; return null;
}
export function signOut() { ["code", "role", "tok_counter", "tok_kitchen", "tok_owner", "kwho"].forEach(ls.del); try { sessionStorage.removeItem("role"); } catch {} location.href = "index.html?pick"; }

/** The top corner: shop name, current role and the quiet role switcher. Returns a setter for the shop name. */
export function topBar(el, role, onError) {
  if (ls.get("multi") !== "1" || ls.get("tok_" + role)) { ls.set("role", role); try { sessionStorage.setItem("role", role); } catch {} }   // this tab uses this role's token
  el.className = "top";
  el.innerHTML = `<span class="name">Chitragupta for Shops</span><span>${ROLES[role].label}</span><button class="iconbtn" aria-label="Switch to Counter, Kitchen or Owner" aria-expanded="false">${icon("swap")}</button><div class="menu hide">${Object.entries(ROLES).map(([k, r]) => `<button data-go="${k}">${icon(r.icon)}<span>${r.label}${k === role ? " ✓" : ""}</span></button>`).join("")}<hr><button data-go="server">Change server</button><button data-go="start">Start screen</button></div>`;
  const menu = el.querySelector(".menu"), toggle = el.querySelector(".iconbtn");
  const show = (on) => { menu.classList.toggle("hide", !on); toggle.setAttribute("aria-expanded", on); };
  toggle.onclick = () => show(menu.classList.contains("hide"));
  document.addEventListener("click", (e) => { if (!el.contains(e.target)) show(false); });
  menu.onclick = async (e) => {
    const go = e.target.closest("[data-go]")?.dataset.go; if (!go) return; show(false);
    if (go === "server") { if (setServer(true)) location.reload(); return; }
    if (go === "start") { ls.del("role"); location.href = "index.html?pick"; return; }
    if (go !== role) { const err = await enterRole(go); if (err) onError?.(err); }
  };
  return (name) => (el.querySelector(".name").textContent = name);
}

export async function copyText(text) { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } }
export async function shareCode(shop, code) {
  const text = `Join ${shop} on Chitragupta for Shops. Shop code: ${code}`;
  if (navigator.share) { try { await navigator.share({ text }); } catch {} return null; }
  return (await copyText(text)) ? "Invite copied." : "Sharing isn't available here. Shop code: " + code;
}
export const clockTime = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
