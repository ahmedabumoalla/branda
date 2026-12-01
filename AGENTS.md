<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Continuity and execution

- Every custom menu must open from «فتح المنيو المستقل» in the brand dashboard's Menu & Products page. Register the design at the public tenant menu route and preserve the selected branch in this link.

- USER RELEASE AUTHORIZATION 2026-11-19 (Claude): Before a client meeting the user explicitly asked to publish the Aldeem account with its browser-only presentation data to GitHub and Vercel. This supersedes the same-day Aldeem local-only note for this release. Presentation mode is on by default with a sidebar switch, reads nothing from the database and writes nothing; see components/aldeem/demo and docs/task-state.md

- ALDEEM LOCAL ONLY2026-11-19: User explicitly clarified all Aldeem changes are local only. Do not publish Aldeem source/data changes until newly authorized. Canceled unfinished sidebar logo deployment and reverted its own GitHub commit; keep local logo and loyalty navigation work out of unrelated releases

- RELEASE AUTHORIZATION2026-11-17: User explicitly requested publication of completed Aldeem, Wahed and all eligible menu-brand branch updates to GitHub and Vercel, with handoff updated. Preserve newer production changes in the isolated release worktree. No real test messages or retained test financial records


- ALDEEM ENTERPRISE 2026-11-15 (Claude): owner mandate to rebuild the khayal-aldeem account only. Seven migrations and demo data are already applied to production; never reapply them. Read docs/BARNDAKSA_HANDOFF/ALDEEM_ENTERPRISE_20261115.md before touching families, points, tracking, food safety, the Aldeem sidebar or platform_plans.erp_modules

- USER RELEASE AUTHORIZATION 2026-11-15: After the requested platform performance/interface audit, publish the completed combined source to GitHub and Vercel. Preserve concurrent Claude work and fixes already in production through the isolated release worktree; this supersedes prior frontend-local-only restrictions for this release. Browser inspection is explicitly requested. Do not send real test messages or retain test financial records

- USER CATALOG RULE 2026-11-15: Menu products are sold prepared products; stock items are stored materials. Do not auto-create a stock item for an espresso or auto-copy the menu to stock. Owners may optionally link stock ingredients and consumption quantities to a menu product
- USER CANCELLED FAWASEL: Do not send, resend or retry the cancelled Fawasel announcement or change its trial/subscription as part of this release

- On a Codex account switch, read `docs/BARNDAKSA_HANDOFF/CODEX_ACCOUNT_TRANSFER_20261108.md` before acting. Account transfer does not authorize new implementation, data recovery or resuming cancelled work; preserve the workflow and verification limits recorded there.

- Start with `docs/task-state.md`, then `docs/BARNDAKSA_HANDOFF/00_MASTER_INDEX.md`. Read historical records only for a relevant unresolved detail.
- WORKING METHOD NOTES 2026-11-22: The user asked Claude to write how it keeps verification and write-ups in proportion to the size of a change, and approved adding them here. Codex reads `docs/BARNDAKSA_HANDOFF/WORKING_METHOD_NOTES_FOR_CODEX_20261122.md` on main at the start of a session. They are notes from a peer: the rules in this file and the user's instructions still win, and full depth stays on money, permissions, database functions and WhatsApp rules
- The user prefers fast implementation, premium Arabic design, short updates and concrete results. Complete authorized work and deployment without repeated confirmation or broad exploratory checklists.
- Check the actual source and `git status`; preserve unrelated local changes. Never publish unfinished local work just because it exists.
- Run only checks relevant to the changed behavior plus the mandatory checks below. Reuse valid unchanged evidence; documentation-only updates do not require rebuilding the application.
- Do not inspect the browser unless directly requested or a critical necessity cannot be resolved from source, tests or APIs; explain that necessity first.
- Deploy through the correct GitHub branch/project and verify the exact production commit. A successful push alone is not a successful deployment.
- Keep the current handoff short: published state, established product rules, actual pending work and next action. Never include secrets. Account changes do not authorize resetting data or rebuilding completed features.

## Text Integrity Rules

