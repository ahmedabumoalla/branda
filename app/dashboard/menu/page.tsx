export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

import { LorcaServicesDashboard } from "@/components/dashboard/pages/lorca-services-dashboard";
import { isLorcaPortfolio } from "@/lib/lorca/profile";
import { MenuPageClient } from "@/components/dashboard/pages/menu-page";
import { DashboardFeatureBlockedState } from "@/components/dashboard/feature-blocked-state";
import { isSupabaseConfigured } from "@/lib/barndaksa/env";
import { getOwnerFeatureCodes } from "@/lib/data/feature-entitlements";
import { getOwnerMenu } from "@/lib/data/menu";
import { featureCodesAllow } from "@/lib/platform/feature-gates";
import { getOwnerMenuBranches } from "@/lib/data/menu-branches";
import { BranchInheritedMenu } from "@/components/dashboard/pages/branch-inherited-menu";
import { requireOwnerCafeContext } from "@/lib/data/cafes";
import { redirect } from "next/navigation";
import { readAwladDraft, canPreviewAwlad } from "@/lib/data/awlad-preview";
import { isAwladAlIzz } from "@/lib/menu/awlad-al-izz";

type MenuLoadResult =
  | { status: "ready"; menu: Awaited<ReturnType<typeof getOwnerMenu>>; branches: Awaited<ReturnType<typeof getOwnerMenuBranches>>["branches"]; branch: Awaited<ReturnType<typeof getOwnerMenuBranches>>["branches"][number] | null }
  | { status: "blocked"; title: string }
  | { status: "integrated" }
  | { status: "error" };

async function loadDashboardMenu(branchId?: string): Promise<MenuLoadResult> {
  try {
    const [features, cafe] = await Promise.all([getOwnerFeatureCodes(), requireOwnerCafeContext("menu")]);
    if (!cafe.staff && !isLorcaPortfolio(cafe.slug) && featureCodesAllow(features, "finance") && featureCodesAllow(features, "menu")) {
      return { status: "integrated" };
    }
    if (!featureCodesAllow(features, "menu")) {
      return { status: "blocked", title: isLorcaPortfolio(cafe.slug) ? "الموقع والخدمات" : "المنيو والمنتجات" };
    }

    // An explicit branch is independently tenant-validated by getOwnerMenu
    // Fetch its catalogue alongside the selector instead of waiting another round trip
    if (branchId && branchId !== "main") {
      const [{ branches }, menu] = await Promise.all([getOwnerMenuBranches(), getOwnerMenu(branchId)]);
      const branch = branches.find(item => item.id === branchId);
      return branch ? { status: "ready", menu, branches, branch } : { status: "error" };
    }
    const [{ branches }, menu] = await Promise.all([getOwnerMenuBranches(), getOwnerMenu("main")]);
    const branch = branches.find(item => item.brandMenuRoot) ?? null;
    return { status: "ready", menu, branches, branch };
  } catch {
    return { status: "error" };
  }
}

export default async function DashboardMenuPage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  if (!isSupabaseConfigured()) {
    return (
      <MenuPageClient
        initialProducts={[]}
        initialCategories={[]}
        configError="قم بإعداد Supabase في .env.local ثم شغّل migration"
      />
    );
  }

  const branchId = (await searchParams).branch;
  const result = await loadDashboardMenu(branchId);

  if (result.status === "integrated") {
    const query = new URLSearchParams({ view: "products" });
    if (branchId && branchId !== "main") query.set("branch", branchId);
    redirect(`/dashboard/system/inventory/items?${query}`);
  }

  if (result.status === "blocked") {
    return <DashboardFeatureBlockedState title={result.title} />;
  }

  if (result.status === "error") {
    return (
      <MenuPageClient
        initialProducts={[]}
        initialCategories={[]}
        configError="تعذر تحميل المنيو — تأكد من تسجيل الدخول وربط العلامة"
      />
    );
  }

  if (isLorcaPortfolio(result.menu.cafe.slug)) {
    const branches = result.branches.some(branch => branch.brandMenuRoot) ? result.branches
      : [{ id: "main", name: "الموقع الأساسي" }, ...result.branches];
    return <LorcaServicesDashboard key={result.branch?.id ?? "main"} products={result.menu.products} categories={result.menu.categories}
      branchId={result.branch?.id ?? null} branchSlug={result.branch?.slug} branches={branches}
      inherited={Boolean(result.branch?.usesBrandMenu)} canViewRequests={["owner", "manager", "platform_admin"].includes(result.menu.cafe.role)} />;
  }

  if (result.branch?.usesBrandMenu) {
    return <BranchInheritedMenu cafeSlug={result.menu.cafe.slug} branch={result.branch} products={result.menu.products} categories={result.menu.categories} mainMenuHref="/dashboard/menu?branch=main" />;
  }

  const selectorBranches = result.branches.some(branch => branch.brandMenuRoot)
    ? result.branches.map(branch => branch.brandMenuRoot ? { ...branch, name: "المنيو الأساسي للعلامة" } : branch)
    : [{ id: "main", name: "المنيو الأساسي للعلامة", slug: "" }, ...result.branches];
  const menuDataKey = [
    result.branch?.id ?? "unbranched",
    ...result.menu.products.map((product) => product.id).sort(),
    "categories",
    ...result.menu.categories.map((category) => category.id).sort(),
  ].join(":");

  const awlad = isAwladAlIzz(result.menu.cafe.id);
  const draft = canPreviewAwlad(result.menu.cafe.id, result.menu.products, result.menu.categories, result.branch) ? readAwladDraft() : null;
  return (
    <MenuPageClient
      key={menuDataKey}
      awlad={awlad}
      localDraft={Boolean(draft)}
      initialProducts={draft?.products ?? result.menu.products}
      initialCategories={draft?.categories ?? result.menu.categories}
      businessCategory={result.menu.cafe.businessCategory}
      cafeSlug={result.menu.cafe.slug}
      currencyCode={result.menu.currencyCode}
      currencyLabel={result.menu.currencyLabel}
      branchId={result.branch?.id ?? null}
      branchName={result.branch?.name}
      branchSlug={result.branch?.slug}
      branches={selectorBranches}
    />
  );
}
