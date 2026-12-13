import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Banner, ROLES, type Tone } from "./ui";
import { Icon } from "./Icon";
import { get, openEvents, setRole, setServer, ls, signedInUser } from "../lib/api";
import { Empty } from "./ui";
import { replayTour } from "../lib/tour";
import { useEnterRole, useSignOut } from "../lib/session";
import type { Dict, Role } from "../lib/types";
import { nextTheme, setTheme, themeMode } from "../lib/theme";
import { useNavigate } from "react-router-dom";

interface ShellApi { show: (m: string, tone?: Tone) => void; clear: () => void; setShop: (n: string) => void }
const Ctx = createContext<ShellApi>(null as unknown as ShellApi);
const OnlineCtx = createContext<(ok: boolean) => void>(() => {});
export const useShell = () => useContext(Ctx);

/** Live server events. The handler can change on every render; the connection stays open. */
export function useEvents(on: (e: Dict) => void) {
  const setOnline = useContext(OnlineCtx), h = useRef(on); h.current = on;
  useEffect(() => { const es = openEvents((e) => h.current(e), setOnline); return () => es.close(); }, [setOnline]);
}

/** The frame every role screen shares: top corner (shop name, role switcher), banners, and the page itself. */
export function Shell({ role, className = "", children }: { role: Role; className?: string; children: (api: ShellApi) => ReactNode }) {
  const [offline, setOffline] = useState(false), [msg, setMsg] = useState<{ text: string; tone: Tone } | null>(null), [shop, setShop] = useState("");
  const show = useCallback((text: string, tone: Tone = "error") => setMsg({ text, tone }), []);
  const clear = useCallback(() => setMsg(null), []);
  const api = useMemo(() => ({ show, clear, setShop }), [show, clear]);
  const online = useCallback((ok: boolean) => setOffline(!ok), []);
  // this tab uses this role's token. Opening a role by its address with no sign-in yet goes through the same shop code / PIN step as the switcher.
  const enter = useEnterRole(), signOut = useSignOut(), [ready, setReady] = useState(false), staff = signedInUser();
  const unlock = useCallback(async () => {
    try { const m = await get("/api/mode"); ls.set("multi", m.multi ? "1" : "0"); } catch { /* offline: fall through with what we know */ }
    if (ls.get("multi") !== "1" || ls.get("tok_" + role)) { setRole(role); setReady(true); return; }
    const err = await enter(role); if (err) show(err);
    if (ls.get("tok_" + role)) setReady(true);
  }, [role, enter, show]);
  useEffect(() => { unlock(); }, [unlock]);
  return (
    <Ctx.Provider value={api}><OnlineCtx.Provider value={online}>
      <div className={`app ${className}`}>
        <TopBar role={role} shop={shop} onError={show} />
        <div id="banners">
          {offline && <Banner text="Offline. Trying to reconnect..." tone="warning" />}
          {msg && <Banner text={msg.text} tone={msg.tone} action="OK" onAction={clear} />}
        </div>
        {ready ? children(api) : staff && !ls.get("tok_" + role) ? <div className="scroll"><Empty icon={ROLES[role].icon} title={`${ROLES[role].label} isn't part of your role`} body={`You are signed in as ${staff.name}. Ask the owner if you need this screen.`}><button className="btn" onClick={signOut}>Sign in as someone else</button></Empty></div> : <div className="scroll"><Empty icon={ROLES[role].icon} title={`${ROLES[role].label} needs a sign-in`} body={role === "owner" ? "Enter the owner PIN to open sales, menu and settings." : "Join the shop to open this screen."}><button className="btn" onClick={unlock}>{role === "owner" ? "Enter PIN" : "Join the shop"}</button></Empty></div>}
      </div>
    </OnlineCtx.Provider></Ctx.Provider>
  );
}

function TopBar({ role, shop, onError }: { role: Role; shop: string; onError: (m: string) => void }) {
  const [open, setOpen] = useState(false), [mode, setMode] = useState(themeMode()), ref = useRef<HTMLDivElement>(null), nav = useNavigate(), enter = useEnterRole();
  useEffect(() => { const f = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); }; document.addEventListener("click", f); return () => document.removeEventListener("click", f); }, []);
  async function go(k: string) {
    setOpen(false);
    if (k === "tour") return replayTour();
    if (k === "theme") { setTheme(nextTheme()); setMode(themeMode()); return; }
    if (k === "server") { if (setServer(true)) location.reload(); return; }
    if (k === "start") { ls.del("role"); nav("/?pick"); return; }
    if (k !== role) { const err = await enter(k as Role); if (err) onError(err); }
  }
  return (
    <div id="top" className="top" ref={ref}>
      <span className="name">{shop || "Chitragupta for Shops"}</span><span className="role">{ROLES[role].label}</span>
      <button className="iconbtn" aria-label="Switch to Counter, Kitchen or Owner" aria-expanded={open} onClick={() => setOpen((o) => !o)}><Icon name="swap" /></button>
      <div className={`menu ${open ? "" : "hide"}`}>
        {(Object.entries(ROLES) as [Role, (typeof ROLES)[Role]][]).map(([k, r]) => <button key={k} onClick={() => go(k)}><Icon name={r.icon} /><span>{r.label}{k === role ? " ✓" : ""}</span></button>)}
        <hr /><button onClick={() => go("theme")}>Theme: {mode}</button><button onClick={() => go("tour")}>Take the tour</button><button onClick={() => go("server")}>Change server</button><button onClick={() => go("start")}>Start screen</button>
      </div>
    </div>
  );
}
