// Per-shop persistence behind a tiny interface (loadState / saveState). It is backed by the database in db.js.
export { dataDir, loadState, saveState, ready, settled } from "./db.js";
