"use client";

import { useSyncExternalStore } from "react";
import { AldeemOperationalWorkspace } from "@/components/aldeem/operational-workspace";
import { aldeemLocationEvent, readAldeemLocation, writeAldeemLocation } from "@/lib/aldeem/location";
import { AldeemLeanEmployeeRegister } from "./employee-register";

const subscribe = (notify: () => void) => {
  window.addEventListener(aldeemLocationEvent, notify);
  window.addEventListener("popstate", notify);
  return () => { window.removeEventListener(aldeemLocationEvent, notify); window.removeEventListener("popstate", notify); };
};
const isRegister = (route: string | null) => !route || route.split("?")[0] === "/dashboard/system/employees";

/** The register reads its own columns only; a profile or a form opens in the employee workspace */
export function AldeemEmployeesSection() {
  const route = useSyncExternalStore(subscribe, () => readAldeemLocation("route"), () => null);
  if (isRegister(route)) return <AldeemLeanEmployeeRegister open={next => writeAldeemLocation("route", next)} />;
  return <AldeemOperationalWorkspace section="employee-management" onRegister={() => writeAldeemLocation("route", null)} />;
}
