"use client";

import { useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { aldeemLocationEvent, writeAldeemLocation } from "@/lib/aldeem/location";

function subscribe(onChange: () => void) {
  window.addEventListener(aldeemLocationEvent, onChange);
  window.addEventListener("popstate", onChange);
  return () => {
    window.removeEventListener(aldeemLocationEvent, onChange);
    window.removeEventListener("popstate", onChange);
  };
}
const clientSnapshot = () => window.location.search;

export function useAldeemLocation<T extends string>(key: string, fallback: T, choices: readonly T[], initialValue: string | null = null) {
  const routeParams = useSearchParams();
  const serverSearch = routeParams?.toString() ?? null;
  const search = useSyncExternalStore(subscribe, clientSnapshot, () =>
    serverSearch === null ? null : serverSearch ? "?" + serverSearch : ""
  );
  const raw = search === null ? initialValue : new URLSearchParams(search).get(`aldeem.${key}`);
  const value = raw !== null && choices.includes(raw as T) ? raw as T : fallback;
  return [value, (next: T) => { if (choices.includes(next)) writeAldeemLocation(key, next); }, search !== null] as const;
}
