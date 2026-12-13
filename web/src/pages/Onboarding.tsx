import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Banner, Choice, ROLES, copyText, shareCode } from "../components/ui";
import { Icon, Logo } from "../components/Icon";
import { PinPad, type PinPadHandle } from "../components/PinPad";
import { base, get, ls, post, setRole as keepRole, setServer, signedInUser, startUserSession } from "../lib/api";
import { startTour, type Step } from "../lib/tour";
import { useEnterRole, useSignOut } from "../lib/session";
import type { Role } from "../lib/types";

interface Mode { multi: boolean; types: { id: string; label: string }[]; demo?: { code: string; pin: string } }
type Screen = { s: "welcome"; problem?: string } | { s: "roles" } | { s: "setup" } | { s: "signin" } | { s: "join" } | { s: "type"; sel?: string } | { s: "details"; profile: string } | { s: "ready"; shop: { name: string; code: string } };

const INTRO: Step[] = [
  { title: "Welcome", body: "Chitragupta takes shop orders by voice. First, let's sign this device in to a shop. It takes under a minute." },
  { sel: "#start", title: "Start here", body: "Tap <b>Get started</b> to join a shop that already exists, or to create your own." },
];
const BLURB: Record<string, [string, string]> = { canteen: ["store", "Customers pay first, then the kitchen cooks"], tiffin: ["store", "Counter orders pay first, phone orders pay at pickup"], restaurant: ["kitchen", "Orders go to the kitchen, pay after"], kirana: ["counter", "Pickers pack the order, pay when it's ready"] };
const changeServer = () => { if (setServer(true)) location.reload(); };
// once per screen; skippable; ignores steps not on screen
const useGuide = (key: string, steps: Step[]) => useEffect(() => { const t = setTimeout(() => startTour(key, steps), 450); return () => clearTimeout(t); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [key]);

function Frame({ title, subtitle, back, step, err, footer, children }: { title: string; subtitle?: string; back?: (() => void) | null; step?: [number, number]; err?: string; footer?: ReactNode; children: ReactNode }) {
  return (
    <div className="page">
      <header>
        {back ? <button className="iconbtn" aria-label="Back" onClick={back}><Icon name="back" /></button> : <span style={{ width: 40 }} />}
        {step && <><div className="steps" role="img" aria-label={`Step ${step[0]} of ${step[1]}`}>{Array.from({ length: step[1] }, (_, i) => <i key={i} className={i < step[0] ? "on" : ""} />)}</div><span className="stepno small muted">{step[0]} of {step[1]}</span></>}
      </header>
      <div className="scroll stack"><h1 className="display frame-title">{title}</h1><p className="muted frame-sub">{subtitle}</p>{children}</div>
      <footer>
        <div id="err">{err && <Banner text={err} tone="error" />}</div>
        {footer}
        <p className="credit">Built by GOLLA BHARATH · <a href="mailto:gollabharath2007@gmail.com">gollabharath2007@gmail.com</a> · <a href="tel:+919059158791">9059158791</a></p>
      </footer>
    </div>
  );
}

const RoleCards = ({ selected, onPick }: { selected?: string | null; onPick: (r: Role) => void }) => (
  <div className="stack" id="rolecards">{(Object.entries(ROLES) as [Role, (typeof ROLES)[Role]][]).map(([k, r]) => <Choice key={k} id={k} title={r.label} body={r.blurb} icon={r.icon} selected={k === selected} onClick={() => onPick(k)} />)}</div>
);

function BrandPanel() {
  return (
    <aside className="onb-brand" aria-hidden="true">
      <span className="mark"><Logo size={44} /></span><h2 className="display">Chitragupta for Shops</h2><p className="tagline">Speak the order. We do the rest.</p>
      <ul className="points">{POINTS.map(([ic, t]) => <li key={t}><span className="badge"><Icon name={ic} /></span>{t}</li>)}</ul>
    </aside>
  );
}

export function Onboarding() {
  const [params] = useSearchParams(), picking = params.has("pick");
  const [mode, setMode] = useState<Mode | null>(null), [shopName, setShopName] = useState(""), [screen, setScreen] = useState<Screen | null>(null);
  useEffect(() => {
    (async () => {
      try {
        const m: Mode & { error?: string } = await get("/api/mode"); if (m.error) throw new Error(m.error);
        ls.set("multi", m.multi ? "1" : "0"); setMode(m);
        if (!m.multi) { try { setShopName((await get("/api/config")).menu.shop); } catch { /* shop name is optional */ } }
        setScreen(picking && (!m.multi || ls.get("code")) ? { s: "roles" } : picking ? { s: "setup" } : { s: "welcome" });
      } catch (e) { setScreen({ s: "welcome", problem: `Can't reach ${base() || location.origin}: ${(e as Error).message}` }); }
    })();
  }, [picking]);
  if (!screen) return <div className="app" id="app"><div className="page welcome"><div className="hero"><Logo /></div></div></div>;
  const go = setScreen;
  return (
    <div className={`app onb ${screen.s === "welcome" ? "is-welcome" : ""}`} id="app">
      {screen.s !== "welcome" && <BrandPanel />}
      {screen.s === "welcome" && <Welcome problem={screen.problem} demo={mode?.demo} onStart={() => (screen.problem ? location.reload() : mode?.multi ? go({ s: "setup" }) : go({ s: "roles" }))} />}
      {screen.s === "roles" && mode && <Roles mode={mode} shopName={shopName} back={mode.multi ? null : () => go({ s: "welcome" })} onSetup={() => go({ s: "setup" })} />}
      {screen.s === "setup" && <Setup back={() => go({ s: "welcome" })} onSignIn={() => go({ s: "signin" })} onJoin={() => go({ s: "join" })} onCreate={() => go({ s: "type" })} />}
      {screen.s === "signin" && <SignIn back={() => go({ s: "setup" })} />}
      {screen.s === "join" && mode && <Join mode={mode} back={() => go({ s: "setup" })} />}
      {screen.s === "type" && mode && <ShopType types={mode.types} sel={screen.sel} back={() => go({ s: "setup" })} onPick={(sel) => go({ s: "type", sel })} onNext={(profile) => go({ s: "details", profile })} />}
      {screen.s === "details" && <Details profile={screen.profile} back={() => go({ s: "type", sel: screen.profile })} onDone={(shop) => go({ s: "ready", shop })} />}
      {screen.s === "ready" && <Ready shop={screen.shop} />}
    </div>
  );
}

const POINTS = [
  ["mic", "Speak the order in Telugu, Hindi or English"],
  ["kitchen", "The kitchen hears it, in their own language"],
  ["owner", "Ask “how much did I sell today?” and hear the answer"],
] as const;

function Welcome({ problem, demo, onStart }: { problem?: string; demo?: { code: string; pin: string } | null; onStart: () => void }) {
  const enter = useEnterRole(), [err, setErr] = useState("");
  useEffect(() => { if (problem) return; const t = setTimeout(() => startTour("intro", INTRO), 600); return () => clearTimeout(t); }, [problem]);   // first visit only; skippable
  async function tryDemo(role: Role) {
    if (!demo) return;
    setErr(""); ls.set("code", demo.code); (["counter", "kitchen", "owner"] as const).forEach((r) => ls.del("tok_" + r));
    const e = await enter(role, role === "owner" ? demo.pin : undefined);
    if (e) { ls.del("code"); setErr(e); }
  }
  return (
    <div className="page welcome">
      <div className="hero">
        <div className="brandline"><span className="mark"><Logo size={32} /></span><span className="wordmark">Chitragupta for Shops</span></div>
        <h1 className="display">Speak the order. We do the rest.</h1>
        <p className="tagline">Say what the customer wants in Telugu, Hindi or English. The kitchen hears it in its own language.</p>
        <OrderPreview />
      </div>
      <div className="panel">
        <div className="stack tight">
          <h2 className="title">Sign this device in</h2>
          <p className="muted">Join a shop that already exists, or create your own. It takes under a minute.</p>
        </div>
        {(problem || err) && <Banner text={problem || err} tone="error" />}
        <div className="stack tight">
          <button className="btn block" id="start" onClick={onStart}>{problem ? "Try again" : "Get started"}</button>
          <button className="btn secondary block" onClick={() => startTour("intro", INTRO, { force: true })}>Show me how to sign in</button>
        </div>
        {demo && !problem && (
          <div className="demo-card" id="demo">
            <div className="label">Just looking? Try the demo shop</div>
            <div className="small">No sign-up. Code <b>{demo.code}</b> · Owner PIN <b>{demo.pin}</b></div>
            <div className="row demo-roles">{(Object.entries(ROLES) as [Role, (typeof ROLES)[Role]][]).map(([k, r]) => <button key={k} className="btn sm grow" onClick={() => tryDemo(k)}><Icon name={r.icon} />{r.label}</button>)}</div>
          </div>
        )}
        <div className="panel-foot">
          <button className="btn tertiary sm" onClick={changeServer}>Change server</button>
          <p className="credit">Built by GOLLA BHARATH · <a href="mailto:gollabharath2007@gmail.com">gollabharath2007@gmail.com</a> · <a href="tel:+919059158791">9059158791</a></p>
        </div>
      </div>
    </div>
  );
}

/** What the product does, drawn with its own parts: a spoken order becomes lines and a total. Prices are the demo shop's. */
function OrderPreview() {
  return (
    <div className="preview" aria-hidden="true">
      <div className="say"><span className="say-mic"><Icon name="mic" /></span>“One kilo Rice and two Milk”</div>
      <div className="receipt">
        <div className="orderline"><span>Rice · 1 kg</span><b>₹60</b></div>
        <div className="orderline"><span>Milk · 2 packets</span><b>₹56</b></div>
        <div className="orderline sum"><span>Total</span><b>₹116</b></div>
      </div>
    </div>
  );
}

// single-shop server, or a device that already has a shop code: just choose what this device does
function Roles({ mode, shopName, back, onSetup }: { mode: Mode; shopName: string; back: (() => void) | null; onSetup: () => void }) {
  const enter = useEnterRole(), signOut = useSignOut(), [err, setErr] = useState(""), joined = mode.multi && ls.get("code");
  useGuide("roles", [{ sel: '[data-choice="counter"]', title: "What is this device for?", body: "Counter takes orders, Kitchen sees them, Owner runs the shop. You can switch any time from the top corner." }]);
  async function pick(role: Role) { const e = await enter(role); if (e) { if (/unknown shop/.test(e)) { ls.del("code"); onSetup(); } setErr(e); } }
  return (
    <Frame title="What will this device do?" subtitle={(shopName ? shopName + ". " : "") + "You can switch any time from the top corner."} back={back} step={[2, 2]} err={err}
      footer={joined ? <button className="btn tertiary block" onClick={signOut}>{signedInUser() ? "Sign out" : "Leave this shop"}</button> : <button className="btn tertiary block" onClick={changeServer}>Change server</button>}>
      <div className="stack">{(Object.entries(ROLES) as [Role, (typeof ROLES)[Role]][]).filter(([k]) => !signedInUser() || ls.get("tok_" + k)).map(([k, r]) => <Choice key={k} id={k} title={r.label} body={r.blurb} icon={r.icon} onClick={() => pick(k)} />)}</div>
    </Frame>
  );
}

function Setup({ back, onSignIn, onJoin, onCreate }: { back: () => void; onSignIn: () => void; onJoin: () => void; onCreate: () => void }) {
  useGuide("setup", [
    { sel: '[data-choice="signin"]', title: "Working in a shop?", body: "Sign in with the username and password the owner gave you, and the <b>shop code</b>." },
    { sel: '[data-choice="create"]', title: "Owner? Create one", body: "Pick a shop type, name it and make your own sign-in. You get a code to share with your team." },
  ]);
  return (
    <Frame title="Set up this device" subtitle="Join a shop that already exists, or create a new one." back={back} step={[2, 4]} footer={<button className="btn tertiary block" onClick={changeServer}>Change server</button>}>
      <div className="stack">
        <Choice id="signin" title="Sign in" body="Shop code, your username and password" icon="people" onClick={onSignIn} />
        <Choice id="join" title="Shared phone or owner PIN" body="A counter or kitchen phone used by several people" icon="counter" onClick={onJoin} />
        <Choice id="create" title="Create a shop" body="Pick a type, name it, make your sign-in" icon="store" onClick={onCreate} />
      </div>
    </Frame>
  );
}

/** Where each role lands after signing in: managers work from the owner screen, with fewer things on it. */
const home = (role: string): Role => (role === "manager" ? "owner" : (role as Role));

function SignIn({ back }: { back: () => void }) {
  const nav = useNavigate();
  const [code, setCode] = useState(ls.get("code") || ""), [username, setUsername] = useState(""), [password, setPassword] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(""); setBusy(true);
    const c = code.trim().toUpperCase();
    let r; try { r = await post("/api/login", { code: c, username: username.trim(), password }); } catch { r = { error: "Can't reach the shop." }; }
    if (r.error) { setErr(r.error); setBusy(false); return; }
    ls.set("code", c); startUserSession(r); keepRole(home(r.role)); nav("/" + home(r.role));
  }
  return (
    <Frame title="Sign in" subtitle="Ask the owner for the shop code and your sign-in." back={back} err={err}>
      <form className="stack" onSubmit={submit}>
        <label className="field"><span>Shop code</span><input id="code" required maxLength={8} autoComplete="off" autoCapitalize="characters" style={{ textTransform: "uppercase", letterSpacing: 4 }} value={code} onChange={(e) => setCode(e.target.value)} /></label>
        <label className="field"><span>Username</span><input required maxLength={30} autoCapitalize="none" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} /></label>
        <label className="field"><span>Password</span><input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <button className="btn block" disabled={busy}>Sign in</button>
      </form>
    </Frame>
  );
}

