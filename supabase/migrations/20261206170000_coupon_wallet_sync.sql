-- Coupon changes bring the customer's wallet pass up to date through the existing wallet job queue, the same way
-- stamps do, so the coupon pages never carry the wallet code (deployment size guard, 2026-12-06).
CREATE FUNCTION coupon_private.queue_wallet_sync() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_card uuid; v_cafe uuid;
BEGIN
  IF TG_TABLE_NAME = 'subscriptions' THEN v_card := NEW.card_id; v_cafe := NEW.cafe_id;
  ELSE SELECT s.card_id, s.cafe_id INTO v_card, v_cafe FROM coupon_private.subscriptions s WHERE s.id = NEW.subscription_id;
  END IF;
  IF v_card IS NOT NULL THEN
    -- One pending sync per card is enough: the queue keeps it unique
    INSERT INTO public.wallet_notification_jobs (cafe_id, card_id, kind) VALUES (v_cafe, v_card, 'sync') ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION coupon_private.queue_wallet_sync() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER coupon_subscription_wallet_sync AFTER INSERT OR UPDATE OF coupons_used, status ON coupon_private.subscriptions
  FOR EACH ROW EXECUTE FUNCTION coupon_private.queue_wallet_sync();
CREATE TRIGGER coupon_redemption_wallet_sync AFTER INSERT OR UPDATE OF status ON coupon_private.redemptions
  FOR EACH ROW EXECUTE FUNCTION coupon_private.queue_wallet_sync();
