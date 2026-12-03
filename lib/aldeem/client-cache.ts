"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ActionResult } from "@/lib/platform/action-result";

// Aldeem pages keep what they read for the session: coming back to a page shows it at once with no loading state.
// A read is repeated only when its data changed (a save calls invalidateAldeem with the matching prefix) or after a minute,
// and then silently in the background. Keys are scoped by the signed-in viewer through the page itself (one dashboard per session)
type Entry = { data: unknown; at: number };
const store = new Map<string, Entry>();
const pending = new Map<string, Promise<ActionResult<unknown>>>();
const listeners = new Set<(key: string) => void>();
const FRESH_MS = 60_000;

/** Forget every cached read whose key starts with one of the prefixes, and refresh the pages showing them */
export function invalidateAldeem(...prefixes: string[]) {
  for (const key of [...store.keys()]) if (prefixes.some(prefix => key.startsWith(prefix))) {
    store.delete(key);
    for (const listener of listeners) listener(key);
  }
}

/** Read through the cache: cached data shows immediately; a fresh read runs only when missing, stale or invalidated */
export function useAldeemRead<T>(key: string | null, load: () => Promise<ActionResult<T>>) {
  const cached = key ? store.get(key) : undefined;
  const [data, setData] = useState<T | null>((cached?.data as T | undefined) ?? null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const loader = useRef(load);
  useEffect(() => { loader.current = load; });

  useEffect(() => {
    if (!key) return;
    const listener = (changed: string) => { if (changed === key) setVersion(value => value + 1); };
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, [key]);

  useEffect(() => {
    if (!key) return;
    let live = true;
    const entry = store.get(key);
    // A different key (another filter or record) never shows the previous key's data
    Promise.resolve().then(() => { if (live) setData(entry ? entry.data as T : null); });
    if (entry && Date.now() - entry.at < FRESH_MS) return () => { live = false; };
    let request = pending.get(key) as Promise<ActionResult<T>> | undefined;
    if (!request) {
      request = loader.current();
      pending.set(key, request as Promise<ActionResult<unknown>>);
      request.finally(() => pending.delete(key)).catch(() => undefined);
    }
    request.then(result => {
      if (result.ok) store.set(key, { data: result.data, at: Date.now() });
      if (!live) return;
      if (result.ok) { setData(result.data); setError(""); } else if (!entry) setError(result.message);
    }, () => { if (live && !entry) setError("تعذر الاتصال"); });
    return () => { live = false; };
  }, [key, version]);

  const reload = useCallback(() => { if (key) invalidateAldeem(key); }, [key]);
  return { data, error, reload };
}

/** What a page shows on its first render when it was read before: no loading state on return */
export function peekAldeem<T>(key: string): T | null {
  return (store.get(key)?.data as T | undefined) ?? null;
}
/** The same cached read for pages with their own effect: a fresh copy answers at once, otherwise one shared request */
export function cachedAldeem<T>(key: string, load: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  const entry = store.get(key);
  if (entry && Date.now() - entry.at < FRESH_MS) return Promise.resolve({ ok: true, data: entry.data as T });
  let request = pending.get(key) as Promise<ActionResult<T>> | undefined;
  if (!request) {
    request = load().then(result => { if (result.ok) store.set(key, { data: result.data, at: Date.now() }); return result; });
    pending.set(key, request as Promise<ActionResult<unknown>>);
    request.finally(() => pending.delete(key)).catch(() => undefined);
  }
  return request;
}

/** Keep a read made elsewhere (pages that always refresh in the background but should open instantly next time) */
export function rememberAldeem<T>(key: string, data: T) {
  store.set(key, { data, at: Date.now() });
}