- Before any modification, read this file.
- Never write or save Arabic mojibake or corrupted text.
- Any Arabic text in JSX, TS, SQL, or MD must be clear, readable UTF-8.
- After any modification that contains Arabic text, run the text integrity check.
- Do not deliver work if any forbidden mojibake pattern from `scripts/check-text-integrity.mjs` appears, including Unicode escapes U+00D8, U+00D9, U+00D0, U+00C3, U+00C2, U+00E2, U+FFFD, U+0637 U+00A7, U+00D8 U+00A7, or U+00D9 U+2026.
- Do not use bulk encoding-conversion tools without reviewing the resulting diff.
- Do not consider the task complete until the text integrity check and TypeScript pass.

## Platform interface copy

- Write headings, descriptions, hints, buttons, validation messages and notifications without trailing periods or commas
- Remove decorative dots and unnecessary commas from short interface phrases across the platform
- Keep punctuation only when it carries meaning, such as list separators, questions, decimal values, currency abbreviations, email addresses and URLs
- Apply this rule to new and edited Arabic interface copy and shared system messages without rewriting customer-authored content

## WhatsApp numbers

- Fawasel WhatsApp 2026-11-29: automatic loyalty messages are reward-only, for a newly earned available reward on a card the customer has not downloaded or saved. No automatic card links, including receipt links. No historical reward backfill.
- Verified brand WhatsApp senders 2026-11-29: all brands with a linked number use their own verified connection for automatic loyalty cards, including after temporary outages. No Branda sender fallback. Unlinked brands retain the existing sender schedule.
- LOCO exception 2026-11-29: send customer loyalty card links exclusively from LOCO’s verified linked sender at all hours. If unavailable, defer within the existing job lifetime. The global interval still applies.
- Daily limit for each brand, user’s word of 2026-12-01 («حط لي لمت لارسال بطاقات الولاء للبراند الواحد يعني كل براند له لمت يوميا عشان ما يتقيد الرقم», and for the number: «7 بطاقات عشان ما يتقيد الرقم»): Branda’s two numbers send at most seven loyalty card messages a day for one brand, by the Riyadh day, card links and reward notices alike. The permit `reserve_scheduled_card_link` counts and decides under its own lock (migration 20261201020000): past the limit the job closes as `limited`, the shared five-minute slot is not spent, the stamp itself is unaffected and the brand’s operations page says «اكتمل حد اليوم لرسائل البطاقة». A brand that sends from its own linked number is not counted and not limited. The number lives in `loyalty_read_private.card_link_schedule.brand_daily_limit`, one value for all brands. The same evening both of Branda’s numbers were logged out by WhatsApp within minutes of card messages to new customers, and a limit for each brand does not bound a number’s total (nine brands sent 29 that day). So each number also has a total of 12 for its half of the day and 2 for any one hour (`number_daily_limit`, `number_hourly_limit`, migration 20261201030000, on the user’s «عدل القاعدة لو محتاج»; the two values are Claude’s, under what the notifications number carried without trouble). Past any of the three the job closes as `limited` and the page says «اكتمل حد رسائل البطاقة». Do not raise any of them, exempt a brand or remove a limit without the user’s word. `scripts/check-scheduled-card-links.cjs` holds this
- 2026-11-29: Automated customer loyalty card links for every brand use one database-backed five-minute minimum interval. Use Branda primary from midnight to noon in Asia/Riyadh and Branda notifications from noon to midnight. Ask for a 1–5 service rating by WhatsApp reply. This supersedes the older card-link restrictions below. Keep unrelated WhatsApp flows independent.


These are the names the user uses. Use the same names with the user and in the handoff

