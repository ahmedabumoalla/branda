import { getPublicHomeCatalog } from "@/lib/data/public-home-catalog";

export const dynamic = "force-dynamic";

export async function GET() {
  const catalog = await getPublicHomeCatalog();
  const failed = catalog.errors.plans || catalog.errors.partners || catalog.errors.menus;
  return Response.json(catalog, {
    status: catalog.errors.plans && catalog.errors.partners ? 503 : 200,
    // The catalogue is public and the same for every visitor: the CDN keeps a complete answer for five minutes and serves it
    // up to an hour more while it refreshes in the background, inside the two hours its logo links stay signed, so a quiet
    // spell never leaves a visitor or the speed guard waiting on a cold read. A partial answer is never kept
    headers: {
      "Cache-Control": failed ? "no-store, max-age=0" : "public, max-age=0, s-maxage=300, stale-while-revalidate=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
