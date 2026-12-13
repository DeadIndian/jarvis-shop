import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { get, post, ls, setRole, clearSession, signedInUser, token } from "./api";
import { useDialogs } from "../components/Sheet";
import type { Role } from "./types";

/** Open a role on this device. Multi-shop devices sign in first (shop code, plus the PIN for the owner). Resolves to an error message or null. */
export function useEnterRole() {
  const nav = useNavigate(), { askPin } = useDialogs();
  return useCallback(async (role: Role, pin?: string): Promise<string | null> => {
    // the browser may remember multi-shop mode from an earlier run at this address, so ask the server which mode it is in now
    if (ls.get("multi") === "1" && !ls.get("tok_" + role)) { try { if ((await get("/api/mode")).multi === false) ls.set("multi", "0"); } catch { return "Can't reach the shop."; } }
    if (ls.get("multi") === "1" && !ls.get("tok_" + role)) {
      const code = ls.get("code"); if (!code) { nav("/?pick"); return null; }
      if (signedInUser()) return "Your account can't open this screen.";
      if (role === "owner" && pin === undefined) { const p = await askPin(); if (p === null) return null; pin = p; }
      let r; try { r = await post("/api/join", { code, role, pin }); } catch { return "Can't reach the shop."; }
      if (r.error) return r.error;
      ls.set("tok_" + role, r.token);
    }
    setRole(role); nav("/" + role); return null;
  }, [nav, askPin]);
}

export function useSignOut() {
  const nav = useNavigate();
  return useCallback(async () => {
    if (token()) { try { await post("/api/logout"); } catch { /* offline: still forget it here */ } }
    clearSession(); nav("/?pick");
  }, [nav]);
}
