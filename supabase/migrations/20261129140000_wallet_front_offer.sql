BEGIN;

CREATE TABLE public.cafe_wallet_front_offers (
  cafe_id uuid PRIMARY KEY REFERENCES public.cafes(id) ON DELETE CASCADE,
  offer text NOT NULL CHECK (char_length(offer) BETWEEN 1 AND 48 AND offer = btrim(offer)
    AND offer !~ '[[:cntrl:]]' AND strpos(offer,chr(8232))=0 AND strpos(offer,chr(8233))=0)
);
ALTER TABLE public.cafe_wallet_front_offers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cafe_wallet_front_offers FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.cafe_wallet_front_offers TO service_role;

CREATE FUNCTION public.save_wallet_front_offer(p_cafe uuid,p_offer text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND status='active')
    OR NOT (public.is_cafe_owner(p_cafe) OR public.is_platform_admin())
    OR NOT public.brand_account_not_cancelled(p_cafe)
    OR NOT platform_access_private.service_enabled(p_cafe,'loyalty')
  THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
  IF p_offer IS NULL THEN RAISE EXCEPTION 'Invalid offer' USING ERRCODE='22023'; END IF;

  IF p_offer='' THEN
    DELETE FROM public.cafe_wallet_front_offers WHERE cafe_id=p_cafe;
  ELSE
    INSERT INTO public.cafe_wallet_front_offers(cafe_id,offer) VALUES(p_cafe,p_offer)
    ON CONFLICT(cafe_id) DO UPDATE SET offer=excluded.offer
      WHERE cafe_wallet_front_offers.offer IS DISTINCT FROM excluded.offer;
  END IF;
  IF FOUND THEN
    UPDATE public.wallet_passes SET updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond') WHERE cafe_id=p_cafe;
    INSERT INTO public.wallet_notification_jobs(cafe_id,card_id,kind,nearby_refresh)
      SELECT DISTINCT p_cafe,card_id,'sync',true FROM public.wallet_passes WHERE cafe_id=p_cafe
      ON CONFLICT DO NOTHING;
  END IF;
  RETURN p_offer;
END $$;
REVOKE ALL ON FUNCTION public.save_wallet_front_offer(uuid,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.save_wallet_front_offer(uuid,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
