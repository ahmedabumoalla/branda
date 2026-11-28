import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { WalletMember } from "./types";

export async function withPrivateNotice(member: WalletMember): Promise<WalletMember> {
  const { data, error } = await createAdminClient().rpc("latest_private_wallet_notice", {
    p_cafe: member.card.cafeId, p_card: member.card.id,
  });
  if (error) throw new Error("wallet_private_notice_unavailable");
  return typeof data === "string" && data ? { ...member, privateNotice: data } : member;
}
