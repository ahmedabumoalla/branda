import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import { z } from "zod";
import { getSupabaseServiceRoleKey } from "@/lib/barndaksa/env";
import { normalizeInternationalPhone } from "@/lib/auth/brand-phone";
import { createAdminClient } from "@/lib/supabase/admin";

const COOKIE = "branda_team_follow_up";
const COOKIE_PATH = "/team/follow-up";
const linkPattern = /^[A-Za-z0-9_-]{40,64}$/;
const sessionPattern = /^[A-Za-z0-9_-]{43}$/;
const rawMember = z.object({ name: z.string(), phone: z.string() });
const memberList = z.array(rawMember).max(40);
const ids = z.array(z.uuid());
export type TeamLoginMember = z.infer<typeof rawMember>;
export type TeamAccessSettings = {
  members: TeamLoginMember[]; hiddenCafeIds: string[]; linkPath: string | null; linkCreatedAt: string | null;
};

function hashLink(token: unknown) {
  return typeof token === "string" && linkPattern.test(token)
    ? createHash("sha256").update("branda-team-link:v1:" + token).digest("hex") : null;
}
function hashSession(value: string) {
  return createHash("sha256").update("branda-team-session:v1:" + value).digest("hex");
}
function sameHash(stored: unknown, actual: string | null) {
  return typeof stored === "string" && /^[0-9a-f]{64}$/.test(stored) && actual !== null &&
    timingSafeEqual(Buffer.from(stored, "hex"), Buffer.from(actual, "hex"));
}
function memberName(raw: unknown) {
  if (typeof raw !== "string" || raw.length > 200) return null;
  const value = raw.trim().normalize("NFC").replace(/\s+/g, " ");
  return value.length >= 2 && value.length <= 60 ? value : null;
}
function memberPhone(raw: unknown) {
  return typeof raw === "string" && raw.length <= 64 ? normalizeInternationalPhone(raw) : null;
}
async function sessionDigest() {
  const value = (await cookies()).get(COOKIE)?.value;
  return value && sessionPattern.test(value) ? hashSession(value) : null;
}

export async function validateTeamLink(token: unknown): Promise<boolean> {
  const digest = hashLink(token);
  if (!digest) return false;
  const { data, error } = await createAdminClient().from("whatsapp_agent_settings").select("team_access_link_hash").eq("id", true).maybeSingle();
  return !error && sameHash(data?.team_access_link_hash, digest);
}

export async function loginTeamMember(token: unknown, name: unknown, phone: unknown): Promise<boolean> {
  const link = hashLink(token), normalizedName = memberName(name), normalizedPhone = memberPhone(phone);
  if (!link || !normalizedName || !normalizedPhone) return false;
  const requestHeaders = await headers();
  const address = process.env.VERCEL ? requestHeaders.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() : null;
  const client = createHmac("sha256", getSupabaseServiceRoleKey()).update("branda-team-login-ip:v1:" + (address || "local")).digest("hex");
  const secret = randomBytes(32).toString("base64url");
  const { data, error } = await createAdminClient().rpc("login_follow_up_member", {
    p_link: link, p_name: normalizedName, p_phone: normalizedPhone, p_client: client, p_session: hashSession(secret), p_token: token,
  });
  if (error || data !== true) return false;
  (await cookies()).set(COOKIE, secret, { httpOnly: true, secure: process.env.NODE_ENV === "production",
    sameSite: "lax", path: COOKIE_PATH, maxAge: 12 * 60 * 60 });
  return true;
}

export async function logoutTeamMember(): Promise<void> {
  const session = await sessionDigest();
  if (session) {
    const { error } = await createAdminClient().rpc("logout_follow_up_member", { p_session: session });
    if (error) throw new Error("team_session_unavailable");
  }
  (await cookies()).set(COOKIE, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: COOKIE_PATH, maxAge: 0 });
}

const accessShape = z.object({ memberName: z.string(), hiddenCafeIds: ids });
export async function getTeamAccess(token: unknown): Promise<z.infer<typeof accessShape> | null> {
  const link = hashLink(token), session = await sessionDigest();
  if (!link || !session) return null;
  const { data, error } = await createAdminClient().rpc("read_follow_up_access", { p_link: link, p_session: session });
  const result = accessShape.safeParse(data);
  return !error && result.success ? result.data : null;
}
type ContactInput = { cafeId: string; channel: string; result: string; note: string; appointmentAt: string | null };
export async function saveTeamContact(token: unknown, input: ContactInput): Promise<{ row: Record<string, unknown>; cafeName: string } | null> {
  const link = hashLink(token), session = await sessionDigest();
  if (!link || !session) return null;
  const { data, error } = await createAdminClient().rpc("record_follow_up_contact", {
    p_link: link, p_session: session, p_cafe: input.cafeId, p_channel: input.channel,
    p_result: input.result, p_note: input.note, p_appointment: input.appointmentAt,
  });
  const saved = z.object({ row: z.record(z.string(), z.unknown()), cafeName: z.string() }).safeParse(data);
  return !error && saved.success ? saved.data : null;
}

// These operations are for server callers that have already required a platform administrator.
export async function getTeamAccessSettings(): Promise<TeamAccessSettings> {
  const { data, error } = await createAdminClient().rpc("follow_up_admin_access_settings");
  if (error || !data) throw new Error("team_settings_unavailable");
  const token = z.string().regex(linkPattern).nullable().parse(data.token);
  return {
    members: memberList.parse(data.members), hiddenCafeIds: ids.parse(data.hiddenCafeIds),
    linkPath: token ? COOKIE_PATH + "/" + token : null, linkCreatedAt: z.string().nullable().parse(data.linkCreatedAt),
  };
}
export async function rotateTeamLink(expectedCreatedAt: string | null): Promise<{ linkPath: string; linkCreatedAt: string }> {
  const token = randomBytes(32).toString("base64url");
  const { data, error } = await createAdminClient().rpc("rotate_follow_up_link", {
    p_token: token, p_hash: hashLink(token), p_expected: expectedCreatedAt,
  });
  if (error || typeof data !== "string") throw new Error("team_settings_changed");
  return { linkPath: COOKIE_PATH + "/" + token, linkCreatedAt: data };
}
export async function replaceTeamMembers(members: TeamLoginMember[], expectedMembers: TeamLoginMember[]): Promise<void> {
  const normalized = memberList.parse(members).map(member => {
    const name = memberName(member.name), phone = member.phone.trim() ? memberPhone(member.phone) : "";
    if (!name || phone === null) throw new Error("invalid_team_member");
    return { name, phone };
  });
  const { error } = await createAdminClient().rpc("replace_follow_up_members", { p_members: normalized, p_expected: memberList.parse(expectedMembers) });
  if (error) throw new Error("team_members_not_saved");
}
export async function replaceTeamHiddenBrands(next: string[], expected: string[]): Promise<void> {
  const { error } = await createAdminClient().rpc("replace_follow_up_hidden_brands", { p_ids: [...new Set(ids.parse(next))].sort(), p_expected: ids.parse(expected) });
  if (error) throw new Error("team_brands_not_saved");
}
