-- Khayal Aldeem POS administration: setting up a point of sale and changing a point's prices need their page buttons
-- («إدارة نقاط بيع الفروع» settings and «إدارة الأسعار لكل نقطة» edit). Until those buttons exist in the permissions map only
-- the owner (or a maintenance session) can do either; a manager role alone no longer can
BEGIN;
DO $d$
DECLARE d text := pg_get_functiondef('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure); n int := regexp_count(pg_get_functiondef('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure), $p$IF\s*p_action='point'\s*THEN\s*IF\s*r\s*NOT\s*IN\('owner','manager'\)\s*THEN$p$);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor found % times', n; END IF;
  EXECUTE regexp_replace(d, $p$IF\s*p_action='point'\s*THEN\s*IF\s*r\s*NOT\s*IN\('owner','manager'\)\s*THEN$p$, $rp$IF p_action='point' THEN IF r NOT IN('owner','manager') OR NOT aldeem_people_private.section_allowed(c, ARRAY['branch-pos-management'], ARRAY['settings']) THEN$rp$);
END $d$;
DO $d$
DECLARE d text := pg_get_functiondef('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure); n int := regexp_count(pg_get_functiondef('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure), $p$IF\s*p_action='prices'\s*THEN\s*IF\s*r\s*NOT\s*IN\('owner','manager'\)\s*THEN$p$);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor found % times', n; END IF;
  EXECUTE regexp_replace(d, $p$IF\s*p_action='prices'\s*THEN\s*IF\s*r\s*NOT\s*IN\('owner','manager'\)\s*THEN$p$, $rp$IF p_action='prices' THEN IF r NOT IN('owner','manager') OR NOT aldeem_people_private.section_allowed(c, ARRAY['pos-price-management'], ARRAY['update']) THEN$rp$);
END $d$;
COMMIT;
