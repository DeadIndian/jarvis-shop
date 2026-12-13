// Who is making the current request, so that orders can record who took, billed, handed over or cancelled them.
import { AsyncLocalStorage } from "node:async_hooks";
const als = new AsyncLocalStorage();
export const asActor = (who, fn) => als.run(who, fn);
export const actorName = () => als.getStore()?.name || null;
