"use server";

import { manualOwnerRegistration } from "@/lib/auth/owner-onboarding";

import { requireStorefrontEnabled } from "@/lib/platform/storefront-availability";
import { getPublicCafeFeatureCodesBySlug } from "@/lib/data/feature-entitlements";
import { featureCodesAllow } from "@/lib/platform/feature-gates";

import { createClient as createSupabaseJsClient } from "@supabase/supabase-js";
import { randomBytes } from "crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { clearMaintenanceSessionCookie } from "@/lib/platform/maintenance";
import { ownerLoginAliasEmail } from "@/lib/auth/owner-login-alias";
import { requireSupabaseAnonKey, requireSupabaseUrl } from "@/lib/barndaksa/env";
import {
  changeCustomerPassword,
  clearPersistedCustomerSession,
  createCustomerPasswordReset,
  getCustomerProfileBySessionToken,
  loginCustomerByEmail,
  mapCustomerProfileToSession,
  persistCustomerSession,
  registerCustomer,
  resetCustomerPasswordWithToken,
} from "@/lib/data/customers";
import type { BarndaksaCustomerSession } from "@/lib/customer/session";
import { getDashboardPathForCategory } from "@/lib/platform/business-categories";
import { hasManagementRegistration, managedBrandCookie } from "@/lib/brands/management";
import { escapeEmailHtml, isBarndaksaEmailConfigured, sendBarndaksaEmail } from "@/lib/email/resend";
import { operationEventTypes, recordOperationEvent } from "@/lib/data/operation-events";
import { getPublicCafeBySlugAdmin } from "@/lib/data/cafes";
import {
  isAllowedCustomerOtpPhone,
  isPhoneOtpRequiredForBrand,
  requestCustomerPhoneOtp,
  type CustomerPhoneOtpPurpose,
} from "@/lib/auth/phone-otp";
import { normalizeBrandPhone } from "@/lib/auth/brand-phone";
import { getBrandPhoneCountryBySlug } from "@/lib/data/brand-phone-country";
import { normalizeAuthPhone, normalizeOwnerPhone } from "@/lib/auth/owner-phone";
import { linkCustomerAfterSupabasePhoneOtp } from "@/lib/auth/customer-phone-auth";
import { recordNewCustomerRegistration, type RegistrationSource } from "@/lib/analytics/registration-attribution";

const PASSWORD_RECOVERY_COOKIE = "barndaksa_password_recovery";
const CUSTOMER_SESSION_DAYS = 30;

async function requireCustomerAuthService(cafeSlug: string, source: RegistrationSource) {
  if (source !== "loyalty") {
    requireStorefrontEnabled();
    return;
  }
  // Source is caller-controlled; a loyalty label is not authorization.
  const features = await getPublicCafeFeatureCodesBySlug(cafeSlug);
  if (!featureCodesAllow(features, "loyalty")) throw new Error("خدمة الولاء غير مفعلة لهذه العلامة");
}

type BasicActionResult = {
  ok: boolean;
  message: string;
  redirectTo?: string | null;
};

type CustomerAuthActionResult = {
  ok: boolean;
  message: string;
  session?: BarndaksaCustomerSession;
};

type CustomerPasswordResetActionResult = {
  ok: boolean;
  message: string;
};

type OwnerProfileAccessRow = {
  brand_management_accounts?: unknown;
  full_name?: string | null;
  email?: string | null;
  role?: string | null;
  status?: string | null;
};

type CafeMembershipRow = {
  cafe_id?: string | null;
  cafes?: { id?: string | null; name?: string | null; slug?: string | null; business_category?: string | null } | Array<{ id?: string | null; name?: string | null; slug?: string | null; business_category?: string | null }> | null;
};

function getAppBaseUrl() {
  return (
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    "http://localhost:3000"
  );
}

