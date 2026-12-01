BEGIN;

ALTER TABLE public.whatsapp_agent_settings
  ADD COLUMN team_access_link_hash text CHECK (team_access_link_hash ~ '^[0-9a-f]{64}$'),
  ADD COLUMN team_access_link_created_at timestamptz,
  ADD COLUMN team_access_members jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(team_access_members)='array' AND jsonb_array_length(team_access_members)<=40),
  ADD COLUMN team_hidden_cafe_ids uuid[] NOT NULL DEFAULT '{}';

-- Legacy workers still authorize using the old hash alone. Close their gate while retaining
-- the exact same URL on the member-authenticated route, including across a rolling deployment.
UPDATE public.whatsapp_agent_settings SET team_access_link_hash=team_link_hash,
  team_access_link_created_at=team_link_created_at,team_link_hash=NULL,team_link_created_at=NULL;
ALTER TABLE public.whatsapp_agent_settings ADD CONSTRAINT team_follow_up_legacy_link_closed CHECK (team_link_hash IS NULL);

-- Old member names stay visible only to the administrator until a phone is assigned.
UPDATE public.whatsapp_agent_settings s SET team_access_members=(
  SELECT coalesce(jsonb_agg(jsonb_build_object('name',n,'phone','') ORDER BY i),'[]'::jsonb)
  FROM unnest(s.team_members) WITH ORDINALITY AS legacy(n,i)
) WHERE cardinality(s.team_members)>0;

CREATE SCHEMA team_access_private;
REVOKE ALL ON SCHEMA team_access_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA team_access_private TO service_role;

CREATE TABLE team_access_private.current_link (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  token text NOT NULL CHECK(token ~ '^[A-Za-z0-9_-]{40,64}$'),
  link_hash text NOT NULL CHECK(link_hash=encode(sha256(convert_to('branda-team-link:v1:'||token,'UTF8')),'hex'))
);
ALTER TABLE team_access_private.current_link ENABLE ROW LEVEL SECURITY;
CREATE TABLE team_access_private.sessions (
  secret_hash text PRIMARY KEY CHECK (secret_hash ~ '^[0-9a-f]{64}$'),
  link_hash text NOT NULL,
  member_name text NOT NULL,
  member_phone text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now()+interval '12 hours'
);
CREATE INDEX team_access_session_expiry ON team_access_private.sessions(expires_at);
CREATE TABLE team_access_private.login_limits (
  bucket text PRIMARY KEY,
  started_at timestamptz NOT NULL,
  tries integer NOT NULL
);
ALTER TABLE team_access_private.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE team_access_private.login_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA team_access_private FROM PUBLIC, anon, authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA team_access_private TO service_role;

CREATE FUNCTION team_access_private.consume_attempt(p_bucket text, p_max integer)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE n integer;
BEGIN
  INSERT INTO team_access_private.login_limits AS l VALUES(p_bucket,now(),1)
  ON CONFLICT (bucket) DO UPDATE SET
    tries=CASE WHEN l.started_at<=now()-interval '15 minutes' THEN 1 ELSE least(l.tries+1,p_max+1) END,
    started_at=CASE WHEN l.started_at<=now()-interval '15 minutes' THEN now() ELSE l.started_at END
  RETURNING tries INTO n;
  RETURN n<=p_max;
END $$;

CREATE FUNCTION public.login_follow_up_member(p_link text,p_name text,p_phone text,p_client text,p_session text,p_token text)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE roster jsonb; matched text;
BEGIN
  IF p_link IS NULL OR p_link !~ '^[0-9a-f]{64}$' OR p_client IS NULL OR p_client !~ '^[0-9a-f]{64}$'
     OR p_session IS NULL OR p_session !~ '^[0-9a-f]{64}$' OR p_phone IS NULL OR p_phone !~ '^[1-9][0-9]{5,14}$' THEN RETURN false; END IF;
  SELECT s.team_access_members INTO roster FROM public.whatsapp_agent_settings s WHERE s.id AND s.team_access_link_hash=p_link FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  DELETE FROM team_access_private.login_limits WHERE started_at<now()-interval '1 day';
  IF NOT team_access_private.consume_attempt('ip:'||p_client,12) THEN RETURN false; END IF;
  IF NOT team_access_private.consume_attempt('link:'||p_link,300) THEN RETURN false; END IF;
  SELECT m->>'name' INTO matched FROM jsonb_array_elements(roster) m
    WHERE lower(m->>'name')=lower(p_name) AND m->>'phone'=p_phone;
  IF NOT FOUND THEN RETURN false; END IF;
  -- Recover a previously hash-only URL once a member signs in with it. A wrong token can
  -- never replace an existing URL, including during an administrator's concurrent rotation.
  IF p_token IS NULL OR p_token !~ '^[A-Za-z0-9_-]{40,64}$' OR
     p_link<>encode(sha256(convert_to('branda-team-link:v1:'||p_token,'UTF8')),'hex') THEN RETURN false; END IF;
  INSERT INTO team_access_private.current_link(token,link_hash) VALUES(p_token,p_link) ON CONFLICT(singleton) DO NOTHING;
  DELETE FROM team_access_private.sessions WHERE expires_at<=now();
  INSERT INTO team_access_private.sessions(secret_hash,link_hash,member_name,member_phone) VALUES(p_session,p_link,matched,p_phone);
  RETURN true;
