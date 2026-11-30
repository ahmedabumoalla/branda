# The team talks to the agent in its own chat (2026-11-30)

Claude, on the user's word of 2026-11-30: «الوكيل خله يتكلم معي عادي على رقمي ... احتاج يتجاوب معي».

## Why

The team chat (`BRANDA_TEAM_CHAT_ID`, the user's own number) was a channel of fixed commands. The user wrote «التصنيف : محلات بيع الجوالات واكسسواراتها» under an agent's note about a waiting account and got no answer: the note was not a registration notice, not an account request and not a customer notice, so nothing read it. An account request also asked «تبي نضيف تصنيف جديد؟» and had no way to do it.

## What reads a team message now, in this order

1. An answer that quotes a registration notice: `handleTeamSignupMessage`, unchanged
2. An account request, quoted or by an unmistakable command: `handleTeamDraftMessage`. A message that quotes anything else is no longer taken for a command about the only open request
3. An answer that quotes a customer notice: relayed to that customer, unchanged
4. Everything else, a voice note included: `teamTalk` in `run.ts` and `lib/whatsapp/agent/team-chat.ts`. It runs after the webhook has answered, so customers' messages are not held up

## The conversation

`handleTeamConversation` gives the model the manager's words, the text of the quoted message, the last lines of the team chat (`primaryChatHistory`, read from the provider, nothing is stored), the accounts that wait, the open account requests, the open customer notices and the account whose number is in the quote or in the words. It answers every message and takes one action at most:

- `set_category`: the activity of an account or of an open request. A listed category, or a new activity under its own name: `cafes.business_category = 'other'` with `business_category_custom_name`, exactly as an owner's «غير ذلك» is stored and as the administrator's brand form writes the listed ones. The name is the manager's own words, never replaced by the nearest listed category. Audited as `whatsapp_agent_team_category`
- `activate`, `hold`, `contact`, `note`: a waiting account, through `steerSignup` in `signups.ts`, the same function the quoted registration notice uses
- `approve_request`, `reject_request`: an open account request
- `lookup`: a brand named without its number is searched once and the message is read again
- `relay`: the words are for the one customer whose question is open. The manager's own text is sent, as before. Unsure, the agent asks instead of sending; under a quote that is not a customer notice nothing is relayed
- `none`: an answer from the data it was given

It does not change prices, subscriptions or plans, does not stop or delete accounts and sends nothing to customers beyond the actions above. Results are written by the code, not by the model.

## A new activity on an account request

A request may now carry the category `other` with the name in `category_hint` (`customCategoryOf`). The administrator's account preparation opens listed categories only, so `processApprovedDrafts` opens the account under `car_washes` and renames it at once; every category but cafes starts on the platform's default plan, so the plan is the same.

## Proof

Fifteen messages read by the real model with made-up accounts, nothing sent: the user's own case, a new category by «فعل له تصنيف جديد», a listed category, a question, activation, hold, an instruction, words for a waiting customer, an unclear «تمام» that is not relayed, a brand found by name, an approval, a request without a category, and three things it must refuse. The category writes were rehearsed on production under ROLLBACK as the service role: a named category and a listed one saved, the wrong shapes refused by the constraints, the audit row and a request's new category accepted. Not yet seen on a live message.