function logAuthError(context: string, error: unknown) {
  if (!error || typeof error !== "object") {
    console.error(context, { error: String(error) });
    return;
  }

  const details = error as {
    name?: string;
    message?: string;
    status?: number;
    code?: string;
  };

  console.error(context, {
    name: details.name,
    message: details.message,
    status: details.status,
    code: details.code,
  });
}

function normalizeSlugForCookie(slug: string) {
  return slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 80);
}

function getCustomerSessionCookieName(slug: string) {
  return `barndaksa_customer_session_${normalizeSlugForCookie(slug)}`;
}

async function createCustomerSessionCookie(cafeSlug: string, customerId: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + CUSTOMER_SESSION_DAYS * 24 * 60 * 60 * 1000);
  await persistCustomerSession(customerId, token, expiresAt);

  const cookieStore = await cookies();
  cookieStore.set(getCustomerSessionCookieName(cafeSlug), token, {
    httpOnly: true,
    expires: expiresAt,
    path: `/c/${normalizeSlugForCookie(cafeSlug)}`,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
}

async function deleteCustomerSessionCookie(cafeSlug: string): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(getCustomerSessionCookieName(cafeSlug), "", {
    httpOnly: true,
    maxAge: 0,
    path: `/c/${normalizeSlugForCookie(cafeSlug)}`,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
}

export async function loginOwnerAction(
  email: string,
  password: string,
): Promise<BasicActionResult> {
  try {
    const supabase = await createClient();
    const normalizedEmail = email.trim().toLowerCase();
    const phoneLogin = normalizedEmail.includes("@") ? null : normalizeOwnerPhone(normalizedEmail);
    const authEmail = !phoneLogin && !normalizedEmail.includes("@")
      ? ownerLoginAliasEmail(normalizedEmail) ?? normalizedEmail
      : normalizedEmail;
    let { data: authData, error: authError } = await supabase.auth.signInWithPassword(
      phoneLogin ? { phone: `+${phoneLogin}`, password } : { email: authEmail, password },
    );

    // Infrastructure failures must not be reported as an incorrect password or
    // trigger additional identity-provider requests while service is restricted.
    if (authError?.status === 402 || (authError?.status ?? 0) >= 500 || authError?.name === "AuthRetryableFetchError") {
      return { ok: false as const, message: "خدمة تسجيل الدخول غير متاحة مؤقتًا يرجى المحاولة لاحقًا أو التواصل مع دعم برندة", redirectTo: null };
    }
    if (authError?.status === 429) {
      return { ok: false as const, message: "محاولات الدخول كثيرة يرجى الانتظار قليلًا ثم المحاولة مجددًا", redirectTo: null };
    }

    // The contact email is only a login alias for new phone-primary owners.
    // It is never an Auth recovery address or a claim of verified email ownership.
    if (!phoneLogin && ["email_not_confirmed", "invalid_credentials"].includes(authError?.code ?? "")) {
      const admin = createAdminClient();
      const owner = await admin.from("profiles").select("id,phone").eq("email", normalizedEmail).eq("role", "cafe_owner").eq("status", "active").maybeSingle();
      if (owner.data?.id) {
        const account = await admin.auth.admin.getUserById(String(owner.data.id));
        const user = account.data.user;
        const verifiedPhone = user?.phone ? normalizeAuthPhone(user.phone) : null;
        if (user?.app_metadata?.owner_onboarding_id && user.phone_confirmed_at && user.phone && !user.email && verifiedPhone && (verifiedPhone === normalizeAuthPhone(String(owner.data.phone ?? "")) || verifiedPhone === normalizeOwnerPhone(String(owner.data.phone ?? "")))) {
          const result = await supabase.auth.signInWithPassword({ phone: user.phone, password });
          if (result.data.user?.id === owner.data.id) {
            authData = result.data;
            authError = result.error;
          } else if (result.data.session) {
            await supabase.auth.signOut({ scope: "local" });
          }
        }
      }
    }

    if (authError || !authData.user) {
      const { loginRepresentativeWithPassword } = await import("@/lib/data/representatives");
      const representativeId = await loginRepresentativeWithPassword(normalizedEmail, password);

      if (representativeId) {
        return {
          ok: true as const,
          message: "تم تسجيل الدخول بنجاح",
          redirectTo: "/representative",
        };
      }

      const { loginCashierWithPassword, getCashierLandingPath } = await import("@/lib/data/cashier");
      const cashier = await loginCashierWithPassword(normalizedEmail, password);

      if (cashier) {
        return {
          ok: true as const,
          message: "تم تسجيل الدخول بنجاح",
          redirectTo: await getCashierLandingPath(),
        };
      }

      return { ok: false as const, message: "بيانات الدخول غير صحيحة", redirectTo: null };
    }

    const { data: profileData, error: profileError } = await supabase
      .from("profiles")
      .select("id, full_name, email, role, status, brand_management_accounts(user_id)")
      .eq("id", authData.user.id)
      .maybeSingle();
    const profile = profileData as OwnerProfileAccessRow | null;

    if (profileError) return { ok: false as const, message: "تعذر التحقق من حالة الحساب مؤقتًا حاول مجددًا", redirectTo: null };
    if (!profile) {
      await supabase.auth.signOut({ scope: "local" });
      return { ok: false as const, message: "ملف الحساب غير موجود داخل المنصة", redirectTo: null };
    }

    if (profile.status !== "active") {
      await supabase.auth.signOut({ scope: "local" });
      return { ok: false as const, message: "هذا الحساب موقوف", redirectTo: null };
    }

    if (profile.role === "platform_admin") {
      return { ok: true as const, message: "تم تسجيل الدخول بنجاح", redirectTo: "/admin" };
    }

    if (["cafe_owner", "cafe_manager", "cafe_staff"].includes(String(profile.role))) {
      const registered = hasManagementRegistration(profile.brand_management_accounts);
      if (registered || authData.user.app_metadata?.brand_management === true) {
        const { readBrandManagement } = await import("@/lib/brands/management");
        await readBrandManagement(supabase, authData.user, registered);
        (await cookies()).delete(managedBrandCookie);
        return { ok: true as const, message: "تم تسجيل الدخول بنجاح", redirectTo: "/brands" };
      }
      const { data: membershipData } = await supabase
        .from("cafe_members")
        .select("cafe_id,cafes(id,name,slug,business_category)")
        .eq("user_id", authData.user.id)
        .limit(1)
        .maybeSingle();
      const membership = membershipData as CafeMembershipRow | null;

      const cafeRaw = Array.isArray(membership?.cafes)
        ? membership?.cafes[0]
        : membership?.cafes;
      const cafe = cafeRaw as { business_category?: string | null } | null | undefined;
      const cafeId = String(cafeRaw?.id ?? membership?.cafe_id ?? "");

      if (cafeId) {
        await recordOperationEvent({
          cafeId,
          eventType: operationEventTypes.brandLogin,
          actorType: "brand_user",
          actorId: authData.user.id,
          actorName: profile.full_name ?? authData.user.user_metadata?.full_name ?? "",
          actorEmail: profile.email ?? authData.user.email ?? normalizedEmail,
          entityType: "dashboard",
          metadata: {
            role: profile.role ?? "",
            cafeName: cafeRaw?.name ?? "",
            cafeSlug: cafeRaw?.slug ?? "",
          },
        });
      }

      return {
        ok: true as const,
        message: "تم تسجيل الدخول بنجاح",
        redirectTo: getDashboardPathForCategory(cafe?.business_category),
      };
    }

    // Loco employees whose owner enabled dashboard login (user request 2026-11-17)
    const { findBrandStaffLanding } = await import("@/lib/staff/brand-staff-server");
    const staffLanding = await findBrandStaffLanding(authData.user.id);
    if (staffLanding) return { ok: true as const, message: "تم تسجيل الدخول بنجاح", redirectTo: staffLanding };

    await supabase.auth.signOut({ scope: "local" });
    return { ok: false as const, message: "لا تملك صلاحية الدخول لهذه اللوحة", redirectTo: null };
  } catch (error) {
    console.error("[loginOwnerAction]", error);
    return { ok: false as const, message: "تعذر تسجيل الدخول", redirectTo: null };
  }
}

export async function loginUnifiedAction(email: string, password: string) {
  const result = await loginOwnerAction(email, password);
  if (!result.ok || !result.redirectTo) return result;
  redirect(result.redirectTo);
}

export async function requestOwnerRegistrationOtpAction() {
  return manualOwnerRegistration();
}

export async function resolveOwnerRegistrationMapAction() {
  return null;
}

export async function verifyOwnerRegistrationOtpAction() {
  return manualOwnerRegistration();
}

export async function registerCafeOwnerAction() {
  return manualOwnerRegistration();
}

export async function requestPasswordResetAction(
  email: string,
): Promise<BasicActionResult> {
  const parsed = z.string().trim().email().safeParse(email);
  if (!parsed.success) {
    return { ok: false as const, message: "أدخل بريدًا إلكترونيًا صحيحًا" };
  }

  const supabase = await createClient();
  const appUrl = getAppBaseUrl();

  await supabase.auth.resetPasswordForEmail(parsed.data.toLowerCase(), {
    redirectTo: `${appUrl}/auth/callback?next=${encodeURIComponent("/auth/update-password")}`,
  });

  return {
    ok: true as const,
    message: "إذا كان البريد مسجلًا لدينا سيصلك رابط استعادة كلمة المرور خلال دقائق",
  };
}

export async function getPasswordRecoveryStateAction(): Promise<{ ok: boolean }> {
  const cookieStore = await cookies();
  if (cookieStore.get(PASSWORD_RECOVERY_COOKIE)?.value !== "1") {
    return { ok: false as const };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return { ok: false as const };
  }

  return { ok: true as const };
}

export async function confirmPasswordRecoverySessionAction(): Promise<{ ok: boolean }> {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return { ok: false as const };
  }

  const cookieStore = await cookies();
  cookieStore.set(PASSWORD_RECOVERY_COOKIE, "1", {
    httpOnly: true,
    maxAge: 15 * 60,
    path: "/",
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });

  return { ok: true as const };
}

export async function updatePasswordAction(
  password: string,
  confirmPassword?: string,
): Promise<BasicActionResult> {
  const parsed = z.string().min(8).max(72).safeParse(password);
  if (!parsed.success) {
    return {
      ok: false as const,
      message: "كلمة المرور الجديدة يجب ألا تقل عن 8 أحرف",
    };
  }

  if (confirmPassword !== undefined && parsed.data !== confirmPassword) {
    return {
      ok: false as const,
      message: "تأكيد كلمة المرور يجب أن يطابق كلمة المرور الجديدة",
    };
  }

  const cookieStore = await cookies();
  if (cookieStore.get(PASSWORD_RECOVERY_COOKIE)?.value !== "1") {
    return {
      ok: false as const,
      message: "رابط استعادة كلمة المرور غير صالح أو منتهي اطلب رابطًا جديدًا",
    };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return {
      ok: false as const,
      message: "رابط استعادة كلمة المرور غير صالح أو منتهي اطلب رابطًا جديدًا",
    };
  }

  const { error } = await supabase.auth.updateUser({ password: parsed.data });
  if (error) {
    return {
      ok: false as const,
      message: "تعذر تحديث كلمة المرور اطلب رابطًا جديدًا وحاول مرة أخرى",
    };
  }

  cookieStore.delete(PASSWORD_RECOVERY_COOKIE);
  return {
    ok: true as const,
    message: "تم تحديث كلمة المرور بنجاح يمكنك تسجيل الدخول الآن",
  };
}

const changeOwnerPasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).max(72),
  confirmPassword: z.string().min(1),
});

