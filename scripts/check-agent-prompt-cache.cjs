// Cost work of 2026-12-05 (the user keeps Opus): the agent's instructions and the conversation so far are cached for
// an hour, and the chat context that changes on every call travels after them. No request is made.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const transpile = file => ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const brain = {};
new Function('require', 'exports', 'process', transpile('lib/whatsapp/agent/brain.ts'))(name => {
  if (name === 'server-only') return {};
  if (name === '@anthropic-ai/sdk') return { default: class {} };
  if (name.startsWith('@anthropic-ai/sdk/')) return { betaZodOutputFormat: () => ({}) };
  if (name === '@/lib/whatsapp/agent/knowledge') return { AGENT_INSTRUCTIONS: 'INSTRUCTIONS' };
  if (name === '@/lib/whatsapp/agent/usage') return { recordAgentUsage: () => {} };
  if (name === '@/lib/platform/business-categories') return { AVAILABLE_BUSINESS_CATEGORY_IDS: ['cafe'] };
  if (name.startsWith('zod')) return require('zod');
  return require(name);
}, brain, { env: {} });

let checks = 0;
const item = (role, body, fresh = false) => ({ role, kind: 'text', body, mediaUrl: null, mediaMime: null, fresh });
const history = [item('customer', 'السلام عليكم'), item('agent', 'وعليكم السلام'), item('customer', 'كم السعر'), item('agent', 'الباقة 99'), item('customer', 'تمام وكيف أسجل', true)];
const first = brain.replyRequest(history, 'الوقت الآن 10:00');
// The instructions are the only system block, cached for an hour
assert.deepEqual(first.system, [{ type: 'text', text: 'INSTRUCTIONS', cache_control: { type: 'ephemeral', ttl: '1h' } }]); checks++;
// The cache point closes the earlier turns; the newest customer turn starts with the context, then the customer's words
const earlier = first.messages[first.messages.length - 2], newest = first.messages[first.messages.length - 1];
assert.equal(earlier.role, 'assistant'); assert.deepEqual(earlier.content.at(-1).cache_control, { type: 'ephemeral', ttl: '1h' }); checks++;
assert.equal(newest.role, 'user'); assert.match(newest.content[0].text, /^\[سياق من نظام برندة للوكيل\]\nالوقت الآن 10:00\n\[نهاية السياق\]$/);
assert.equal(newest.content.at(-1).text, 'تمام وكيف أسجل'); assert.equal(newest.content.some(block => block.cache_control), false); checks++;
// The next reply in the same chat repeats the earlier turns byte for byte, whatever the context says now
const next = brain.replyRequest([...history.map(h => ({ ...h, fresh: false })), item('agent', 'من الرابط'), item('customer', 'وصلني', true)], 'الوقت الآن 10:20');
const strip = messages => JSON.stringify(messages.map(m => ({ role: m.role, content: m.content.map(({ cache_control, ...block }) => block) })));
assert.equal(strip(next.messages.slice(0, first.messages.length - 1)), strip(first.messages.slice(0, -1)), 'the cached prefix does not change'); checks++;
// A first message has nothing earlier to cache and still carries its context
const lone = brain.replyRequest([item('customer', 'مرحبا', true)], 'سياق');
assert.equal(lone.messages.length, 1); assert.equal(lone.messages[0].content.length, 2); checks++;
assert.equal(brain.replyRequest([item('agent', 'رد')], 'x'), null, 'nothing to answer'); checks++;
// The instructions tell the model the context is not the customer's words
assert.match(fs.readFileSync('lib/whatsapp/agent/knowledge.ts', 'utf8'), /«\[سياق من نظام برندة للوكيل\]» و«\[نهاية السياق\]»: فيه الوقت وبيانات حسابه وحالة المحادثة\. هذا لك أنت وليس من كلام العميل/); checks++;
// Usage prices one-hour writes at twice the input price
{
  const usage = {};
  new Function('require', 'exports', transpile('lib/whatsapp/agent/usage.ts'))(name => name === 'server-only' ? {} : name === 'next/server' ? { after: f => f() } : name === '@/lib/supabase/admin' ? { createAdminClient: () => ({}) } : require(name), usage);
  assert.equal(usage.agentCallCost('claude-opus-5-5', { cache_creation_input_tokens: 1_000_000, cache_creation: { ephemeral_1h_input_tokens: 1_000_000 } }), 8);
  assert.equal(usage.agentCallCost('claude-opus-5-5', { cache_creation_input_tokens: 1_000_000 }), 5); checks++;
}
console.log(`Agent prompt cache: ${checks} checks passed; no request made`);
