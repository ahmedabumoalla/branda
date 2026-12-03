-- Khayal Aldeem POS manual messages (written 2026-11-26 as 20261126200200, never applied): the attempts journal the owner's
-- manual SMS/WhatsApp send records. No message is sent by this migration
BEGIN;
-- Older local snapshots still use the original two-brand guard. Current
-- all-brand installations already support owner opt-in and need no guard edit.
DO $legacy$
DECLARE
  old_guard text;
  guard_definition text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO old_guard FROM pg_constraint
    WHERE conrelid = 'public.brand_marketing_connections'::regclass
      AND conname = 'brand_marketing_transactional_supported_brand';
  IF old_guard IS NOT NULL THEN
    guard_definition := pg_get_functiondef('public.loco_whatsapp_actor_allowed(uuid,uuid)'::regprocedure);
    IF strpos(guard_definition, $needle$AND c.id IN ('321fd305-1883-48df-ab69-829cf7d1bc48'::uuid,'8dbf85ba-df8f-4218-bc6f-9d2b39e937ef'::uuid)$needle$) = 0 THEN
      RAISE EXCEPTION 'Unrecognized legacy WhatsApp actor guard';
    END IF;
    ALTER TABLE public.brand_marketing_connections DROP CONSTRAINT brand_marketing_transactional_supported_brand;
    EXECUTE format('ALTER TABLE public.brand_marketing_connections ADD CONSTRAINT brand_marketing_transactional_supported_brand CHECK ((%s) OR cafe_id = %L::uuid)', old_guard, 'd027657c-c109-4b4f-9c89-53f8f652c28c');
    EXECUTE replace(guard_definition, $old$AND c.id IN ('321fd305-1883-48df-ab69-829cf7d1bc48'::uuid,$old$, $new$AND c.id IN ('d027657c-c109-4b4f-9c89-53f8f652c28c'::uuid,'321fd305-1883-48df-ab69-829cf7d1bc48'::uuid,$new$);
  END IF;
END $legacy$;

CREATE TABLE public.aldeem_pos_message_attempts (
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) CHECK (cafe_id = 'd027657c-c109-4b4f-9c89-53f8f652c28c'),
  request_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES auth.users(id),
  customer_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('sms', 'whatsapp')),
  fingerprint text NOT NULL CHECK (length(fingerprint) = 64),
  state text NOT NULL DEFAULT 'submitting' CHECK (state IN ('submitting','sent','failed','unknown','blocked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cafe_id, request_id),
  FOREIGN KEY (cafe_id, customer_id) REFERENCES public.bf_parties(cafe_id,id)
);
ALTER TABLE public.aldeem_pos_message_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.aldeem_pos_message_attempts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT, INSERT ON public.aldeem_pos_message_attempts TO service_role;
GRANT UPDATE (state) ON public.aldeem_pos_message_attempts TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
