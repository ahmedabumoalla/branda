-- Khayal Aldeem: accounts the platform creates without a parent (treasuries, employee custodies, the asset, purchase
-- and production accounts added after the full chart) sat at the root of «شجرة الحسابات» beside 01…05, so the five
-- headings did not add up to the ledger. Each one is placed under its Aldeem heading by kind, as 20261203130000 did for
-- the sales accounts, and a trigger places the ones created later. Codes, names, balances and entries are untouched;
-- an account that already has a parent, a heading, or a kind with no clear heading is left as it is
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

CREATE OR REPLACE FUNCTION aldeem_people_private.chart_heading(p_cafe uuid, p_code text, p_kind text)
RETURNS uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p.id FROM public.bf_accounts p
  WHERE p.cafe_id = p_cafe AND p.is_group AND p.deleted_at IS NULL AND p.code = CASE
    WHEN p_code IN ('1215', '1250') THEN '010203'
    WHEN p_code IN ('1190', '1315') THEN '010206'
    WHEN p_code LIKE 'ERP-CUSTODY-%' THEN '010207'
    WHEN p_kind = 'cash' THEN '010201'
    WHEN p_kind = 'bank' THEN '010202'
    WHEN p_kind = 'pos' THEN '010210'
    WHEN p_kind = 'inventory' THEN '010203'
    WHEN p_kind = 'fixed_asset' THEN '0101'
    WHEN p_kind = 'accumulated_depreciation' THEN '020303'
    WHEN p_kind = 'equity' THEN '0201'
    WHEN p_kind = 'revenue' THEN '0302'
    WHEN p_kind = 'expense' THEN '0502'
  END
$$;
REVOKE ALL ON FUNCTION aldeem_people_private.chart_heading(uuid, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION aldeem_people_private.place_new_account()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.parent_id IS NULL AND NOT NEW.is_group AND EXISTS (SELECT FROM public.cafes WHERE id = NEW.cafe_id AND slug = 'khayal-aldeem') THEN
    NEW.parent_id := aldeem_people_private.chart_heading(NEW.cafe_id, NEW.code, NEW.kind);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION aldeem_people_private.place_new_account() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS aldeem_account_placement ON public.bf_accounts;
CREATE TRIGGER aldeem_account_placement BEFORE INSERT ON public.bf_accounts
  FOR EACH ROW EXECUTE FUNCTION aldeem_people_private.place_new_account();

UPDATE public.bf_accounts a SET parent_id = h.heading, revision = a.revision + 1
FROM (SELECT x.id, aldeem_people_private.chart_heading(x.cafe_id, x.code, x.kind) heading
      FROM public.bf_accounts x JOIN public.cafes c ON c.id = x.cafe_id AND c.slug = 'khayal-aldeem'
      WHERE x.parent_id IS NULL AND NOT x.is_group AND x.deleted_at IS NULL) h
WHERE a.id = h.id AND h.heading IS NOT NULL;

COMMIT;
