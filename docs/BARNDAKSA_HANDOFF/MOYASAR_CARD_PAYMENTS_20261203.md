# Card payment for Branda subscriptions through Moyasar

Written 2026-12-03 by Claude, on the user's word. Published switched off. Read this before touching anything under `lib/payments/`, `app/api/payments/moyasar/` or the `subscription_card_private` schema.

## State

- Code is on main and the database migration `20261203010000_subscription_card_payments` is applied and recorded
- The feature is **off**: no deployment setting is declared, so no account sees a card button and the renewal worker does nothing
- Proven so far: the gateway's sandbox by script (a test card with 3D Secure, the saved card, a charge on the saved card with nobody present, the repeat of a charge under one id, a refund), the database change by a rehearsal that rolls itself back, and 78 mocked checks in `scripts/check-moyasar-card-payments.cjs`
- Not proven yet: the form in a real browser on the owner's page, and anything with live keys. The user tests on a test account first; it opens for customers only on his word «شغله»
- Moyasar is still reviewing the account (applied 2026-12-02). Live keys are the user's to set; only sandbox keys came through the chat and they live in a local `.env.local`

## How a payment becomes a subscription

A card payment rides on the subscription request the owner already creates for a bank transfer, so the quote, coupon, upgrade credit, commission and platform finance entry are the bank transfer's own. Only the approver differs.

1. The owner creates a request as before. Beside the receipt upload the page shows «ادفع بالبطاقة» (`components/dashboard/payments/moyasar-card-payment.tsx`)
2. On «ادفع» the server creates a Moyasar payment intent for the request's own amount (`app/api/payments/moyasar/intent`). The form (Moyasar's library, pinned to a version and a fingerprint) can only complete that payment. The card goes from the browser to Moyasar and never reaches Branda
3. The bank's page sends the payer back to `app/api/payments/moyasar/return`. Only the payment id in the address is used
4. `settleCardPayment` (`lib/payments/card-settlement.ts`) reads the payment from Moyasar with the secret key and calls `approve_card_paid_subscription_request`, which compares the amount and currency again and approves once
5. If the database refuses (request closed, amount differs, plan gone, price snapshot stale) the payment is refunded at once and recorded. A refund Moyasar refuses is recorded as `refund_needed` for a person to finish
6. The same door serves the gateway's webhook (`app/api/payments/moyasar/webhook`, for a payer who closed the window) and the owner's «تحديث حالة الدفع»

## Automatic renewal

- The payer leaves «جدّد اشتراكي تلقائيًا من هذه البطاقة» ticked (the default, as the published terms say) and the card's token is saved, one card per brand, in `subscription_card_private.cards`. The token is useless without Branda's secret key and never leaves the private schema
- What renews: for each plan, the newest standing subscription, when it was paid by card. The amount is the plan's price for the period as the customer saw it (base minus the period discount), without a one-time coupon or upgrade credit, and the page says that amount beside the tick
- When: from two hours before the end date. Three tries at most, twenty hours apart. A declined try frees the brand's request slot and shows on the owner's page
- The owner stops renewal or removes the card from the subscription page at any time; a stop drops tries that have not reached the gateway
- The worker is `app/api/payments/moyasar/renewals`, every five minutes from `vercel.json`. A try's id is the payment's id at Moyasar (`given_id`), so a try that was cut off is read back and never charged twice
- A brand's standing subscriptions share one end date (`subscription_terms_private.synchronize`). When two plans renew together each is charged for the same period: the approval starts a renewal at the end date it renews, not at the date the first renewal moved to

## Deployment settings

| Name | Meaning |
| --- | --- |
| `MOYASAR_PAYMENTS` | `on` switches the feature on. Anything else is off |
| `NEXT_PUBLIC_MOYASAR_PUBLISHABLE_KEY`, `MOYASAR_SECRET_KEY` | Both of the same kind (test or live), or the feature is off |
| `MOYASAR_PAYMENTS_CAFE_IDS` | Account ids. With test keys **only** these accounts are offered card payment, because a test card would otherwise buy a real subscription for nothing. With live keys an optional short list to open it to a few accounts first |
| `MOYASAR_WEBHOOK_SECRET` | 24 characters or more, the same text typed into Moyasar when the webhook is registered (event `payment_paid`, address `/api/payments/moyasar/webhook`) |

## Rules

- Do not set `ONLINE_PAYMENTS_ENABLED`. It opens the older Paymob and PayPal routes, and the Paymob webhook activates a subscription without checking the amount and without requiring its signature. Moyasar has its own switch and does not use that one
- Never believe a browser, a return address or a webhook body about a payment. The payment is read from Moyasar with the secret key, every time
- The card functions are for the service role only. Do not grant them to `authenticated` and do not read the private tables from a page
- `approve_card_paid_subscription_request` repeats the bank approval's rules. Its migration refuses to install when `admin_approve_subscription_request` has changed. Whoever changes the bank approval changes the card approval with it
- Before going live: delete the test cards and test subscriptions made with sandbox keys (a sandbox token is unknown to the live account and every renewal of it would fail), register the webhook, and the user sets the live keys himself
- Apple Pay is not connected. It needs the domain registered in Moyasar's dashboard with a verification file under `/.well-known/`, after the account is active
- Refunds asked for by a customer are the user's decision and are made in Moyasar's dashboard. The code refunds only a payment it could not turn into a subscription

## Open observations for the user

- The shared end date means paying for one plan extends every standing plan of the brand, by bank transfer as well. Automatic renewal charges each card-paid plan, but a plan paid another way rides along. This is how the platform behaved before this work
- Subscription renewal reminders on WhatsApp still go to a brand whose card renews by itself
- The request's `tax_amount_sar` still takes 15 percent out of the commission base, though the provider is not registered for VAT