function Join({ mode, back }: { mode: Mode; back: () => void }) {
  const enter = useEnterRole(), pad = useRef<PinPadHandle>(null);
  const [code, setCode] = useState(""), [role, setRole] = useState<Role | null>(null), [pin, setPin] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const ok = code.trim().length >= 4 && !!role && (role !== "owner" || pin.length >= 4);
  useGuide("join", [
    { sel: "#code", title: "Enter the shop code", body: "The owner finds it in Owner → Shop. It's 6 letters and numbers." },
    { sel: "#rolecards", title: "Pick this device's job", body: "<b>Counter</b> and <b>Kitchen</b> need only the code. <b>Owner</b> also asks for the owner PIN." },
    { sel: "#usedemo", title: "Just looking around?", body: "Tap here to fill in Annapurna Tiffins, then choose Counter to try it." },
  ]);
  async function submit() {
    setErr(""); setBusy(true);
    const c = code.trim().toUpperCase();
    ls.set("code", c); (["counter", "kitchen", "owner"] as const).forEach((r) => ls.del("tok_" + r));
    const e = await enter(role!, role === "owner" ? pin : undefined);
    if (e) { ls.del("code"); setErr(e); pad.current?.reset(); setBusy(false); }
  }
  return (
    <Frame title="Join your shop" subtitle="Ask the owner for the shop code (Owner → Shop)." back={back} step={[3, 4]} err={err}
      footer={<button className="btn block" disabled={!ok || busy} onClick={submit}>Join</button>}>
      <label className="field"><span>Shop code</span><input id="code" maxLength={8} autoComplete="off" autoCapitalize="characters" style={{ textTransform: "uppercase", letterSpacing: 4 }} value={code} onChange={(e) => setCode(e.target.value)} /></label>
      {mode.demo && (
        <div className="demo-shop card">
          <div className="small muted">Demo shop: Annapurna Tiffins</div>
          <div>Code <b style={{ letterSpacing: 3 }}>{mode.demo.code}</b> · Owner PIN <b style={{ letterSpacing: 3 }}>{mode.demo.pin}</b></div>
          <button type="button" className="btn secondary" id="usedemo" style={{ marginTop: 8 }} onClick={() => setCode(mode.demo!.code)}>Use demo shop</button>
        </div>
      )}
      <p className="small muted">This device is the</p>
      <RoleCards selected={role} onPick={(r) => { setRole(r); if (r !== "owner") pad.current?.reset(); }} />
      <div className={`stack ${role === "owner" ? "" : "hide"}`}><h2 className="label">Owner PIN</h2><PinPad ref={pad} onChange={setPin} /></div>
    </Frame>
  );
}

