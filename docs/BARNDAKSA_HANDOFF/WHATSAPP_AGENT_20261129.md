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
- Protecting the number: the agent marks the chat read before answering, stops a chat that reaches 30 automatic replies in an hour (likely another auto responder) and tells the team, and keeps the whole number under 200 automatic messages an hour
- Migration 20261129160000 holds the drafts and outreach tables, the two functions above and `agent_brand_monitor_rows` for the service role
- Brand country, user's word of 2026-11-29: it is confirmed from the customer's number and the shop's location together, never the number alone. Google Maps share links are resolved on Google's own hosts only (`lib/whatsapp/agent/maps.ts`) so the agent reads the place name and coordinates; the agent returns `location_country`, the location's country wins for prices and for the unserved countries (enforced in code in `run.ts` and `drafts.ts`), and the draft shows both countries with a warning when they differ
- Migration 20261129170000 adds `whatsapp_agent_drafts.location_country`. A draft is still saved without it if the code is released before the migration

## Third step, same day: the agent sets up the owner's account
- User's decision: changes an owner asks for on their own account are applied directly, with few short questions. The proof of ownership is the phone the owner signs in with (`auth.users.phone`), never the editable contact phone. `agent_owned_brands(p_phone)` lists the brands; an owner whose account has no sign-in phone is sent to the team
- Every change runs the owner's own save function as that owner, through service-role wrappers in migration 20261129180000 (`agent_owner_set_loyalty`, `agent_owner_save_branch`, `agent_owner_save_nearby_schedule`, `agent_owner_save_front_offer`): `whatsapp_agent_private.act_as_owner` checks the phone against the brand's owner and sets the request claims for that transaction only, so the existing checks, locks and wallet updates are unchanged. Each change is written to `audit_logs` with `actorSource: whatsapp_agent`. Do not replace these wrappers with direct table writes
- What the agent sets (`lib/whatsapp/agent/owner-setup.ts`, schema `AgentSetup` in `brain.ts`): stamps for the reward, reward name, reward validity days, enabling the program, branches with map location and nearby message, the daily periods of the nearby message, the offer on the face of the card, and the wait between two stamps
- Menu: the agent reads photos or a typed list, stores a draft in `whatsapp_agent_menu_drafts`, shows the owner every item with its price, and adds them only after the owner confirms (`agent_owner_add_menu_items`: categories by name, duplicates skipped, never for finance brands, Aldeem or butcher shops). The owner then receives a printable QR sheet of the menu link
- Wait between stamps, migration 20261129190000: `cafe_loyalty_experience.stamp_interval_minutes` (NULL keeps the platform's 30 seconds). `loyalty_read_private.brand_stamp_allowed` is checked in `apply_rast_loyalty_stamp` and `brand_finance_private.stamp_sale_customer`, with a trigger on `loyalty_card_events` as the backstop, the same shape as Al Farouj's rule, which is untouched. It has no dashboard field yet: it is set through the agent (`agent_owner_set_stamp_interval`)
- After the agent creates an account it asks the owner three short questions (stamps, reward, branches) and continues from the answers
- A failure in one part never stops the others: the owner is told what was saved and what was not, and the team gets a notice

## Team members and Palestinian numbers (same day)
- User's word: a message from one of Branda's own people is not a brand owner's. `isTeamMemberChat` in `drafts.ts` recognises active platform administrators by the phone on their profile (no number is written in the repo). The agent asks a team member for the brand's mobile number and works on that number only: the account draft is opened on it (`createDraftFromLead(..., brandPhone)`), and after activation the member can have the agent set that brand up through the same owner functions. The team phone `BRANDA_TEAM_CHAT_ID` keeps its own approval flow
- Palestinian mobiles are often written with +972 (59 and 56 prefixes). `accountPhone` in `dialect.ts` stores them in their +970 form and `customerOrigin` treats them as Palestine, so they are served and the brand's customers never see Israel as the account country. Other +972 numbers stay unserved
- The first account created end to end by the agent on production was «مطعم الريان» (draft approved in the user's name, account, logo, owner login, print sheet and setup questions all sent)
- `prepareLoyaltyLogo` accepts up to 120 megapixels: design exports of 8192 px a side are common

## Fourth step, same day: proximity place, Palestinian WhatsApp form, employee edit, «الدخول باسمي»
- The agent now fills the brand’s own proximity place (`cafe_loyalty_experience.branch_latitude/longitude`, shown as «رابط قوقل ماب للفرع» on the rewards page). `ensureBrandNearbyLocation` in `owner-setup.ts` takes it from the first branch that has a place, else from the location on the account draft; it runs after account creation in `drafts.ts` and at the end of every owner setup. It never overwrites a place that is already set
- A Palestinian mobile holds its WhatsApp account under +970 or under +972. The provider accepts a message to the form without an account and it never arrives: a «مطعم الريان» employee’s code was lost this way on 2026-11-29. `whatsappChatPhone` in `lib/whatsapp/green-api.ts` asks WhatsApp (`checkWhatsapp`) and uses the +972 form only when the stored +970 form has no account. It covers verification codes and the administrator’s owner login. The stored number and what is sent do not change. Other messages to Palestinian numbers still go to the stored form
- Verified read-only the same day: the three numbers were connected, codes left from the notifications number (23 in 24 hours), 11 of 12 employees and 11 of 12 new owners entered their code. The notifications number has delivery receipts off (`outgoingWebhook` is `no`), so a restriction that leaves it connected and accepting messages is not detected. Turning receipts on is a settings change on that number and waits for the user’s word
- Owner edit of an employee (name, mobile, employee number): `public.update_cafe_staff_details` (migration 20261129200000), `updateOwnerCashierDetails` in `lib/data/loyalty-cards.ts`, the «تعديل البيانات» button in `operational-cashier-page.tsx`. A new mobile ends that employee’s open sessions
- «الدخول باسمي» from a maintenance workspace sent the administrator to the cashier login since the workspace binding of 2026-11-25 (f8bb3480): the proxy set the workspace header for `/dashboard` and `/finance` only, so `/cashier` saw no maintenance session. `isMaintenancePath` in `lib/platform/maintenance-workspace.ts` now includes `/cashier` and `/pager`. Ordinary cashiers and owners carry no workspace and are not affected

## Fifth step, same day: follow-up per brand
- User’s word: «في مراقبة العلامات اختار العلامة وافعل لها هي بالذات متابعة تلقائية او افعل للكل». Each brand row in `/admin/brand-monitoring` has a «متابعة تلقائية» switch, beside the switch for all brands
- `whatsapp_agent_outreach.follow` (migration 20261129210000): NULL follows the switch for all, true is on for this brand alone, false keeps it out while the switch for all is on. `setBrandOutreachAction` writes it and never repeats on the brand what the switch for all already gives
- `runOutreach` works when the switch for all is on or at least one brand is switched on. Who is messaged did not change: a brand idle for more than 72 hours, owner login delivered, Riyadh daytime, spaced and capped, two attempts at most, never after an opt-out or before `hold_until`. Switching a brand on that is not idle sends nothing until it goes idle
- Both switches are the user’s. Nobody else turns them on

## Sixth step, same day: exact requests, stamp shape, report, team follow-up
- User’s word after an owner asked for a paper cup stamp and kept the ceramic one: «علمه انه ينفذ طلبات العميل بالظبط». The agent had no way to set the stamp shape. `stamp_shape` in its setup now saves `card_design.stampStyle` through `agent_owner_set_loyalty` with the same choices per category as the rewards page; a shape that is not available is refused with the list of what is, never replaced. `knowledge.ts` says: carry out exactly what was asked, say plainly when something is not available, and say «تم» only for what the result shows
- Report tab, usage recording, the team’s follow-up page by secret link and appointment reminders: see the entry AGENT REPORT AND TEAM FOLLOW-UP in `docs/task-state.md`
- Follow-up hours stay 10:00 to 21:00 Riyadh time by the user’s decision; a brand switched on at night is messaged the next morning
