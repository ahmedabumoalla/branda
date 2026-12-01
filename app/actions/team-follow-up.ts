"use server";

import { loadTeamFollowUp, recordTeamContact } from "@/lib/data/team-follow-up";
import { loginTeamMember, logoutTeamMember } from "@/lib/team/access-server";

export async function loginTeamMemberAction(token: string, name: string, phone: string) {
  const ok = await loginTeamMember(token, name, phone);
  return { ok, message: ok ? "تم تسجيل الدخول" : "تعذر الدخول تأكد من الاسم ورقم الجوال المسجلين لدى الإدارة وحاول مجددًا" };
}

export async function logoutTeamMemberAction(_token: string) {
  await logoutTeamMember();
}

export async function loadTeamFollowUpAction(token: string) {
  return loadTeamFollowUp(token);
}

export async function recordTeamContactAction(token: string, input: { cafeId: string; channel: string; result: string; note: string; appointmentAt: string | null }) {
  return recordTeamContact(token, input);
}
