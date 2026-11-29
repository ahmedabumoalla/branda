"use server";

import { loadTeamFollowUp, recordTeamContact } from "@/lib/data/team-follow-up";

/** The contact team has no accounts: every call carries the link's token and is checked against it. */
export async function loadTeamFollowUpAction(token: string) {
  return loadTeamFollowUp(token);
}

export async function recordTeamContactAction(token: string, input: { cafeId: string; memberName: string; channel: string; result: string; note: string; appointmentAt: string | null }) {
  return recordTeamContact(token, input);
}
