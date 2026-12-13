import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useShell } from "../components/Shell";
import { Sheet, useDialogs } from "../components/Sheet";
import { Skeleton, Status } from "../components/ui";
import { Icon } from "../components/Icon";
import { get, post, signedInUser } from "../lib/api";
import { useSignOut } from "../lib/session";
import type { Dict } from "../lib/types";

const ROLE: Record<string, [string, string]> = { owner: ["Owner", "Everything, including staff and settings"], manager: ["Manager", "Orders, kitchen, menu, sales and history"], counter: ["Counter", "Take orders and collect payment"], kitchen: ["Kitchen", "See tasks and mark them done"] };
const ago = (ms: number) => new Date(ms).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Who can sign in to this shop, and as what. */
export function StaffAccounts() {
  const { show } = useShell(), [data, setData] = useState<Dict | null>(null), [edit, setEdit] = useState<Dict | null | undefined>(undefined);
  const load = useCallback(async () => { try { const r = await get("/api/staff"); if (r.error) throw new Error(r.error); setData(r); } catch (e) { show("Failed: " + (e as Error).message); } }, [show]);
  useEffect(() => { load(); }, [load]);
  if (!data) return <Skeleton n={2} />;
  return (
    <div className="stack">
      <div className="row"><h2 className="grow title">Staff sign-ins</h2><button className="btn sm" onClick={() => setEdit(null)}><Icon name="plus" />Add person</button></div>
      {!data.users.length && <p className="muted">Nobody has their own sign-in yet. Add yourself as an owner first, then your staff.</p>}
      {data.users.map((u: Dict) => (
        <button key={u.id} className="card compact" onClick={() => setEdit(u)}>
          <div className="orderline"><span className="label">{u.name}{u.id === data.me ? " (you)" : ""}</span><Status tone={u.active ? "success" : "error"}>{u.active ? ROLE[u.role][0] : "Disabled"}</Status></div>
          <div className="small muted">{u.username} · {u.lastLoginAt ? "last signed in " + ago(u.lastLoginAt) : "has not signed in yet"}</div>
        </button>
      ))}
      {edit !== undefined && <PersonSheet person={edit} first={!data.users.length} self={edit?.id === data.me} onClose={() => setEdit(undefined)} onSaved={() => { setEdit(undefined); show("Saved.", "success"); load(); }} />}
    </div>
  );
}

function PersonSheet({ person, first, self, onClose, onSaved }: { person: Dict | null; first: boolean; self: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: person?.name ?? "", username: person?.username ?? "", password: "", role: person?.role ?? (first ? "owner" : "counter"), active: person?.active ?? true });
  const [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(""); setBusy(true);
    try {
      const r = person ? await post("/api/staff/" + person.id, { name: f.name, role: f.role, active: f.active, ...(f.password ? { password: f.password } : {}) }) : await post("/api/staff", f);
      if (r.error) { setErr(r.error); setBusy(false); } else onSaved();
    } catch { setErr("Can't reach the shop."); setBusy(false); }
  }
  return (
    <Sheet onDismiss={onClose}>
      <h2 className="title">{person ? person.name : "Add a person"}</h2>
      <form className="stack" onSubmit={submit}>
        <label className="field"><span>Name</span><input required maxLength={40} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        {!person && <label className="field"><span>Username (to sign in with)</span><input required maxLength={30} autoCapitalize="none" autoComplete="off" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></label>}
        <label className="field"><span>{person ? "New password (leave empty to keep)" : "Password (at least 8 characters)"}</span><input type="password" required={!person} minLength={8} autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
        <div><div className="small muted">Role</div><div className="row wrap">{Object.entries(ROLE).map(([k, [label]]) => <button type="button" key={k} className={`chip ${f.role === k ? "on" : ""}`} aria-pressed={f.role === k} onClick={() => setF({ ...f, role: k })}>{label}</button>)}</div><p className="small muted">{ROLE[f.role][1]}</p></div>
        {person && !self && <label className="row"><span className="grow">Can sign in</span><input type="checkbox" className="switch" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /></label>}
        {err && <p className="late" role="alert">{err}</p>}
        <button className="btn block" disabled={busy}>Save</button>
      </form>
    </Sheet>
  );
}

/** Shared devices and every signed-in device, so the owner can end any of them. */
export function SecurityCard() {
  const { show } = useShell(), { confirm } = useDialogs(), [data, setData] = useState<Dict | null>(null);
  const load = useCallback(async () => { try { const r = await get("/api/security"); if (r.error) throw new Error(r.error); setData(r); } catch (e) { show("Failed: " + (e as Error).message); } }, [show]);
  useEffect(() => { load(); }, [load]);
  if (!data) return <Skeleton n={1} />;
  return (
    <div className="card stack tight">
      <h3 className="label">Security</h3>
      <label className="row"><span className="grow">Counter and kitchen phones can join with just the shop code</span><input type="checkbox" className="switch" checked={data.quickJoin}
        onChange={async (e) => { const r = await post("/api/security/quick-join", { on: e.target.checked }); if (r.error) show(r.error); load(); }} /></label>
      <p className="small muted">{data.quickJoin ? "Anyone who knows the shop code can open the counter or kitchen. Turn this off to require a staff sign-in." : "Every device needs a staff sign-in or the owner PIN."}</p>
      <h3 className="label">Signed-in devices</h3>
      {data.sessions.map((s: Dict) => <div key={s.id} className="orderline"><span>{s.name || (s.role === "owner" ? "Owner (PIN)" : `Shared ${s.role} device`)}<span className="small muted"> · {s.current ? "this device" : "active " + ago(s.lastSeenAt)}</span></span>
        {!s.current && <button className="chip" onClick={async () => { if (await confirm("Sign this device out?", "It will have to sign in again.", "Sign out")) { await post(`/api/security/sessions/${s.id}/end`); load(); } }}>Sign out</button>}</div>)}
    </div>
  );
}

/** The signed-in person's own password and sign-out. A device joined with the code or PIN can only be disconnected. */
export function AccountCard() {
  const { show } = useShell(), { confirm } = useDialogs(), signOut = useSignOut(), user = signedInUser();
  const [current, setCurrent] = useState(""), [password, setPassword] = useState("");
  async function change(e: FormEvent) {
    e.preventDefault();
    const r = await post("/api/account/password", { current, password });
    if (r.error) return show(r.error);
    setCurrent(""); setPassword(""); show("Password changed. Your other devices were signed out.", "success");
  }
  return (
    <div className="stack">
      {user && <form className="card stack tight" onSubmit={change}>
        <h3 className="label">{user.name} <span className="small muted">({user.username})</span></h3>
        <label className="field"><span>Current password</span><input type="password" required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
        <label className="field"><span>New password (at least 8 characters)</span><input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <button className="btn secondary block">Change password</button>
      </form>}
      <button className="btn secondary block" onClick={async () => { if (await confirm(user ? "Sign out?" : "Disconnect?", user ? "You'll need your username and password to come back." : "You'll need the shop code (and owner PIN) to come back.", user ? "Sign out" : "Disconnect")) signOut(); }}>{user ? "Sign out" : "Disconnect this device"}</button>
    </div>
  );
}
