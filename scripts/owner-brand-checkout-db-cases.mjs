import { readFile } from "node:fs/promises";

export const ownerCheckoutInputs = [
  "supabase/migrations/20261208070000_subscription_checkout_groups.sql",
  "supabase/migrations/20261209195000_owner_brand_checkout_scope.sql",
  "scripts/owner-brand-checkout-db-cases.mjs",
];

export async function checkOwnerBrandCheckout({ db, query, value, id, check, denied, owner, reset }) {
  await reset();
  await db.exec(`RESET ROLE;
    CREATE SCHEMA subscription_card_private;
    CREATE TABLE subscription_card_private.renewal_attempts(request_id uuid, status text);
    ALTER TABLE public.subscription_payment_requests ADD COLUMN checkout_group uuid;
    DROP INDEX public.idx_subscription_payment_requests_open_cafe;`);
  const groups = await readFile(ownerCheckoutInputs[0], "utf8");
  for (const signature of ["CREATE OR REPLACE FUNCTION public.quote_bank_subscription(", "CREATE FUNCTION public.create_subscription_checkout("]) {
    const start = groups.indexOf(signature);
    const delimiter = "$function$;";
    const end = groups.indexOf(delimiter, start);
    if (start < 0 || end < 0) throw new Error("Missing checkout fixture function");
    await db.exec(groups.slice(start, end + delimiter.length));
  }
  await db.exec(await readFile(ownerCheckoutInputs[1], "utf8"));
  await owner();
  const quote = (cafe) => value("select public.quote_bank_subscription_for_brand($1, 'menu', 1)", [cafe]);
  const request = (cafe) => value("select public.create_bank_subscription_request_for_brand($1, 'menu', 1)", [cafe]);
  const legacy = () => value("select public.quote_bank_subscription('menu', 1)");
  check((await legacy()).totalAmount === (await quote(id(1))).totalAmount, "single-owner legacy quote preserved");
  await db.exec("RESET ROLE");
  await query("insert into public.cafes(id,owner_user_id) values($1,$2)", [id(3), id(11)]);
  await owner();
  await denied(legacy);
  await denied(() => quote(id(2)));
  await denied(() => request(id(2)));
  const source = await request(id(1));
  const sibling = await request(id(3));
  check(await value("select cafe_id from public.subscription_payment_requests where id=$1", [sibling]) === id(3), "new brand pays its own subscription");
  const loyalty = await value("select public.quote_bank_subscription_for_brand($1,'loyalty',1)", [id(3)]);
  const total = Number(loyalty.totalAmount) + Number((await quote(id(3))).totalAmount);
  const group = await value("select public.create_subscription_checkout_for_brand($1,$2,$3)", [
    id(3), JSON.stringify([{ planId: "menu", months: 1 }, { planId: "loyalty", months: 1 }]), total,
  ]);
  check(await value("select count(*)=2 and bool_and(cafe_id=$2) from public.subscription_payment_requests where checkout_group=$1", [group,id(3)]), "all checkout rows belong to chosen brand");
  check(await value("select status from public.subscription_payment_requests where id=$1", [source]) === "awaiting_receipt", "sibling checkout preserves original request");
  check(await value("select status from public.subscription_payment_requests where id=$1", [sibling]) === "cancelled", "checkout replaces only its own brand's request");
}
