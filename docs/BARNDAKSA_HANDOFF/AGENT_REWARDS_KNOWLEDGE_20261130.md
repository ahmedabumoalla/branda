# The agent knows the rewards page, and asks after an activation (2026-11-30)

Claude, on the user's word of 2026-11-30.

## Why

On 2026-11-30 the agent told a customer who asked for a points system that Branda has stamps only, answered a question about points with stamps, did not know «خصم أثناء جمع الأختام», and could not save a reward given as a percentage. Its knowledge of the loyalty card was a few lines written by hand in `lib/whatsapp/agent/knowledge.ts`, while the «إدارة المكافآت» page had grown past them. The user: «خل الوكيل يتعرف على كل اعدادات ادارة المكافأت ... حتى اللي نظيفها جديد او نلغيها يكون عارف».

## One list, tied to the page

- `lib/loyalty/rewards-management-catalog.json` is the one list of what «إدارة المكافآت» (`/dashboard/loyalty`) and «إدارة رسائل الولاء» offer: 17 features on the first day, each with its title and where it sits on the page, what it does, its limits, who has it, and whether the agent sets it (`sets`), the owner sets it on the page (`owner`) or only the team does (`team`)
- `lib/whatsapp/agent/rewards-knowledge.ts` turns the list into the section «مزايا بطاقة الولاء» of the agent's instructions. Nothing about a loyalty feature is written anywhere else in the instructions
- `scripts/check-agent-rewards-knowledge.cjs` ties the list to the page. It needs no build and no packages, and fails when:
  - a feature's `proof` text (a label, a button or a limit as written in the page's source) is no longer in its file: the setting was renamed, re-limited or removed
  - the number of setting fields in a page file differs from `files.<file>.controls`: a setting was added or removed
  - a choice (`<option value>`) appeared or disappeared
  - the page shows a component the list does not know, or no longer shows one of its `blocks`
  - a feature marked `sets` names a field the agent's setup in `brain.ts` does not have, or the instructions no longer read the list
  - `--self-test` proves each of these on a changed copy of the page in memory
- `.github/workflows/agent-rewards-knowledge.yml` runs both on GitHub whenever the page, the list or the agent's knowledge changes; a failed run is emailed to the account that pushed

When you change the rewards page: change the matching feature in the list in the same commit, in plain Arabic without trailing periods, then run the check. The message of a failing check says what to change.

## What the agent reads about each account

`ownerSetupContext` in `lib/whatsapp/agent/owner-setup.ts` now gives the agent everything the page holds for the brand: the card system (stamps or points), the points rate and how points are redeemed, the reward's kind (the owner's own, a percentage discount, a product), the discount while collecting stamps, the reward's terms, which wallets are open, the usual nearby message and whether the logo is saved. Before this it read the stamp count, the reward's name and its validity, and always reported the default stamp shape because `card_design` was not in the query.

## What the agent sets, and what it does not

- New in its setup: `reward_discount_percent` (the reward becomes a percentage discount on the invoice, through the existing `agent_owner_set_loyalty`) and `reward_terms`. No database change. Rehearsed on production under ROLLBACK on a real account: the discount and the terms were saved, a wrong phone and 150 percent were refused, and a reward of the owner's own cleared the discount
- A card on points refuses stamp settings from the agent instead of changing them out of sight
- The points system, the discount while collecting stamps, a product reward and the wallet switches are the owner's on the page: the agent explains the steps with the page's own labels, and when the owner asks us to set them it tells the team with the full numbers (`escalate`). Setting them itself needs service-role wrappers around `save_loyalty_points_terms` and `set_stamp_milestone`, a database change the user has not asked for
- Sending a wallet announcement to customers is never done by the agent

## After an activation

User's word the same day: after the agent activates an account, whether it opened the account or the owner registered it, it asks the owner whether they need to set the account up together.

- `setupOffer` in `lib/whatsapp/agent/signups.ts` is the one question. `tellActivatedOwner` sends it with the activation and where to sign in
- An account activated without waiting (`activate_first`, or the team's «فعّله الحين»): the activation message now ends with the question instead of asking for the logo and the location
- An account the owner confirmed in the conversation: the agent's own reply ends with the question, and it no longer asks about stamps and the reward in that reply
- An account opened from a draft: the question replaces the three setup questions when the owner asked for the account. When a team member prepared it, they keep the three questions and the owner is told and asked in their own chat; the same when a team member has the agent activate a waiting account
- The agent starts the setup only on a yes; on a no it answers in one line and does not offer again. No reminder follows the question
- Accounts an administrator activates from the admin panel are not covered: the agent does not know of them

## Proof

Twelve conversations with the real model, nothing sent and nothing written: a prospect asking for points, «بس أختام؟», a discount at the fifth stamp, a reward at visit five as a 2 percent discount, a move to points, a points owner asking when a customer can redeem, how to send an offer, reward terms, yes and no to the question, an activation in the conversation, and the reset after absence. The account context was printed for real accounts of each kind. Not yet seen on a live conversation.
