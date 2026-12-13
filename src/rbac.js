// Roles and permissions. Every signed-in request is mapped to one permission; a route that is not listed here needs "shop:settings",
// which only the owner has, so a new route is closed until someone opens it on purpose.
export const ROLES = ["owner", "manager", "counter", "kitchen"];
const ANY = "session";                                        // anyone signed in

const GRANTS = {
  counter: ["orders:take", "orders:settle", "kitchen:view"],
  kitchen: ["kitchen:view", "kitchen:work", "orders:settle"],  // a kirana picker also hands over and takes the cash
  manager: ["orders:take", "orders:settle", "kitchen:view", "kitchen:work", "kitchen:setup", "insights:view", "history:view", "menu:edit"],
};
const ALL = [...new Set([...Object.values(GRANTS).flat(), "staff:manage", "shop:settings", "audit:view"])];
export const permissionsOf = (role) => (role === "owner" ? ALL : GRANTS[role] || []);
export const has = (role, permission) => permission === ANY || permissionsOf(role).includes(permission);

// [method, path, permission]; "*" is any method, a path ending in "/" matches everything under it. First match wins.
const ROUTES = [
  ["*", "/api/config", ANY], ["GET", "/api/events", ANY], ["POST", "/api/tts", ANY], ["*", "/api/me", ANY], ["POST", "/api/logout", ANY], ["POST", "/api/account/password", ANY],
  ["POST", "/api/turn", "orders:take"], ["POST", "/api/cart", "orders:take"], ["POST", "/api/confirm", "orders:take"], ["POST", "/api/checkout", "orders:take"],
  ["GET", "/api/kitchen/config", "kitchen:setup"], ["POST", "/api/kitchen/config", "kitchen:setup"],
  ["GET", "/api/kitchen", "kitchen:view"],
  ["POST", "/api/kitchen/agent", "kitchen:work"], ["POST", "/api/ready", "kitchen:work"], ["POST", "/api/soldout", "kitchen:work"], ["*", "/api/chefs/", "kitchen:work"], ["POST", "/api/line/", "kitchen:work"],
  ["POST", "/api/deliver", "orders:settle"], ["*", "/api/order/", "orders:settle"],
  ["GET", "/api/history", "history:view"], ["GET", "/api/history.csv", "history:view"], ["GET", "/api/transactions", "history:view"],
  ["GET", "/api/insights", "insights:view"], ["GET", "/api/briefing", "insights:view"], ["POST", "/api/copilot", "insights:view"], ["*", "/api/summary", "insights:view"],
  ["GET", "/api/shop-info", "insights:view"],
  ["POST", "/api/catalog", "menu:edit"],
  ["*", "/api/staff", "staff:manage"], ["*", "/api/staff/", "staff:manage"], ["*", "/api/security", "staff:manage"], ["*", "/api/security/", "staff:manage"],
  ["GET", "/api/audit", "audit:view"],
];
export function permissionFor(method, path) {
  const r = ROUTES.find(([m, p]) => (m === "*" || m === method) && (p.endsWith("/") ? path.startsWith(p) : path === p));
  return r ? r[2] : "shop:settings";
}
export const can = (role, method, path) => ROLES.includes(role) && has(role, permissionFor(method, path));
