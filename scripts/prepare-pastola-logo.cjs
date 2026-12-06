// Run --upload before migration 20261206010100, then --verify after it.
// With no flag, validate only the release asset; no credentials or network needed.
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { createHash } = require("node:crypto");
const { createClient } = require("@supabase/supabase-js");

const cafeId = "805e0c9c-00b8-4572-b299-a0d0df9a87c1";
const slug = "brand-6621f752c38c";
const digest = "9e03c06924e6a17b059a1c873a30ec58b18ebca286e19a24b4381e5cec89df48";
const key = `${cafeId}/logo/pastola-${digest.slice(0, 16)}.webp`;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function main() {
  const [mode, ...extra] = process.argv.slice(2);
  if (extra.length || ![undefined, "--upload", "--verify"].includes(mode)) throw new Error("Expected --upload, --verify, or no argument");
  const bytes = readFileSync(resolve(__dirname, "../public/menu-art/pastola/logo-ink.webp"));
  if (sha256(bytes) !== digest) throw new Error("Official espresso wordmark differs from the reviewed asset");
  if (!mode) {
    console.log("Verified local Pastola logo", digest);
    return;
  }

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const cafe = await db.from("cafes").select("id").eq("id", cafeId).eq("slug", slug)
    .eq("status", "active").is("deleted_at", null).single();
  if (cafe.error || !cafe.data) throw new Error("Active Pastola account not found");
  const bucket = db.storage.from("cafe-logos");
  if (mode === "--upload") {
    // A retry may find this immutable key. Only the byte-for-byte download below establishes success.
    await bucket.upload(key, bytes, { contentType: "image/webp", upsert: false });
  }
  const stored = await bucket.download(key);
  if (stored.error || !stored.data || sha256(Buffer.from(await stored.data.arrayBuffer())) !== digest) {
    throw new Error("Stored logo unavailable or content differs");
  }
  if (mode === "--verify") {
    for (const table of ["cafe_settings", "cafe_custom_identity"]) {
      const row = await db.from(table).select("logo_storage_path,logo_url").eq("cafe_id", cafeId).single();
      if (row.error || row.data?.logo_storage_path !== key || row.data.logo_url !== null) {
        throw new Error(`Pastola logo reference differs in ${table}`);
      }
    }
  }
  console.log(mode === "--upload" ? "Verified immutable Pastola logo upload" : "Verified stored logo and both account references");
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
