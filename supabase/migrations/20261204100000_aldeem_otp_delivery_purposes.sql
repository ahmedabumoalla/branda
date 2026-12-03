-- Aldeem employee and customer sign-in codes reach the delivery queue (2026-12-04).
-- Their admissions were accepted by claim_admission, but the queue's purpose check listed only the three older
-- purposes, so the send-sms hook failed on insert and Supabase Auth answered «تعذر إرسال الرمز». Widening the list
-- changes nothing for the existing purposes; delivery then follows the standard verification-code path.
BEGIN;
ALTER TABLE phone_otp_delivery_private.deliveries DROP CONSTRAINT deliveries_purpose_check;
ALTER TABLE phone_otp_delivery_private.deliveries ADD CONSTRAINT deliveries_purpose_check
  CHECK (purpose = ANY (ARRAY['customer_signup'::text, 'customer_login'::text, 'finance_cashier_login'::text, 'aldeem_employee_login'::text, 'aldeem_customer_login'::text]));
COMMIT;
