// Payment adapter.
//  mock  (default): works offline; the "Simulate payment" button marks an order paid.
//  razorpay       : Razorpay (use the rzp_test_ keys for Test Mode: the checkout simulates success or failure, no money moves).
//                   The QR on the counter opens the order's pay page; the page opens Razorpay Checkout for a Razorpay order created here.
//                   An order counts as paid only when Razorpay's API lists a captured payment for it, never because the browser said so.
//  email          : real UPI to the shop's own UPI ID. The QR is a plain upi:// link for the exact amount, and the order is marked
//                   paid when the bank's "credited Rs X" e-mail for that amount arrives (see bankmail.js). Never trust the client.
import QRCode from "qrcode";
// SVG, not PNG: ~50x cheaper to produce, so QR generation never dominates the server CPU when many shops check out at once
const qrImage = async (text) => "data:image/svg+xml;base64," + Buffer.from(await QRCode.toString(text, { type: "svg", margin: 2, errorCorrectionLevel: "M" })).toString("base64");
import { menu } from "./orders.js";
import { reserve, claim } from "./bankmail.js";
import { cur } from "./tenant.js";
import { payToken } from "./tenants.js";
const mode = () => (process.env.PAYMENT_MODE || "mock");
const rzpBase = () => (process.env.RAZORPAY_API_URL || "https://api.razorpay.com/v1").replace(/\/$/, "");
async function rzp(path, body) {
  const id = process.env.RAZORPAY_KEY_ID, secret = process.env.RAZORPAY_KEY_SECRET;
  if (!id || !secret) throw new Error("RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are not set");
  const r = await fetch(rzpBase() + path, { method: body ? "POST" : "GET", headers: { Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64"), ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.description || `Razorpay said ${r.status}`);
  return j;
}
/** The Razorpay order for this shop order (created once, reused). */
async function rzpOrder(order) {
  if (!order.rzpOrderId) { const r = await rzp("/orders", { amount: Math.round(order.total * 100), currency: "INR", receipt: String(order.id).slice(0, 40), notes: { shop: menu.shop, order: order.id } }); order.rzpOrderId = r.id; }
  return order.rzpOrderId;
}
export const payUrl = (order) => `${(process.env.PUBLIC_URL || "").replace(/\/$/, "")}/pay/${payToken(cur().id, order.id)}`;
/** What the pay page needs to open Razorpay Checkout. */
export async function checkoutInfo(order) { return { key: process.env.RAZORPAY_KEY_ID, order: await rzpOrder(order), amount: Math.round(order.total * 100), name: menu.shop, test: /^rzp_test_/.test(process.env.RAZORPAY_KEY_ID || "") }; }
const keyOf = (order) => `${order.shop}:${order.id}`;
const upiLink = (vpa, rupees, order) => `upi://pay?pa=${encodeURIComponent(vpa)}&pn=${encodeURIComponent(menu.shop)}&am=${rupees}&cu=INR&tn=${encodeURIComponent(order.id)}`;

/** The UPI link for real payment to the shop, for an amount the bank's mail can be matched to. */
function emailUpiLink(order) {
  const vpa = process.env.UPI_ID; if (!vpa) throw new Error("UPI_ID is not set");
  const paise = reserve(keyOf(order), order.total);
  order.payPaise = paise; order.qrAt = Date.now();                    // the amount to match and when to start listening for it
  return upiLink(vpa, (paise / 100).toFixed(2), order);
}
export async function createQr(order) {
  if (mode() === "razorpay") { await rzpOrder(order); return qrImage(payUrl(order)); }      // the QR is the link to the pay page
  if (mode() === "email") return qrImage(emailUpiLink(order));
  return qrImage(upiLink("demo@upi", order.total.toFixed(2), order));
}
/** The QR sent to a customer's chat, as a PNG (chat apps do not show SVG). Real UPI in email mode; otherwise the order's pay page,
 *  so that scanning it also works in the demo. */
export const createQrPng = (order) => QRCode.toBuffer(mode() === "email" ? emailUpiLink(order) : payUrl(order), { width: 600, margin: 2 });

// Returns true only when the money has really arrived. Never trust the client.
export async function verifyPaid(order) {
  if (mode() === "razorpay") {
    if (!order.rzpOrderId) return false;
    try {
      const r = await rzp(`/orders/${order.rzpOrderId}/payments`);
      const hit = (r.items || []).find((x) => x.status === "captured" && x.amount === Math.round(order.total * 100));
      if (hit) order.rzpPaymentId = hit.id;
      return !!hit;
    } catch (e) { console.log(`[razorpay] could not check ${order.id}: ${e.message}`); return false; }       // not paid as far as we know; the next check tries again
  }
  if (mode() === "email") return !!order.payPaise && claim(keyOf(order), order.payPaise, order.qrAt || order.createdAt);
  return order.mockPaid === true;
}
export const isMock = () => mode() === "mock";
export const isRazorpay = () => mode() === "razorpay";
export const payMode = () => mode();
export const isEmail = () => mode() === "email";