export async function changeOwnerPasswordAction(input: {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<BasicActionResult> {
  const parsed = changeOwnerPasswordSchema.safeParse(input);
  if (!parsed.success) {
    const errors = parsed.error.flatten().fieldErrors;
    if (errors.currentPassword) {
      return { ok: false as const, message: "كلمة المرور الحالية مطلوبة" };
    }
    if (errors.newPassword) {
      return { ok: false as const, message: "كلمة المرور الجديدة يجب ألا تقل عن 8 أحرف" };
    }
    return { ok: false as const, message: "تحقق من حقول كلمة المرور وحاول مرة أخرى" };
  }

  const { currentPassword, newPassword, confirmPassword } = parsed.data;

  if (newPassword !== confirmPassword) {
    return {
      ok: false as const,
      message: "تأكيد كلمة المرور يجب أن يطابق كلمة المرور الجديدة",
    };
  }

  if (currentPassword === newPassword) {
    return {
      ok: false as const,
      message: "كلمة المرور الجديدة يجب أن تكون مختلفة عن كلمة المرور الحالية",
    };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user || (!user.email && !user.phone)) {
    if (userError) logAuthError("[changeOwnerPasswordAction:getUser]", userError);
    return {
      ok: false as const,
      message: "يجب تسجيل الدخول لتغيير كلمة المرور",
    };
  }

  const { data: profileData, error: profileError } = await supabase
    .from("profiles")
    .select("role, status")
    .eq("id", user.id)
    .maybeSingle();
  const profile = profileData as OwnerProfileAccessRow | null;

  if (
    profileError ||
    !profile ||
    profile.status !== "active" ||
    !["cafe_owner", "cafe_manager", "cafe_staff"].includes(String(profile.role))
  ) {
    if (profileError) logAuthError("[changeOwnerPasswordAction:profile]", profileError);
    return {
      ok: false as const,
      message: "لا تملك صلاحية تغيير كلمة مرور هذا الحساب",
    };
  }

  const verifyClient = createSupabaseJsClient(
    requireSupabaseUrl(),
    requireSupabaseAnonKey(),
    {
      auth: {
        autoRefreshToken: false,
        detectSessionInUrl: false,
        persistSession: false,
      },
    }
  );

  const identity = user.email && user.email_confirmed_at ? { email: user.email }
    : user.phone && user.phone_confirmed_at ? { phone: user.phone } : null;
  if (!identity) return { ok: false, message: "تحتاج إلى بريد أو رقم جوال مؤكّد لتغيير كلمة المرور" };

  const { data: verified, error: verifyError } = await verifyClient.auth.signInWithPassword({
    ...identity, password: currentPassword,
  });
  if (verified.session) await verifyClient.auth.signOut({ scope: "local" });
  if (verifyError) {
    logAuthError("[changeOwnerPasswordAction:verifyCurrentPassword]", verifyError);
    if (verifyError.code === "invalid_credentials") return { ok: false, message: "كلمة المرور الحالية غير صحيحة" };
    if (verifyError.status === 429) return { ok: false, message: "محاولات التحقق كثيرة انتظر قليلًا ثم حاول مجددًا" };
    if (verifyError.code === "email_not_confirmed" || verifyError.code === "phone_not_confirmed") {
      return { ok: false, message: "تحتاج إلى تأكيد وسيلة الدخول لتغيير كلمة المرور" };
    }
    return { ok: false, message: "تعذر التحقق من كلمة المرور الآن حاول مرة أخرى" };
  }
  if (verified.user?.id !== user.id || !verified.session) {
    return { ok: false, message: "تعذر التحقق من هوية الحساب" };
  }

  const admin = createAdminClient();
  const { error: updateError } = await admin.auth.admin.updateUserById(user.id, {
    password: newPassword,
  });
  if (updateError) {
    logAuthError("[changeOwnerPasswordAction:updateUserById]", updateError);
    const weakPassword =
      updateError.message?.toLowerCase().includes("password") ||
      updateError.message?.toLowerCase().includes("weak") ||
      updateError.message?.toLowerCase().includes("strength");

    return {
      ok: false as const,
      message: weakPassword
        ? "كلمة المرور الجديدة ضعيفة أو غير مقبولة"
        : "تعذر تغيير كلمة المرور حاول مرة أخرى",
    };
  }

  return { ok: true as const, message: "تم تغيير كلمة المرور بنجاح" };
}

export async function logoutAction(): Promise<never> {
  const supabase = await createClient();
  const store = await cookies();
  const token = store.get("barndaksa_cashier_session")?.value;
  if (token) await supabase.rpc("logout_cafe_cashier", { p_session_token: token });
  store.delete("barndaksa_cashier_session");
  store.delete(managedBrandCookie);
  await clearMaintenanceSessionCookie();
  await supabase.auth.signOut({ scope: "local" });
  redirect("/login");
}

export async function registerCustomerAction(
  cafeSlug: string,
  email: string,
  password: string,
  fullName: string,
  phone: string
): Promise<CustomerAuthActionResult> {
  requireStorefrontEnabled();
  try {
    if (isPhoneOtpRequiredForBrand(cafeSlug)) {
      return {
        ok: false,
        message: "استخدم التسجيل برقم الجوال ورمز التحقق",
      };
    }

    const session = await registerCustomer({ cafeSlug, email, password, fullName, phone });
    await recordNewCustomerRegistration(session.id, "storefront");
    await createCustomerSessionCookie(cafeSlug, session.id);
    return { ok: true, message: "تم إنشاء الحساب بنجاح", session };
  } catch (error) {
    console.error("[registerCustomerAction]", error);
    const safeOtpError =
      error instanceof Error && /[\u0600-\u06ff]/.test(error.message)
        ? error.message
        : "تعذر إنشاء الحساب بعد التحقق حاول مرة أخرى";
    return {
      ok: false,
      message: isPhoneOtpRequiredForBrand(cafeSlug)
        ? safeOtpError
        : error instanceof Error
          ? error.message
          : "تعذر إنشاء الحساب تحقق من البيانات وحاول مرة أخرى",
    };
  }
}

export async function requestCustomerPhoneOtpAction(
  cafeSlug: string,
  phone: string,
  purpose: CustomerPhoneOtpPurpose,
  registrationSource: RegistrationSource = "storefront",
) {
  await requireCustomerAuthService(cafeSlug, registrationSource);
  try {
    if (purpose !== "customer_signup" && purpose !== "customer_login") {
      return {
        required: true as const,
        ok: false as const,
        message: "تعذر إرسال رمز التحقق حاول مرة أخرى",
      };
    }
    return await requestCustomerPhoneOtp(cafeSlug, phone, purpose, registrationSource);
  } catch (error) {
    logAuthError("[requestCustomerPhoneOtpAction]", error);
    return {
      required: true as const,
      ok: false as const,
      message: "تعذر إرسال رمز التحقق حاول مرة أخرى",
    };
  }
}

export async function completeCustomerPhoneOtpAction(
  cafeSlug: string,
  phone: string,
  code: string,
  purpose: CustomerPhoneOtpPurpose,
  fullName?: string,
  registrationSource: RegistrationSource = "storefront",
) {
  await requireCustomerAuthService(cafeSlug, registrationSource);
  try {
    if (purpose !== "customer_signup" && purpose !== "customer_login") {
      return { ok: false as const, message: "تعذر التحقق من الرمز" };
    }
    if (!isPhoneOtpRequiredForBrand(cafeSlug, registrationSource)) {
      return { ok: false as const, message: "التحقق غير متاح لهذه العلامة" };
    }
    const parsedName =
      purpose === "customer_signup"
        ? z.string().trim().min(2).max(120).safeParse(fullName)
        : null;
    if (purpose === "customer_signup" && !parsedName?.success) {
      return {
        ok: false as const,
        message: "أدخل اسمًا صحيحًا من حرفين إلى 120 حرفًا",
      };
    }
    const phoneCountry = await getBrandPhoneCountryBySlug(cafeSlug);
    const phoneNormalized = normalizeBrandPhone(phone, phoneCountry);
    if (
      !phoneNormalized ||
      !isAllowedCustomerOtpPhone(phoneNormalized, cafeSlug, registrationSource) ||
      !/^\d{6}$/.test(code)
    ) {
      return { ok: false as const, message: "رمز التحقق غير صحيح" };
    }

    const supabase = await createClient();
    const { data: verified, error: verificationError } =
      await supabase.auth.verifyOtp({
        phone: `+${phoneNormalized}`,
        token: code,
        type: "sms",
      });
    if (verificationError || !verified.user || !verified.session) {
      return { ok: false as const, message: "رمز التحقق غير صحيح أو منتهي" };
    }
    if (normalizeBrandPhone(verified.user.phone ?? "", phoneCountry) !== phoneNormalized) {
      await supabase.auth.signOut({ scope: "local" });
      return { ok: false as const, message: "تعذر التحقق من رقم الجوال" };
    }

    const finalized = await linkCustomerAfterSupabasePhoneOtp({
      slug: cafeSlug,
      phone,
      purpose,
      authUserId: verified.user.id,
      registrationSource,
      ...(purpose === "customer_signup"
        ? { fullName: parsedName?.data }
        : {}),
    });
    if (!finalized.ok) {
      await supabase.auth.signOut({ scope: "local" });
      return {
        ok: false as const,
        message: finalized.message,
        reason: finalized.reason,
      };
    }
    await createCustomerSessionCookie(cafeSlug, finalized.session.id);
    return {
      ok: true as const,
      message:
        purpose === "customer_signup"
          ? "تم إنشاء الحساب وتسجيل الدخول"
          : "تم تسجيل الدخول",
      returningCustomer: finalized.returningCustomer,
      session: finalized.session,
    };
  } catch (error) {
    logAuthError("[completeCustomerPhoneOtpAction]", error);
    return {
      ok: false as const,
      message: "تعذر التحقق من الرمز حاول مرة أخرى",
    };
  }
}

export async function loginCustomerAction(
  cafeSlug: string,
  email: string,
  password: string
): Promise<CustomerAuthActionResult> {
  requireStorefrontEnabled();
  try {
    const session = await loginCustomerByEmail({ cafeSlug, email, password });
    await createCustomerSessionCookie(cafeSlug, session.id);
    return { ok: true, message: "تم تسجيل الدخول", session };
  } catch (error) {
    console.error("[loginCustomerAction]", error);
    return {
      ok: false,
      message:
        error instanceof Error
          ? error.message
          : "بيانات الدخول غير صحيحة",
    };
  }
}

export async function getCustomerSessionAction(
  cafeSlug: string,
): Promise<BarndaksaCustomerSession | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) {
    const cafe = await getPublicCafeBySlugAdmin(cafeSlug);
    if (cafe) {
      const admin = createAdminClient();
      const { data: profile } = await admin
        .from("customer_profiles")
        .select("*")
        .eq("cafe_id", cafe.id)
        .eq("user_id", user.id)
        .maybeSingle();
      if (profile) return mapCustomerProfileToSession(cafeSlug, profile);
    }
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(getCustomerSessionCookieName(cafeSlug))?.value;
  if (!token) return null;

  const profile = await getCustomerProfileBySessionToken(cafeSlug, token);
  if (!profile) return null;
  return mapCustomerProfileToSession(cafeSlug, profile);
}

export async function logoutCustomerAction(cafeSlug?: string): Promise<void> {
  if (!cafeSlug) return;
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" });

  const cookieStore = await cookies();
  const token = cookieStore.get(getCustomerSessionCookieName(cafeSlug))?.value;
  if (token) {
    const profile = await getCustomerProfileBySessionToken(cafeSlug, token);
    if (profile?.id) {
      await clearPersistedCustomerSession(String(profile.id));
    }
  }

  await deleteCustomerSessionCookie(cafeSlug);
}

export async function changeCustomerPasswordAction(input: {
  cafeSlug: string;
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<CustomerPasswordResetActionResult> {
  requireStorefrontEnabled();
  try {
    const session = await getCustomerSessionAction(input.cafeSlug);
    if (!session) {
      return { ok: false as const, message: "يجب تسجيل الدخول لتغيير كلمة المرور" };
    }

    await changeCustomerPassword({
      cafeSlug: input.cafeSlug,
      customerId: session.id,
      currentPassword: input.currentPassword,
      newPassword: input.newPassword,
      confirmPassword: input.confirmPassword,
    });

    return { ok: true as const, message: "تم تغيير كلمة المرور بنجاح" };
  } catch (error) {
    return {
      ok: false as const,
      message:
        error instanceof Error
          ? error.message
          : "تعذر تغيير كلمة المرور الآن حاول مرة أخرى",
    };
  }
}

export async function requestCustomerPasswordResetAction(
  cafeSlug: string,
  email: string,
): Promise<CustomerPasswordResetActionResult> {
  requireStorefrontEnabled();
  const parsedEmail = z.string().trim().email().safeParse(email);
  if (!parsedEmail.success) {
    return { ok: false as const, message: "أدخل بريدًا إلكترونيًا صحيحًا" };
  }

  try {
    const reset = await createCustomerPasswordReset({
      cafeSlug,
      email: parsedEmail.data,
    });

    if (reset && isBarndaksaEmailConfigured()) {
      const appUrl = getAppBaseUrl();
      const resetUrl = `${appUrl}/c/${encodeURIComponent(cafeSlug)}/reset-password?token=${encodeURIComponent(reset.token)}`;

      await sendBarndaksaEmail({
        to: reset.email,
        subject: `استعادة كلمة مرور ${reset.cafeName}`,
        text: `افتح رابط استعادة كلمة المرور الخاص بـ ${reset.cafeName}: ${resetUrl}`,
        html: `
          <div dir="rtl" style="font-family:Arial,sans-serif;line-height:1.8">
            <h2>استعادة كلمة المرور</h2>
            <p>مرحبًا ${escapeEmailHtml(reset.customerName)} يمكنك تعيين كلمة مرور جديدة لحسابك في <strong>${escapeEmailHtml(reset.cafeName)}</strong> من الرابط التالي:</p>
            <p><a href="${resetUrl}">تعيين كلمة مرور جديدة</a></p>
            <p>إذا لم تطلب الاستعادة فتجاهل هذه الرسالة</p>
          </div>
        `,
      });
    }
  } catch (error) {
    console.error("[requestCustomerPasswordResetAction]", {
      message: error instanceof Error ? error.message : "unknown error",
    });
  }

  return {
    ok: true as const,
    message:
      "إذا كان البريد مسجلًا لدى هذه العلامة سيصلك رابط استعادة كلمة المرور خلال دقائق",
  };
}

export async function resetCustomerPasswordAction(input: {
  cafeSlug: string;
  token: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<CustomerPasswordResetActionResult> {
  requireStorefrontEnabled();
  try {
    await resetCustomerPasswordWithToken(input);
    return {
      ok: true as const,
      message: "تم تحديث كلمة المرور بنجاح يمكنك تسجيل الدخول الآن",
    };
  } catch (error) {
    return {
      ok: false as const,
      message:
        error instanceof Error
          ? error.message
          : "تعذر حفظ كلمة المرور اطلب رابطًا جديدًا وحاول مرة أخرى",
    };
  }
}
