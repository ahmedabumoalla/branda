# The agent on the notifications number, and what it may start (2026-12-01)

Claude, on the user's words of 2026-12-01.

## What happened

On the evening of 2026-11-30 the primary number was restricted and its instance became `notAuthorized`. The agent was built on that number alone, so it stopped: no webhook arrives from an unlinked number and nothing can be sent from it. Counted from the database for that day (Riyadh), the primary number had started chats with people who had not written to it: 31 follow-ups of idle brands (the per-brand switch was on for 45 brands), 23 messages to owners who registered on the site, 28 loyalty card links to brands' customers, and 87 tutorial clips to 29 owners; most were never answered. That is the likely cause, not a proven one.

## The user's rules now

Asked whether the agent should only answer, the user wrote: «يرد ويبدا محادثات عادي بس الخاملة معه 10 براندات مسموحه له في اليوم لا يتجاوز العدد. تفعيل الحسابات اللي تنشأ تلقائيا لا يرسل لهم بس يفعل الحسابات اذا قلت له فعل. والرد يرد عادي. بس ابغى افعله الحين للرد على رقم الرسائل والاشعارات نفس الرقم الاساسي».

- Idle brands: at most ten a day (`DAILY` in `lib/whatsapp/agent/outreach.ts`), with the hours and the hourly pace as before. Do not raise it without the user's word
- Owners who registered on the site are not messaged by the agent: no first message, no reminder, no activation on its own (`runSignupContact` does nothing). This replaces the word of 2026-11-30
- A self-registered account is activated only when the team says so: by quoting its notice, in the team's conversation, or by a team member working on the brand's number. An owner who writes to us is helped as before; when the owner has confirmed, `activate_account` now sends the team a notice «حساب ينتظر التفعيل: … جاهز للتفعيل», once, and the owner is told the team activates shortly
- After the team's word the account is activated in silence, unless its owner is already talking to us: then the activation and the question about setting up reach that chat as an answer (`activateAndTell`)
- Answers are as before

## The second number

- `lib/whatsapp/agent/primary.ts` knows two numbers (`AgentLine`): `primary` from the deployment settings and `notifications`, the instance `selectNotificationSender` finds by its phone. The first standby is never used
- A chat is answered on the number its last message arrived on: `whatsapp_agent_chats.line` (migration 20261201010000), set when a message is recorded. The team is answered where it wrote; a notice the agent sends the team on its own goes from the primary number, or from the notifications number while the primary is not linked
- A message the agent starts on its own (a follow-up, a message the team ordered for a waiting owner, the word to an owner whose account a team member prepared) leaves from the primary number only, and not at all while it is not linked: `canStartChats`, and nothing is counted as tried. The notifications number carries verification codes and starts no chat for the agent
- The webhook route serves both numbers. The primary number is proven by its instance's own webhook token, read from the instance. The notifications number is proven by `whatsapp_agent_settings.notifications_instance` and `notifications_webhook_token`, written when its webhook was set, so nothing is asked from the provider for a request that is not proven. Only the primary number's events are passed on to the earlier webhook
- On the notifications number at most 60 replies leave in an hour (`NOTIFICATIONS_HOURLY`), and a chat on a number that is not linked is not answered at all, so no model call is spent on an answer that could not leave
- That number also sends verification codes, reward notices and card links with a rating question to brands' customers. The agent is told which number the person wrote to and what that number sent them last (read from the provider, codes hidden); the section «رقم برندة للإشعارات» of its instructions keeps it silent for a rating digit or a thank-you, points a shop's customer to the shop in one line, and treats an owner or a prospect as on the primary number
- The instance's settings: webhook to the same route with its token, incoming messages and messages typed on the phone on, API message and state webhooks off

## When the primary number is linked again

Nothing has to be changed: its webhook and settings are intact, chats that write to it are answered on it, and follow-ups resume within the limit of ten a day. Both numbers then answer side by side.

## Proof

Nine conversations with the real model, nothing sent: a rating digit and a thank-you (no reply), a shop's customer asking about a reward, a stranger asking about a code, a prospect and an owner on the notifications number, an unclear greeting, and a waiting owner who confirms (the account is passed to the team, not activated) and asks again (no second notice). The migration was rehearsed under ROLLBACK, applied and recorded. Not yet seen on a live message on the notifications number.

## Tutorials as one link

Shown that 87 tutorial clips had left the primary number that day, the user chose one link: «خلها رابط واحد». An owner now gets one text message with a link to the public page `/guides`, which plays the three tutorials, in place of three video messages. It leaves with the first of the owner’s three queued jobs and the other two send nothing (`sendGreenApiOwnerCompanionGuide`). The queue in the database is unchanged.

## The team’s notices and «موافق»

Later the same day the user wrote: «رقم الاشعارات ابغاه يرسل لي على رقمي اذا فيه براند حاب يتفعل جديد نفس الرقم الاساسي اقول له موافق ويفعل الحساب … ولو هذا الرقم ارسل له تفاصيل براند يفعله نفس الاساسي … نفس اللي يسويه الرقم الاساسي بالظبط بس ما يبدا محادثات جديدة مع ارقام ملاك براندات او عملاء».

- The registration notice «تسجيل ذاتي جديد ينتظر تفعيل الحساب» and the WhatsApp link notice were sent by the primary number alone and waited as `pending` while it was down. `sendTeamNoticeFromPrimary` now falls back to the notifications number, to the team phone only. `pending` still means no number took the message, so the retry of `/api/owner-signup/notices` cannot repeat one that left
- «موافق» activates. Quoting the notice, any short agreement activates that account. Without a quote, a word of approval or activation (`APPROVAL_WORD`) activates only when a registration notice is the last thing our number sent in the team chat; after an account request the same word still approves that request, and after an answer of the agent it goes to the conversation. «تمام» without a quote is not taken as approval: the conversation asks. Two notices in a row whose accounts both wait: the team is asked to quote one
- Activation stays silent toward the owner unless the owner is already talking to us. Contacting an owner needs the explicit word («تواصل معه») and leaves from the primary number only; while it is down the team is told so and nothing is sent
- A team member’s own chat (an active platform administrator, by the phone on the profile) is served on the number it writes to, so brand details sent to the notifications number become an account request for the team’s approval as on the primary number. The owner’s sign-in message after approval is the administrator’s handoff and keeps its own senders: the primary number three times, then the first standby
- `scripts/check-agent-team-approval.cjs` runs the real handler on a made-up team chat: 33 cases, nothing sent

## No activation message from the notifications number

The same evening the user wrote: «رقم الاشعارات لا يرسل رسائل التفعيل للعملاء يعني البراند اللي ينشئ حسابه بنفسه لا يرسل له رسائل تفعيل».

- An owner who registered on the site gets no «تم تفعيل حسابك» from the notifications number, also when they are already writing to it. `activateAndTell` returns silent for a chat on that number and `tellActivatedOwner` refuses the message there
- The team’s line after «موافق» says the account was activated without a message to its owner
- The owner is answered as usual when they write again. The primary number keeps its earlier behaviour: an owner already writing to it is told in that chat
