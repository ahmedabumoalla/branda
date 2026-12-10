// Keeps the request id of an unfinished protected operation in this browser
// An employee whose operation waits for approval can return after a reload and resend the same data under the same id so the approval applies
const prefix = "branda:pending-request:";
const lifetime = 14 * 24 * 60 * 60 * 1000;
const limit = 30;
type Entry = { id: string; at: number };

function hash(text: string) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
function read(scope: string): Record<string, Entry> {
  try { const value = JSON.parse(window.localStorage.getItem(prefix + scope) ?? "{}"); return value && typeof value === "object" ? value : {}; } catch { return {}; }
}
function write(scope: string, entries: Record<string, Entry>) {
  try {
    const now = Date.now();
    const kept = Object.entries(entries).filter(([, entry]) => entry && typeof entry.id === "string" && now - entry.at < lifetime).sort((x, y) => y[1].at - x[1].at).slice(0, limit);
    if (kept.length) window.localStorage.setItem(prefix + scope, JSON.stringify(Object.fromEntries(kept)));
    else window.localStorage.removeItem(prefix + scope);
  } catch { /* storage unavailable keeps the in-memory id only */ }
}

export function pendingRequestId(scope: string, fingerprint: string) {
  if (typeof window === "undefined") return crypto.randomUUID();
  const entries = read(scope); const key = hash(fingerprint); const found = entries[key];
  if (found && typeof found.id === "string" && Date.now() - found.at < lifetime) return found.id;
  const id = crypto.randomUUID(); entries[key] = { id, at: Date.now() }; write(scope, entries); return id;
}

export function clearPendingRequestId(scope: string, fingerprint: string) {
  if (typeof window === "undefined") return;
  const entries = read(scope); delete entries[hash(fingerprint)]; write(scope, entries);
}