function ShopType({ types, sel, back, onPick, onNext }: { types: Mode["types"]; sel?: string; back: () => void; onPick: (id: string) => void; onNext: (id: string) => void }) {
  useGuide("createType", [{ sel: "[data-choice]", title: "Pick the closest match", body: "This only sets defaults, such as whether customers pay first or after. You can change things later." }]);
  return (
    <Frame title="What kind of shop is it?" subtitle="This sets how ordering, payment and the kitchen work." back={back} step={[3, 4]} footer={<button className="btn block" disabled={!sel} onClick={() => sel && onNext(sel)}>Next</button>}>
      <div className="stack">{types.map((t) => <Choice key={t.id} id={t.id} title={t.label} body={BLURB[t.id]?.[1] || ""} icon={BLURB[t.id]?.[0] || "store"} selected={t.id === sel} onClick={() => onPick(t.id)} />)}</div>
    </Frame>
  );
}

function Details({ profile, back, onDone }: { profile: string; back: () => void; onDone: (shop: { name: string; code: string }) => void }) {
  const [ownerName, setOwnerName] = useState(""), [username, setUsername] = useState(""), [password, setPassword] = useState("");
  const [name, setName] = useState(""), [pin, setPin] = useState(""), [again, setAgain] = useState(""), [key, setKey] = useState(""), [needKey, setNeedKey] = useState(false), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const ok = name.trim().length >= 2 && ownerName.trim().length >= 2 && /^[a-z0-9._-]{3,30}$/i.test(username.trim()) && password.length >= 8 && /^\d{4,6}$/.test(pin) && pin === again && (!needKey || key.trim().length > 0);
  useGuide("createDetails", [{ sel: "#pin", title: "Choose an owner PIN", body: "4 to 6 digits. You type it on a counter phone to approve a hand-over without the pickup code." }]);
  async function create() {
    setErr(""); setBusy(true);
    let r; try { r = await post("/api/shops", { name, profile, pin, ownerName, username: username.trim(), password, key: key.trim() || undefined }); } catch (e) { r = { error: (e as Error).message }; }
    if (r.error) { if (/invite key/i.test(r.error)) setNeedKey(true); setErr(r.error); setBusy(false); return; }
    ls.set("code", r.shop.code); startUserSession(r); onDone(r.shop);
  }
  const pinField = (id: string, label: string, v: string, set: (s: string) => void) => <label className="field"><span>{label}</span><input id={id} type="password" inputMode="numeric" maxLength={6} autoComplete="off" value={v} onChange={(e) => set(e.target.value)} /></label>;
  return (
    <Frame title="Your shop and your sign-in" subtitle="Staff get their own sign-ins later, from Owner → Team." back={back} step={[4, 4]} err={err} footer={<button className="btn block" disabled={!ok || busy} onClick={create}>Create shop</button>}>
      <label className="field"><span>Shop name</span><input id="nm" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="field"><span>Your name</span><input maxLength={40} autoComplete="name" value={ownerName} onChange={(e) => setOwnerName(e.target.value)} /></label>
      <label className="field"><span>Username (3 or more letters or numbers)</span><input maxLength={30} autoCapitalize="none" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} /></label>
      <label className="field"><span>Password (at least 8 characters)</span><input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      {pinField("pin", "Owner PIN (4-6 digits)", pin, setPin)}{pinField("again", "Repeat PIN", again, setAgain)}
      {needKey && <label className="field"><span>Invite key (this server only lets invited owners create shops)</span><input id="key" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} /></label>}
    </Frame>
  );
}

function Ready({ shop }: { shop: { name: string; code: string } }) {
  const enter = useEnterRole(), [note, setNote] = useState("");
  useGuide("ready", [{ sel: ".codecard", title: "Share this code", body: "Staff type it when they sign in." }]);
  return (
    <Frame title={`${shop.name} is ready`} subtitle="Staff sign in with this code and their own username." footer={<button className="btn block" onClick={() => enter("owner")}>Open my shop</button>}
      err="">
      <div className="card navy codecard"><div className="small muted">Shop code</div><div className="display">{shop.code}</div></div>
      <div className="row">
        <button className="btn secondary grow" onClick={async () => setNote((await copyText(shop.code)) ? "Shop code copied." : "Copy isn't available here.")}><Icon name="copy" />Copy</button>
        <button className="btn secondary grow" onClick={async () => setNote((await shareCode(shop.name, shop.code)) || "")}><Icon name="share" />Share</button>
      </div>
      {note && <Banner text={note} tone="info" />}
    </Frame>
  );
}
