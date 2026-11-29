import "server-only";
import type { RegistrationSource } from "@/lib/analytics/registration-attribution";

import { normalizeCustomerPhone } from "@/lib/auth/brand-phone";
import { getBrandPhoneCountry } from "@/lib/data/brand-phone-country";
import { createAdminClient } from "@/lib/supabase/admin";
import { getPublicCafeBySlugAdmin } from "@/lib/data/cafes";
import {
  mapCustomerProfileToSession,
  type CustomerProfileRow,
} from "@/lib/data/customers";
import {
  type CustomerPhoneOtpPurpose,
} from "@/lib/auth/phone-utils";

type LinkRpcRow = {
  profile_id?: string | null;
  result?: string | null;
};

function firstRow(data: unknown): LinkRpcRow {
  if (Array.isArray(data)) return (data[0] ?? {}) as LinkRpcRow;
  return (data ?? {}) as LinkRpcRow;
}

function matchesAuthPhone(value: string | undefined, canonical: string) {
  return value === canonical || value === `+${canonical}`;
}

async function findAuthUserByPhone(phoneNormalized: string) {
  const admin = createAdminClient();
  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({
      page,
      perPage: 100,
    });
    if (error) throw error;
    const found = data.users.find((user) => matchesAuthPhone(user.phone, phoneNormalized));
    if (found) return found;
    if (data.users.length < 100) break;
  }
  return null;
}

export async function ensureCustomerPhoneAuthUser(phoneNormalized: string, cafeId: string) {
  const admin = createAdminClient();
  const { data: identity, error: identityError } = await admin
    .from("customer_phone_auth_identities")
    .select("auth_user_id")
    .eq("phone_normalized", phoneNormalized)
    .maybeSingle();
  if (identityError) throw identityError;

  const { data: linkedProfile, error: profileError } = await admin
    .from("customer_profiles")
    .select("user_id")
    .eq("cafe_id", cafeId)
    .eq("phone_normalized", phoneNormalized)
    .eq("phone_auth_conflict", false)
    .not("user_id", "is", null)
    .limit(1)
    .maybeSingle();
  if (profileError) throw profileError;

  const linkedUserId =
    String(identity?.auth_user_id ?? linkedProfile?.user_id ?? "") || null;
  let user = null;

  if (linkedUserId) {
    const { data, error } = await admin.auth.admin.getUserById(linkedUserId);
    if (!error) user = data.user;
  }
  if (!user) user = await findAuthUserByPhone(phoneNormalized);

  if (user) {
    const { data: platformProfile, error: platformProfileError } = await admin
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .maybeSingle();
    if (platformProfileError) throw platformProfileError;
    if (platformProfile?.role && platformProfile.role !== "customer") {
      throw new Error("CUSTOMER_PHONE_AUTH_ROLE_CONFLICT");
    }
  }

  if (!user) {
    const { data, error } = await admin.auth.admin.createUser({
      phone: `+${phoneNormalized}`,
      phone_confirm: false,
      user_metadata: {
        branda_customer_phone_auth: true,
      },
    });
    if (error || !data.user) throw error ?? new Error("CUSTOMER_AUTH_CREATE_FAILED");
    user = data.user;
  } else if (user.phone && !matchesAuthPhone(user.phone, phoneNormalized)) {
    throw new Error("CUSTOMER_PHONE_AUTH_IDENTITY_CONFLICT");
  } else if (!user.phone) {
    const { data, error } = await admin.auth.admin.updateUserById(user.id, {
      phone: `+${phoneNormalized}`,
      user_metadata: {
        ...user.user_metadata,
        branda_customer_phone_auth: true,
      },
    });
    if (error || !data.user) throw error ?? new Error("CUSTOMER_AUTH_UPDATE_FAILED");
    user = data.user;
  }

  return user;
}

export async function linkCustomerAfterSupabasePhoneOtp(input: {
  slug: string;
  phone: string;
  purpose: CustomerPhoneOtpPurpose;
  authUserId: string;
  fullName?: string;
  registrationSource?: RegistrationSource;
}) {
  const cafe = await getPublicCafeBySlugAdmin(input.slug);
  const phoneNormalized = cafe ? normalizeCustomerPhone(input.phone, await getBrandPhoneCountry(cafe.id)) : null;
  if (!cafe || !phoneNormalized) {
    return {
      ok: false as const,
      reason: "failed" as const,
      message: "تعذر إكمال المصادقة حاول مرة أخرى",
    };
  }

  const admin = createAdminClient();
  const { data: existingProfile, error: existingError } = await admin
    .from("customer_profiles").select("id").eq("cafe_id", cafe.id)
    .eq("phone_normalized", phoneNormalized).limit(1).maybeSingle();
  if (existingError) throw existingError;
  const { data, error } = await admin.rpc(
    "link_customer_phone_otp_attributed",
    {
      p_cafe_id: cafe.id,
      p_phone_normalized: phoneNormalized,
      p_purpose: input.purpose,
      p_auth_user_id: input.authUserId,
      p_registration_source: input.registrationSource ?? "storefront",
      ...(input.purpose === "customer_signup"
        ? { p_full_name: input.fullName }
        : {}),
    },
  );
  if (error) throw error;

  const row = firstRow(data);
  if (row.result !== "authenticated" || !row.profile_id) {
    return {
      ok: false as const,
      reason:
        row.result === "not_found"
          ? ("not_found" as const)
          : ("conflict" as const),
      message:
        row.result === "not_found"
          ? "لا يوجد حساب عميل لهذا الرقم في هذه العلامة يمكنك إنشاء حساب جديد"
          : "تعذر الدخول لهذا الرقم حاليًا تواصل مع إدارة العلامة",
    };
  }

  const { data: profile, error: profileLoadError } = await admin
    .from("customer_profiles")
    .select("*")
    .eq("id", row.profile_id)
    .eq("cafe_id", cafe.id)
    .eq("user_id", input.authUserId)
    .single();
  if (profileLoadError || !profile) {
    throw profileLoadError ?? new Error("CUSTOMER_PROFILE_LOAD_FAILED");
  }

  return {
    ok: true as const,
    returningCustomer: Boolean(existingProfile),
    session: mapCustomerProfileToSession(input.slug, profile as CustomerProfileRow),
  };
}