END $$;

CREATE FUNCTION public.read_follow_up_access(p_link text,p_session text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object('memberName',t.member_name,'hiddenCafeIds',s.team_hidden_cafe_ids)
  FROM team_access_private.sessions t JOIN public.whatsapp_agent_settings s ON s.id AND s.team_access_link_hash=t.link_hash
  WHERE t.secret_hash=p_session AND t.link_hash=p_link AND t.expires_at>now()
    AND s.team_access_members @> jsonb_build_array(jsonb_build_object('name',t.member_name,'phone',t.member_phone))
$$;

CREATE FUNCTION public.logout_follow_up_member(p_session text) RETURNS void LANGUAGE sql SET search_path='' AS $$
  DELETE FROM team_access_private.sessions WHERE secret_hash=p_session
$$;

CREATE FUNCTION public.follow_up_admin_access_settings() RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object('members',s.team_access_members,'hiddenCafeIds',s.team_hidden_cafe_ids,
    'linkCreatedAt',s.team_access_link_created_at,'token',l.token)
  FROM public.whatsapp_agent_settings s LEFT JOIN team_access_private.current_link l ON l.link_hash=s.team_access_link_hash WHERE s.id
$$;

CREATE FUNCTION public.rotate_follow_up_link(p_token text,p_hash text,p_expected timestamptz)
RETURNS timestamptz LANGUAGE plpgsql SET search_path='' AS $$
DECLARE created timestamptz;
BEGIN
  IF p_token IS NULL OR p_token !~ '^[A-Za-z0-9_-]{43}$' OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'invalid_team_link'; END IF;
  UPDATE public.whatsapp_agent_settings SET team_access_link_hash=p_hash,
    team_access_link_created_at=clock_timestamp(),updated_at=now()
    WHERE id AND team_access_link_created_at IS NOT DISTINCT FROM p_expected RETURNING team_access_link_created_at INTO created;
  IF NOT FOUND THEN RAISE EXCEPTION 'team_settings_changed'; END IF;
  INSERT INTO team_access_private.current_link(token,link_hash) VALUES(p_token,p_hash)
    ON CONFLICT(singleton) DO UPDATE SET token=EXCLUDED.token, link_hash=EXCLUDED.link_hash;
  DELETE FROM team_access_private.sessions;
  RETURN created;
END $$;

CREATE FUNCTION public.replace_follow_up_members(p_members jsonb,p_expected jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE roster jsonb;
BEGIN
  SELECT team_access_members INTO STRICT roster FROM public.whatsapp_agent_settings WHERE id FOR UPDATE;
  IF roster IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'team_settings_changed'; END IF;
  IF p_members IS NULL OR jsonb_typeof(p_members)<>'array' OR jsonb_array_length(p_members)>40 THEN RAISE EXCEPTION 'invalid_team_members'; END IF;
  IF EXISTS (SELECT FROM jsonb_array_elements(p_members) m
    WHERE m->>'name' IS NULL OR length(btrim(m->>'name')) NOT BETWEEN 2 AND 60
    OR m->>'phone' IS NULL OR (m->>'phone' !~ '^[1-9][0-9]{5,14}$' AND NOT (m->>'phone'='' AND roster @> jsonb_build_array(m))))
    OR EXISTS (SELECT FROM jsonb_array_elements(p_members) m GROUP BY lower(m->>'name'),m->>'phone' HAVING count(*)>1)
    THEN RAISE EXCEPTION 'invalid_team_members'; END IF;
  UPDATE public.whatsapp_agent_settings SET team_access_members=p_members,
    team_members=ARRAY(SELECT m->>'name' FROM jsonb_array_elements(p_members) m), updated_at=now() WHERE id;
  DELETE FROM team_access_private.sessions t WHERE NOT p_members @> jsonb_build_array(jsonb_build_object('name',t.member_name,'phone',t.member_phone));
END $$;

CREATE FUNCTION public.replace_follow_up_hidden_brands(p_ids uuid[],p_expected uuid[]) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE current_ids uuid[];
BEGIN
  SELECT team_hidden_cafe_ids INTO STRICT current_ids FROM public.whatsapp_agent_settings WHERE id FOR UPDATE;
  IF current_ids IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'team_settings_changed'; END IF;
  IF p_ids IS NULL OR EXISTS (SELECT FROM unnest(p_ids) u(id) WHERE NOT (u.id=ANY(current_ids)) AND
    NOT EXISTS (SELECT FROM public.cafes c WHERE c.id=u.id AND c.deleted_at IS NULL))
    THEN RAISE EXCEPTION 'invalid_team_brands'; END IF;
  UPDATE public.whatsapp_agent_settings SET team_hidden_cafe_ids=p_ids,updated_at=now() WHERE id;
END $$;

CREATE FUNCTION public.record_follow_up_contact(p_link text,p_session text,p_cafe uuid,p_channel text,p_result text,p_note text,p_appointment timestamptz)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE access jsonb; brand_name text; saved public.brand_follow_up_contacts;
BEGIN
  -- Serialize the check and insert against administrative changes and other writers' quotas.
  PERFORM 1 FROM public.whatsapp_agent_settings WHERE id AND team_access_link_hash=p_link FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT public.read_follow_up_access(p_link,p_session) INTO access;
  IF access IS NULL OR (access->'hiddenCafeIds') ? p_cafe::text THEN RETURN NULL; END IF;
  -- Same test-brand exclusions as isTestBrand on the member's list.
  SELECT c.name INTO brand_name FROM public.cafes c WHERE c.id=p_cafe AND c.deleted_at IS NULL
    AND c.name !~* '(تجرب|(^|[[:space:]_-])(test|demo)([[:space:]_-]|$))'
    AND c.slug !~* '(^|[-_])(test|demo|dev)([-_]|$)' AND c.slug<>'khayal-aldeem' FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_appointment<now()-interval '5 minutes' OR p_appointment>now()+interval '366 days' THEN RETURN NULL; END IF;
  IF (SELECT count(*) FROM public.brand_follow_up_contacts WHERE created_at>=now()-interval '1 minute')>=12 OR
     (SELECT count(*) FROM public.brand_follow_up_contacts WHERE created_at>=now()-interval '1 day')>=500 THEN RETURN NULL; END IF;
  INSERT INTO public.brand_follow_up_contacts(cafe_id,member_name,channel,result,note,appointment_at)
    VALUES(p_cafe,access->>'memberName',p_channel,p_result,nullif(p_note,''),p_appointment) RETURNING * INTO saved;
  RETURN jsonb_build_object('row',to_jsonb(saved),'cafeName',brand_name);
END $$;
CREATE INDEX IF NOT EXISTS brand_follow_up_contacts_time ON public.brand_follow_up_contacts(created_at);

REVOKE ALL ON FUNCTION public.follow_up_admin_access_settings(),public.rotate_follow_up_link(text,text,timestamptz),team_access_private.consume_attempt(text,integer),public.login_follow_up_member(text,text,text,text,text,text),
  public.read_follow_up_access(text,text), public.logout_follow_up_member(text), public.replace_follow_up_members(jsonb,jsonb),
  public.replace_follow_up_hidden_brands(uuid[],uuid[]),public.record_follow_up_contact(text,text,uuid,text,text,text,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.follow_up_admin_access_settings(),public.rotate_follow_up_link(text,text,timestamptz),team_access_private.consume_attempt(text,integer),public.login_follow_up_member(text,text,text,text,text,text),
  public.read_follow_up_access(text,text), public.logout_follow_up_member(text), public.replace_follow_up_members(jsonb,jsonb),
  public.replace_follow_up_hidden_brands(uuid[],uuid[]),public.record_follow_up_contact(text,text,uuid,text,text,text,timestamptz) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
