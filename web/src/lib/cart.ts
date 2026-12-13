import type { CartItem } from "./types";

/** Safari will not play a reply that is still arriving, so it gets the whole clip. */
export const canStream = !/iPhone|iPad|iPod|^((?!chrome|android).)*safari/i.test(navigator.userAgent);

/** Taps made while a request was in flight are applied on top of its answer. */
export function keepTaps(sent: CartItem[], now: CartItem[], answer: CartItem[]): CartItem[] {
  if (sent === now) return answer;
  const qty = (list: CartItem[], id: string) => list.find((c) => c.id === id)?.qty || 0;
  const ids = [...new Set([...answer, ...now].map((c) => c.id))];
  return ids.flatMap((id) => {
    const gone = qty(sent, id) > 0 && !qty(now, id), q = gone ? 0 : Math.round((qty(answer, id) + qty(now, id) - qty(sent, id)) * 100) / 100;
    const line = now.find((c) => c.id === id) || answer.find((c) => c.id === id)!;
    return q > 0 ? [{ ...line, qty: q }] : [];
  });
}

/** The languages the voice can answer in. */
export const LANGS: [string, string][] = [["en-IN", "English"], ["hi-IN", "हिन्दी"], ["te-IN", "తెలుగు"], ["ta-IN", "தமிழ்"], ["kn-IN", "ಕನ್ನಡ"], ["ml-IN", "മലയാളം"], ["mr-IN", "मराठी"], ["bn-IN", "বাংলা"], ["gu-IN", "ગુજરાતી"], ["pa-IN", "ਪੰਜਾਬੀ"], ["od-IN", "ଓଡ଼ିଆ"]];