- Primary number (الرقم الأساسي): settings `GREEN_API_*`. The login message an administrator sends to a brand owner when an account is created. Since 2026-11-22 it carries a verification code only when the notifications number is not connected or refuses
- First standby (الرقم الاحتياطي), ending in 24401: user decision 2026-12-01. This number sends only cashier sign-in codes after server-side admission. A cashier with a required private sender keeps that sender.
- Notifications number, also called the second standby (رقم رسائل الإشعارات أو الرقم الاحتياطي الثاني): 0558891694. Named by the user on 2026-11-22. It carries verification codes. On 2026-11-22 the user retired the loyalty card link after a stamp for every Branda number (`BRANDA_PLATFORM_CARD_LINKS` is `"off"` in `next.config.ts`); brands with their own sender still send it. Do not turn it back on without the user's word. Later on 2026-11-22 the user turned it back on for Bolingo alone: `PLATFORM_CARD_LINK_CAFE_IDS` in `lib/loyalty/read-card-links.ts` names the brands whose card link jobs still leave, from the notifications number only, with a closing rating. Add a brand to that list only on the user's word. Bolingo is on points, so its job comes from the database trigger `named_brand_points_card_link` (migration 20261122130000), which serves that brand alone. For every other brand its only loyalty message is the reward notice when a stamp completes the card (`BRANDA_REWARD_NOTICES`). The user's rules for what Branda's numbers send are in `docs/BARNDAKSA_HANDOFF/WHATSAPP_MINIMAL_MESSAGES_20261122.md`: no welcome message when a cashier is added, no welcome or clips on self-registration, tutorials inside the dashboard, a closing line that invites a reply, and nothing changed for brands that send from their own number. It is found by its phone on the partner account at run time in `lib/whatsapp/notification-sender.ts`, so it has no deployment setting
- Keep `BRANDA_ACCESS_MESSAGES_ONLY` enabled. The primary can send the administrator-initiated owner handoff. The first standby is reserved exclusively for cashier sign-in. New brand registration is manual: /register directs the owner to send their logo, brand name and location to the primary Branda WhatsApp number 0508333556. The team creates and activates the account.
- WhatsApp agent, user's word of 2026-11-29: an AI agent answers people who message the primary number, as «فريق برندة» and never under a person's name, in the dialect of the caller's country code. It replies only inside chats a person opened. Since the user's word of 2026-12-01 it answers on the primary number and on the notifications number, each chat on the number it wrote to; a message the agent starts itself leaves from the primary number only, and the first standby is never used. It does not go through `BRANDA_ACCESS_MESSAGES_ONLY`, which stays on. Code in `lib/whatsapp/agent/`, webhook `app/api/whatsapp/primary/webhook`, backstop job `app/api/whatsapp/agent/jobs`. Prices and promises in `lib/whatsapp/agent/knowledge.ts` are the user's own words: change them only on the user's instruction. Questions it cannot answer go to the team phone `BRANDA_TEAM_CHAT_ID`, and the agent steps back in that chat for `pause_hours`. The switch, a trial list of chats and the forward address of the webhook that existed before it live in `public.whatsapp_agent_settings`; the forward keeps the earlier webhook receiving the same event types it had. Voice notes and the sound of videos are transcribed with `OPENAI_API_KEY`, replies use `ANTHROPIC_API_KEY`
- WhatsApp agent accounts and follow-up, user's word of 2026-11-29: the agent prepares account drafts from free month requests and creates nothing before an administrator approves, by «موافق» on the team phone or in `/admin/brand-monitoring`; creation reuses the admin panel's own account preparation and owner login handoff. It gently follows up brands idle for 72 hours from the primary number only when the user switched it on in `/admin/brand-monitoring`, for all brands (`outreach_enabled`) or for one brand (`whatsapp_agent_outreach.follow`), at the pace in `lib/whatsapp/agent/outreach.ts`: never switch either on yourself, do not raise that pace, add a follow-up message type or widen who receives it without the user's word. No accounts for Yemen, Israel or Iran for now, and since 2026-11-30 none for Sudan by the user’s word (`NOT_SERVED` in `lib/whatsapp/agent/dialect.ts`); an account that already works in one of these countries stays served. Details in `docs/BARNDAKSA_HANDOFF/WHATSAPP_AGENT_20261129.md`
- WhatsApp agent owner setup, user's word of 2026-11-29: an owner writing from the phone they sign in with can have the agent set up their own account directly (stamps, reward, reward validity, wait between stamps, branches, nearby message periods, card-face offer, menu items after the owner confirms them, and since 2026-11-30 the card system, the points settings and the discount while collecting stamps through `agent_owner_save_points_program` and `agent_owner_set_stamp_milestone`: a move between stamps and points happens only after the agent restates the numbers and the owner gives a clear yes). The changes run the owner's own save functions through the `agent_owner_*` service-role wrappers: keep that path, and never let the agent change an account for a number that is not its owner's sign-in phone. A brand may now set `cafe_loyalty_experience.stamp_interval_minutes`; Al Farouj's own rule is unchanged
- WhatsApp agent and the rewards page, user's word of 2026-11-30: the agent knows the loyalty card's features only from `lib/loyalty/rewards-management-catalog.json`, which `scripts/check-agent-rewards-knowledge.cjs` ties to the «إدارة المكافآت» page (`components/rast-loyalty/rast-dashboard.tsx` and the editors it shows) and to «إدارة رسائل الولاء». When you add, remove, rename or re-limit a setting on those pages, change the matching feature in that file in the same commit and run the check; `.github/workflows/agent-rewards-knowledge.yml` runs it on GitHub. Do not describe a loyalty feature to the agent anywhere else. After an account is activated the agent asks its owner one question, whether to set the account up together (`setupOffer` in `lib/whatsapp/agent/signups.ts`), and starts the setup only on a yes. `docs/BARNDAKSA_HANDOFF/AGENT_REWARDS_KNOWLEDGE_20261130.md`
- WhatsApp agent in the team chat, user’s word of 2026-11-30: the team talks to the agent in its own chat and the agent always answers (`lib/whatsapp/agent/team-chat.ts`). An answer that quotes a customer notice still goes to that customer, a quoted registration notice and an account request keep their own handlers, and everything else is read as words for the agent: an account’s activity (a listed category or a new one under its own name), a waiting account, an account request. It does not change prices, subscriptions or plans and does not stop or delete accounts: do not widen what it may do without the user’s word. `docs/BARNDAKSA_HANDOFF/AGENT_TEAM_CONVERSATION_20261130.md`
- WhatsApp agent limits, user’s word of 2026-12-01 after the primary number was restricted: at most ten idle brands are followed up a day (`DAILY` in `lib/whatsapp/agent/outreach.ts`); owners who registered on the site are not messaged by the agent at all, and a self-registered account is activated only when the team says so; the agent answers on the notifications number as on the primary one and starts no chat from it. Do not raise the limit, bring back messages to registered owners or let the agent start chats from the notifications number without the user’s word. `docs/BARNDAKSA_HANDOFF/AGENT_SECOND_NUMBER_20261201.md`
- Team notices and «موافق», user’s word of 2026-12-01 («رقم الاشعارات ابغاه يرسل لي على رقمي اذا فيه براند حاب يتفعل جديد نفس الرقم الاساسي اقول له موافق ويفعل الحساب»): the registration notice and the WhatsApp link notice for the team leave from the primary number, and from the notifications number while the primary is not linked or refuses, to the team phone only (`sendTeamNoticeFromPrimary` in `lib/whatsapp/green-api.ts`); the first standby never carries them. A yes from the team activates the waiting account without a message to its owner: «موافق» that quotes the notice, or a bare «موافق» when the notice is the last thing our number sent in the team chat (`handleTeamSignupMessage` in `lib/whatsapp/agent/signups.ts`). Contacting the owner needs the team’s explicit word and still leaves from the primary number only. `scripts/check-agent-team-approval.cjs` holds this: keep it passing, and do not let a word that only acknowledges («تمام» without a quote) activate an account. Later the same day («رقم الاشعارات لا يرسل رسائل التفعيل للعملاء يعني البراند اللي ينشئ حسابه بنفسه لا يرسل له رسائل تفعيل»): the notifications number sends no activation message to an owner who registered on the site, also when that owner is writing to it. The account is activated, only the team is told, and the owner is answered when they write again (`activateAndTell` and `tellActivatedOwner`). Do not bring that message back on the notifications number without the user’s word

