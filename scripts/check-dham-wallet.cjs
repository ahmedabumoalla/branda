// Checks DHAM's own wallet card (2026-12-02): every cup stands inside the banner and apart from the others, earned
// and waiting cups are drawn for the right counts, and the design is wired for that brand alone. Nothing is rendered
// against a provider and no pass is issued.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const design = {};
new Function('exports', ts.transpileModule(fs.readFileSync('lib/wallet/dham-design.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(design);
let checks = 0;

assert.equal(design.isDhamWallet('brand-1d87fe69a6b2'), true);
assert.equal(design.isDhamWallet('brand-edbc2c01385b'), false, 'no other brand gets this card'); checks++;

for (let required = 1; required <= design.DHAM_MAX_STAMPS; required++) {
  const slots = design.dhamCupSlots(required);
  assert.equal(slots.length, required);
  for (const [index, slot] of slots.entries()) {
    const height = slot.width * 1.35;
    assert.ok(slot.x >= 4 && slot.x + slot.width <= 371, `${required} stamps: cup ${index + 1} stays inside the banner's width`);
    assert.ok(slot.y >= 4 && slot.y + height <= 140, `${required} stamps: cup ${index + 1} stays inside the banner's height`);
    for (const other of slots.slice(index + 1)) {
      const apart = slot.x + slot.width <= other.x || other.x + other.width <= slot.x || slot.y + height <= other.y || other.y + other.width * 1.35 <= slot.y;
      assert.ok(apart, `${required} stamps: cups do not overlap`);
    }
  }
  // Up to six stamps the cups stand on the open desert, to the right of the truck
  if (required <= 6) assert.ok(slots.every(slot => slot.x >= 228), `${required} stamps: the cups keep clear of the truck`);
  checks++;
}

for (const [required, earned] of [[4, 0], [4, 2], [4, 4], [8, 5], [4, 9]]) {
  const svg = design.dhamCupsSvg({ program: { purchasesRequired: required }, card: { stampsInCycle: earned } }, 'data:image/png;base64,AAAA', 2);
  assert.equal((svg.match(/data-earned="true"/g) || []).length, Math.min(required, earned));
  assert.equal((svg.match(/data-earned="false"/g) || []).length, required - Math.min(required, earned));
  assert.match(svg, /width="750" height="288" viewBox="0 0 375 144"/);
  assert.doesNotMatch(svg, /<rect width="375"/, 'the cups carry no background of their own: the scene shows through');
  checks++;
}

const art = fs.readFileSync('lib/wallet/art.ts', 'utf8');
assert.match(art, /if \(isDhamWallet\(member\.cafeSlug\) && member\.program\.purchasesRequired <= DHAM_MAX_STAMPS\)/);
assert.ok(art.indexOf('member.bannerUrl &&') < art.indexOf('isDhamWallet(member.cafeSlug) && member.program'), 'a banner the owner uploads and a points card keep their own artwork');
const assets = fs.readFileSync('lib/wallet/dham-assets.ts', 'utf8');
assert.doesNotMatch(assets, /readFile|public\//, 'no file under public is read: the pictures are data in the code');
assert.match(fs.readFileSync('lib/wallet/apple.ts', 'utf8'), /isDhamWallet\(member\.cafeSlug\) \? DHAM_WALLET_TAGLINE : member\.cafeName/); checks++;

// The card on the web is the wallet card: its colours, and its banner served for the stamps' counts alone
{
  const card = fs.readFileSync('components/rast-loyalty/rast-stamp-card.tsx', 'utf8');
  assert.match(card, /const dham = isDhamWallet\(identity\.slug\) && goal <= DHAM_MAX_STAMPS;/);
  assert.match(card, /\/banner\?required=\$\{goal\}&earned=\$\{collected\}&v=\$\{DHAM_WALLET_VERSION\}/);
  const route = fs.readFileSync('app/api/wallet/brand/[slug]/banner/route.ts', 'utf8');
  assert.match(route, /if \(!isDhamWallet\(slug\)\) return new Response\(null, \{ status: 404 \}\);/, 'no other brand has a banner here');
  assert.doesNotMatch(route, /createAdminClient|supabase|cardCode|phone/i, 'the banner reads no customer data');
  checks++;
}

// The card's body is the sky of its banner, set for this brand alone
assert.deepEqual(design.DHAM_WALLET_COLORS, { background: '#f7a368', foreground: '#4a2413', accent: '#8a3f1b' });
assert.match(fs.readFileSync('lib/wallet/payload.ts', 'utf8'), /if \(isDhamWallet\(member\.cafeSlug\)\) return DHAM_WALLET_COLORS;/); checks++;

console.log(`DHAM wallet card: ${checks} checks passed; nothing issued`);
