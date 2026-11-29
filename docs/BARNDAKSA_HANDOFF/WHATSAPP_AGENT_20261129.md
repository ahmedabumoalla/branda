# WhatsApp agent on the primary number (2026-11-29)

Written by Claude for Codex. The user asked for it, tested it from their own phone and approved it on 2026-11-29

## What it does
- Answers people who message Branda's primary number (0508333556) as «فريق برندة», never under a person's name
- Speaks the dialect of the caller's country code (`lib/whatsapp/agent/dialect.ts`). Non-Arab numbers get their own language
- Welcomes only in the first reply of a conversation, then talks naturally. Uses «كيف نقدر نساعدك» and never the word «وش»
- Reads voice notes and the sound of videos through OpenAI transcription (`OPENAI_API_KEY`), and images and PDFs directly
- Replies come from Claude Opus 5.5 (`ANTHROPIC_API_KEY`) with structured output: reply, action (none, escalate, lead), team note, brand name, location
- Main goal is the free month. It asks for brand name, logo and Google Maps location, then sends the team phone (`BRANDA_TEAM_CHAT_ID`, 0508424401) the logo image with brand name, number, country and location
- Escalates only complaints, problems with existing accounts, money for existing accounts, an explicit request for a person, or a feature it cannot confirm. The agent then stays silent in that chat for `pause_hours` (1 hour, user decision of 2026-11-29)
- The team answers by writing under the notice in the team chat (quote it when several are open) and the text goes to the customer from the primary number. A reply typed on the primary phone itself also pauses the agent in that chat

## User's fixed rules (do not change without the user)
- Prices in `lib/whatsapp/agent/knowledge.ts`: Saudi numbers 75 SAR a month for loyalty and 75 SAR for the menu, store or salon page; other countries 20 USD each. Every brand gets a free month from account creation and activation
- No price for activities outside the platform's list, no discounts, no currency conversions
- After activation the brand receives a premium printable loyalty barcode design in its identity, without naming the reward
- The agent works only on the primary number. It never sends from the first standby or the notifications number. `BRANDA_ACCESS_MESSAGES_ONLY` stays on; the agent has its own path

## Wiring
- Webhook `app/api/whatsapp/primary/webhook`: verifies Green API's `webhookUrlToken` (read from the instance's own settings), forwards `outgoingMessageStatus`, `outgoingAPIMessageReceived` and `stateInstanceChanged` unchanged to the address the instance used before (an outside system named radar-notifications, kept in `whatsapp_agent_settings.forward_url`), stores the message, answers after 5 seconds of quiet with `after()` (user limit: at most 10 seconds), reading the whole stored conversation (up to 300 messages)
- Backstop cron `app/api/whatsapp/agent/jobs` every minute for answers an interrupted webhook did not finish
- Tables (migration 20261129120000, applied and recorded): `whatsapp_agent_settings` (enabled, only_chats trial list, forward_url, forward_types, pause_hours), `whatsapp_agent_chats`, `whatsapp_agent_messages`. Service role only, RLS on
- Primary instance settings changed with the user's approval: webhookUrl to the agent, incomingWebhook yes, outgoingMessageWebhook yes. The webhook token is unchanged. The previous settings are in Claude's session files; restoring means setting webhookUrl back to `forward_url` and the two flags back to no

## Switches
- Turn the agent off: `update whatsapp_agent_settings set enabled = false` (forwarding to radar continues)
- Limit to test chats: put chat ids such as `9665xxxxxxxx@c.us` in `only_chats`; an empty list means everyone. Opened to everyone on 2026-11-29 by the user
- Owners who do not understand their account get step-by-step help from the agent (dashboard sections, cashier and customer steps, tutorial video links in `knowledge.ts`) instead of an escalation

## Second step, same day: account drafts, monitoring, follow-up
- Account drafts: a free month request (brand name, logo, map location) becomes a row in `whatsapp_agent_drafts` with the logo already cleaned by `prepareLoyaltyLogo`. Nothing is created before an administrator approves: by answering «موافق» to the draft on the team phone (edits in plain words, «رفض» to decline), or in the admin panel. Approval on WhatsApp is recorded under the platform admin whose profile phone is the team phone
- Creation (`lib/whatsapp/agent/drafts.ts`, run by the jobs cron): the same `admin_prepare_brand_account` and owner login handoff as the admin panel through `createBrandAccountAs` and `sendBrandOwnerWelcomeAs` in `lib/data/admin-brand-onboarding.ts`, the category default trial plan (30 days from the login message), logo saved with `agent_apply_brand_logo`, then a printable A5 loyalty QR sheet (PNG and PDF, `print-design.ts`) sent to the customer, without naming the reward. A draft cut off mid-creation is marked failed and never retried on its own
- A missing category is reported to the team in the draft. Adding a category still needs code and the two database allowlists
- User's rules: no accounts for Yemen, Israel or Iran (apology and «قريب إن شاء الله», enforced in code by `servable` in `dialect.ts`); showcase links in `knowledge.ts` for menus (DeliCake, Kath, Al Kawakib), salon pages (100 Degrees, Miqas 77) and flower shops (together plants, Meram)
- Monitoring page `/admin/brand-monitoring` (`admin_brand_monitor` RPC, health rules in `lib/admin/brand-health.ts`): active today, warm, new, idle over 72 hours with reasons from the brand's own records, login not delivered, awaiting activation, subscription ending within 7 days, expired or stopped, plus the agent's drafts and counters
- Follow-up of idle brands (`outreach.ts`), user's word of 2026-11-29: one gentle message written per brand, only owners whose login was delivered, Riyadh daytime 10 to 21, at most `outreach_hourly` (4) an hour and 10 minutes apart, one reminder a week later, then silence; an owner who asks not to be contacted is never followed up again; `hold_until` delays a brand the team already spoke to. Off until `outreach_enabled`, switched from the monitoring page
- Protecting the number: the agent marks the chat read before answering, stops a chat that reaches 15 automatic replies in an hour (likely another auto responder) and tells the team, and keeps the whole number under 200 automatic messages an hour
- Migration 20261129160000 holds the drafts and outreach tables, the two functions above and `agent_brand_monitor_rows` for the service role
- Brand country, user's word of 2026-11-29: it is confirmed from the customer's number and the shop's location together, never the number alone. Google Maps share links are resolved on Google's own hosts only (`lib/whatsapp/agent/maps.ts`) so the agent reads the place name and coordinates; the agent returns `location_country`, the location's country wins for prices and for the unserved countries (enforced in code in `run.ts` and `drafts.ts`), and the draft shows both countries with a warning when they differ
- Migration 20261129170000 adds `whatsapp_agent_drafts.location_country`. A draft is still saved without it if the code is released before the migration