Owner tutorial update, 2026-11-26. The owner who completes verified self-registration receives the setup, cashier and customer card videos from Branda's primary number only. This supersedes the earlier self-registration and admin video rules above. The administrator's handoff sends login details as text and retains its existing retry and standby settings. The notifications number and first standby do not send these videos.

Owner tutorials as one link, user’s word of 2026-12-01 («خلها رابط واحد») after the primary number was restricted: the three tutorials no longer leave as three video messages. One text message with one link to the public page `/guides` leaves from the primary number with the first of an owner’s three queued jobs, and the cashier and customer jobs send nothing (`sendGreenApiOwnerCompanionGuide`, `ownerGuidesMessage` in `lib/whatsapp/owner-guide.ts`). Do not bring the video messages back without the user’s word.

## Deployment size

- Permanent user instruction 2026-11-22: Preserve Claude's deployment guard, both build hooks, its GitHub workflow and its enforced limits in all future changes. Never remove, disable or bypass the guard.

- `public` is served by the CDN and stays out of server functions. `next.config.ts` excludes it from file tracing, and `scripts/verify-deployment-size.mjs` stops the production build when a function carries public files it never reads or passes its size limit
- Do not add videos or other large media to `public`. Host them in storage and link them
- Server code reads a public file only through a fixed path that is listed in `FIXED_PUBLIC_FILES` and in the `"/*"` includes of `next.config.ts`. The only variable path under `public` is the wallet logo reader in `lib/wallet/logo.ts`, served by the `/api/wallet/**` includes
- Do not add `turbopackIgnore` to that reader. Measured on 2026-11-21 it packed the whole project into every function
- The guard is wired twice on purpose: at the end of the `build` script in `package.json` and in `buildCommand` in `vercel.json`. Keep both. `.github/workflows/deployment-guard.yml` checks this on GitHub whenever one of these files changes, and a failed run is emailed to the account that pushed
- Before every push to main run `node scripts/check-deployment-size.mjs`, and end every deployment report with two facts: the guard check passed, and the measured build time
- Local development trees can hold older copies of `next.config.ts`, `package.json` and `vercel.json`. Never copy them over the versions on main. Merge only the lines you need
- After every deployment measure the build time with `gh api repos/{owner}/{repo}/commits/<sha>/statuses` (last pending to success) and write it in the deployment report. Measured on 2026-11-21: under one minute for a docs change and about two minutes for a code change. Over five minutes, stop releasing and find the cause first
- Do not raise a limit or remove the guard to get a release out. Read `docs/BARNDAKSA_HANDOFF/DEPLOYMENT_SIZE_GUARD_20261121.md` first

