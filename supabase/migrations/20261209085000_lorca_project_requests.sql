BEGIN;
SET LOCAL lock_timeout = '5s';

-- LORCA receives project enquiries. A requested date is a preference, not a reserved slot.
CREATE TABLE public.lorca_project_requests (
  id uuid PRIMARY KEY,
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE
    CHECK (cafe_id = '7a12eec6-97e0-42fa-9d84-ecad1fdd38c6'),
  kind text NOT NULL CHECK (kind IN ('booking','consultation')),
  customer_name text NOT NULL CHECK (char_length(btrim(customer_name)) BETWEEN 2 AND 90),
  phone text NOT NULL CHECK (phone ~ '^[+][1-9][0-9]{7,14}$'),
  preferred_date date CHECK (preferred_date IS NULL OR kind = 'booking'),
  notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 1000),
  address_hash text NOT NULL CHECK (address_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lorca_requests_received ON public.lorca_project_requests (cafe_id, created_at DESC, id);
CREATE INDEX lorca_requests_phone ON public.lorca_project_requests (phone, created_at DESC);
CREATE INDEX lorca_requests_address ON public.lorca_project_requests (address_hash, created_at DESC);
ALTER TABLE public.lorca_project_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lorca_project_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT (id,cafe_id,kind,customer_name,phone,preferred_date,notes,created_at)
  ON public.lorca_project_requests TO authenticated;
CREATE POLICY lorca_requests_inbox ON public.lorca_project_requests FOR SELECT TO authenticated USING (
  public.is_platform_admin() OR public.is_cafe_owner(cafe_id) OR (
    public.has_cafe_access(cafe_id) AND EXISTS (
      SELECT 1 FROM public.cafe_members m WHERE m.cafe_id=lorca_project_requests.cafe_id
        AND m.user_id=(SELECT auth.uid()) AND m.role='manager'
    )
  )
);

CREATE FUNCTION public.submit_lorca_project_request(
  p_id uuid, p_kind text, p_name text, p_phone text, p_date date, p_notes text, p_address_hash text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $submit$
DECLARE
  tenant constant uuid := '7a12eec6-97e0-42fa-9d84-ecad1fdd38c6';
  today date := (now() AT TIME ZONE 'Asia/Dubai')::date;
  prior public.lorca_project_requests%ROWTYPE;
BEGIN
  IF p_id IS NULL OR p_kind IS NULL OR p_kind NOT IN ('booking','consultation')
    OR p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 2 AND 90
    OR p_phone IS NULL OR p_phone !~ '^[+][1-9][0-9]{7,14}$'
    OR p_notes IS NULL OR char_length(p_notes)>1000
    OR p_address_hash IS NULL OR p_address_hash !~ '^[a-f0-9]{64}$'
    OR (p_date IS NOT NULL AND p_kind <> 'booking') THEN
    RAISE EXCEPTION 'Invalid request' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cafes WHERE id=tenant AND slug='brand-4e6abe01b815'
      AND status IN ('active','published') AND deleted_at IS NULL)
    OR NOT platform_access_private.service_enabled(tenant, 'menu') THEN
    RAISE EXCEPTION 'Portfolio unavailable' USING ERRCODE='42501';
  END IF;

  -- Serialise this tenant's small intake so simultaneous retries and rate checks are atomic.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lorca:project-intake',0));
  SELECT * INTO prior FROM public.lorca_project_requests WHERE id=p_id;
  IF FOUND THEN
    IF (prior.kind,prior.customer_name,prior.phone,prior.preferred_date,prior.notes)
      IS NOT DISTINCT FROM (p_kind,btrim(p_name),p_phone,p_date,btrim(p_notes)) THEN RETURN; END IF;
    RAISE EXCEPTION 'Request id conflict' USING ERRCODE='22023';
  END IF;
  IF p_date IS NOT NULL AND p_date NOT BETWEEN today AND today+730 THEN
    RAISE EXCEPTION 'Invalid preferred date' USING ERRCODE='22023';
  END IF;
  IF (SELECT count(*) FROM public.lorca_project_requests WHERE phone=p_phone AND created_at>now()-interval '1 hour')>=3
    OR (SELECT count(*) FROM public.lorca_project_requests WHERE address_hash=p_address_hash AND created_at>now()-interval '1 hour')>=12 THEN
    RAISE EXCEPTION 'Request limit reached' USING ERRCODE='P0429';
  END IF;
  INSERT INTO public.lorca_project_requests (id,cafe_id,kind,customer_name,phone,preferred_date,notes,address_hash)
    VALUES (p_id,tenant,p_kind,btrim(p_name),p_phone,p_date,btrim(p_notes),p_address_hash);
END $submit$;
REVOKE ALL ON FUNCTION public.submit_lorca_project_request(uuid,text,text,text,date,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_lorca_project_request(uuid,text,text,text,date,text,text) TO service_role;
COMMIT;
