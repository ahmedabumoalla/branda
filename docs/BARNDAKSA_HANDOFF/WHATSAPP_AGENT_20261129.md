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