## Page speed

The user's names: «حارس الرفع» is the deployment size guard above, «حارس السرعة» is this one. Read `docs/BARNDAKSA_HANDOFF/SPEED_GUARD_20261124.md` before changing it

- Never remove, disable or bypass it. Keep the `postbuild` script, `scripts/speed-guard/`, `speed-guard.config.json` and the three `speed-guard*.yml` workflows
- Layer 1 stops the production build when a page's compressed first load JavaScript passes its measured limit. Fix the page (lazy load the library or keep the code on the server). Run `node scripts/speed-guard/verify-page-weight.mjs --update` only when the user accepts the measured growth, and write the reason in the commit
- Before every push to main run `node scripts/speed-guard/check.mjs` next to `node scripts/check-deployment-size.mjs`
- Its browser visits never count in brand statistics through `lib/analytics/speed-guard-visit.ts`. Keep that check in every new client tracker
- Its alerts go by WhatsApp through the notifications number to the user only, one per incident and one on recovery. Do not add recipients or move them to another number without the user's word

## Communication Rules

All assistant responses to the user must be in Arabic and rendered right-to-left using this wrapper:

```html
<div dir="rtl" align="right">
...
</div>
```

Code, file paths, terminal commands, function names, and other code-like text must be placed in separate fenced code blocks. Do not mix them inline with Arabic text.
