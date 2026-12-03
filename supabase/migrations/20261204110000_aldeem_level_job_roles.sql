-- Khayal Aldeem levels take their role from «الأدوار الوظيفية» (2026-12-04). A level's job role is the role of every employee
-- at that level who has no active job role of their own, with their personal ticks on top. The technical ERP roles remain the
-- database's own translation of these ticks and are no longer chosen by hand, so the level cap on technical roles ends here.
-- At this point no level was linked to a technical role; the migration stops if one is.
BEGIN;

DO $check$ BEGIN
  IF EXISTS (SELECT 1 FROM aldeem_people_private.level_roles) THEN RAISE EXCEPTION 'a level is still linked to a technical role'; END IF;
END $check$;

CREATE TABLE aldeem_people_private.level_job_roles (
  level_id uuid PRIMARY KEY, cafe_id uuid NOT NULL, job_role_id uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (cafe_id, job_role_id) REFERENCES aldeem_people_private.job_roles(cafe_id, id)
);
ALTER TABLE aldeem_people_private.level_job_roles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON aldeem_people_private.level_job_roles FROM PUBLIC, anon, authenticated, service_role;

-- The employee's active job role, or else their level's
CREATE FUNCTION aldeem_people_private.effective_job_role(p_employee uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  SELECT coalesce(
    (SELECT r.id FROM public.erp_hr_employees e JOIN aldeem_people_private.job_roles r ON r.cafe_id = e.cafe_id AND r.active AND r.id::text = e.payload->>'jobRoleId'
      WHERE e.cafe_id = aldeem_people_private.cafe() AND e.id = p_employee),
    (SELECT r.id FROM public.erp_hr_employees e JOIN aldeem_people_private.level_job_roles l ON l.level_id = e.level_id AND l.cafe_id = e.cafe_id
      JOIN aldeem_people_private.job_roles r ON r.cafe_id = l.cafe_id AND r.id = l.job_role_id AND r.active
      WHERE e.cafe_id = aldeem_people_private.cafe() AND e.id = p_employee));
$$;
REVOKE ALL ON FUNCTION aldeem_people_private.effective_job_role(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION aldeem_people_private.employee_actions(p_employee uuid) RETURNS TABLE(section text, action text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  WITH e AS (SELECT payload FROM public.erp_hr_employees WHERE cafe_id = aldeem_people_private.cafe() AND id = p_employee),
  own AS (
    SELECT k AS section, v AS action FROM e, jsonb_each(CASE WHEN jsonb_typeof(e.payload->'pageActions') = 'object' THEN e.payload->'pageActions' ELSE '{}'::jsonb END) x(k, list),
      jsonb_array_elements_text(CASE WHEN jsonb_typeof(list) = 'array' THEN list ELSE '[]'::jsonb END) v
    UNION ALL
    SELECT s, 'view' FROM e, jsonb_array_elements_text(CASE WHEN jsonb_typeof(e.payload->'sidebarSections') = 'array' THEN e.payload->'sidebarSections' ELSE '[]'::jsonb END) s
    WHERE jsonb_typeof(e.payload->'pageActions') IS DISTINCT FROM 'object'),
  role_ticks AS (
    SELECT k AS section, v AS action FROM aldeem_people_private.job_roles r,
      jsonb_each(r.page_actions) x(k, list), jsonb_array_elements_text(CASE WHEN jsonb_typeof(list) = 'array' THEN list ELSE '[]'::jsonb END) v
    WHERE r.cafe_id = aldeem_people_private.cafe() AND r.id = aldeem_people_private.effective_job_role(p_employee)),
  ticks AS (SELECT * FROM own UNION ALL SELECT * FROM role_ticks)
  SELECT DISTINCT t.section, t.action FROM ticks t
  WHERE NOT aldeem_people_private.owner_only(t.section)
    AND EXISTS (SELECT 1 FROM ticks v WHERE v.section = t.section AND v.action = 'view')
    AND EXISTS (SELECT 1 FROM aldeem_people_private.page_matrix() m WHERE m.section = t.section AND m.action = t.action);
$$;

-- The technical permissions are exactly the ticks, with no separate level cap
CREATE OR REPLACE FUNCTION aldeem_people_private.role_permissions(p_employee uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  RETURN (SELECT jsonb_object_agg(d, (SELECT jsonb_object_agg(op,
      EXISTS (SELECT 1 FROM aldeem_people_private.employee_actions(p_employee) t JOIN aldeem_people_private.page_matrix() m
        ON m.section = t.section AND m.action = t.action AND m.kind = 'erp' AND m.a = d AND m.b = op))
    FROM unnest(ARRAY['read','create','update','delete','approve','settings','files']) op))
  FROM unnest(erp_access_private.domains()) d);
END $$;

-- A level change now also changes the employee's action keys
CREATE OR REPLACE FUNCTION aldeem_people_private.employee_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE report uuid;
BEGIN
  IF NEW.cafe_id <> aldeem_people_private.cafe() THEN RETURN NEW; END IF;
  IF pg_trigger_depth() > 2 THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' OR NEW.level_id IS DISTINCT FROM OLD.level_id OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR (NEW.payload->'pageActions' IS DISTINCT FROM OLD.payload->'pageActions' OR NEW.payload->'jobRoleId' IS DISTINCT FROM OLD.payload->'jobRoleId') OR NEW.payload->'sidebarSections' IS DISTINCT FROM OLD.payload->'sidebarSections'
     OR NEW.active IS DISTINCT FROM OLD.active THEN
    PERFORM aldeem_people_private.sync_role(NEW.id);
  END IF;
  IF TG_OP = 'INSERT' OR NEW.manager_id IS DISTINCT FROM OLD.manager_id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.level_id IS DISTINCT FROM OLD.level_id
     OR (NEW.payload->'pageActions' IS DISTINCT FROM OLD.payload->'pageActions' OR NEW.payload->'jobRoleId' IS DISTINCT FROM OLD.payload->'jobRoleId') OR NEW.payload->'sidebarSections' IS DISTINCT FROM OLD.payload->'sidebarSections'
     OR NEW.active IS DISTINCT FROM OLD.active THEN
    PERFORM aldeem_people_private.sync_staff(NEW.id);
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.active IS DISTINCT FROM OLD.active) THEN
    FOR report IN SELECT id FROM public.erp_hr_employees WHERE cafe_id = NEW.cafe_id AND manager_id = NEW.id LOOP
      PERFORM aldeem_people_private.sync_staff(report);
    END LOOP;
  END IF;
  RETURN NEW;
END $$;

-- Editing a role updates its own employees and those who take it from their level
CREATE OR REPLACE FUNCTION aldeem_people_private.job_role_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE e uuid;
BEGIN
  FOR e IN SELECT id FROM public.erp_hr_employees WHERE cafe_id = NEW.cafe_id AND (payload->>'jobRoleId' = NEW.id::text
      OR level_id IN (SELECT level_id FROM aldeem_people_private.level_job_roles WHERE cafe_id = NEW.cafe_id AND job_role_id = NEW.id)) LOOP
    PERFORM aldeem_people_private.sync_role(e); PERFORM aldeem_people_private.sync_staff(e);
  END LOOP;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.aldeem_job_role_delete(p_id uuid, p_revision int) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); old aldeem_people_private.job_roles;
BEGIN
  IF auth.uid() IS NULL OR NOT aldeem_people_private.may_roles(c, 'delete') THEN RAISE EXCEPTION 'لا تملك صلاحية هذا الإجراء' USING ERRCODE = '42501'; END IF;
  SELECT * INTO old FROM aldeem_people_private.job_roles WHERE cafe_id = c AND id = p_id FOR UPDATE;
  IF NOT FOUND OR old.revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'تغير الدور أعد فتحه'; END IF;
  IF NOT aldeem_people_private.within_own(c, old.page_actions) THEN RAISE EXCEPTION 'لا يحذف هذا الدور إلا من يملك أزراره' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM public.erp_hr_employees WHERE cafe_id = c AND payload->>'jobRoleId' = p_id::text) THEN RAISE EXCEPTION 'انقل الموظفين المرتبطين بالدور أولًا أو عطّله'; END IF;
  IF EXISTS (SELECT 1 FROM aldeem_people_private.level_job_roles WHERE cafe_id = c AND job_role_id = p_id) THEN RAISE EXCEPTION 'الدور مربوط بمستوى وظيفي فك الربط أولًا أو عطّله'; END IF;
  DELETE FROM aldeem_people_private.job_roles WHERE cafe_id = c AND id = p_id;
END $$;

CREATE OR REPLACE FUNCTION public.aldeem_level_roles() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.assert_owner();
BEGIN
  RETURN jsonb_build_object(
    'links', coalesce((SELECT jsonb_object_agg(level_id, job_role_id) FROM aldeem_people_private.level_job_roles WHERE cafe_id = c), '{}'::jsonb),
    'roles', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'kind', 'job', 'active', r.active) ORDER BY r.active DESC, r.name)
      FROM aldeem_people_private.job_roles r WHERE r.cafe_id = c), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.aldeem_level_role_set(p_level uuid, p_role uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.assert_owner(); e uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(c::text, 67939));
  IF NOT EXISTS (SELECT 1 FROM public.erp_org_units WHERE cafe_id = c AND id = p_level AND kind = 'level') THEN RAISE EXCEPTION 'المستوى الوظيفي غير موجود'; END IF;
  IF p_role IS NULL THEN DELETE FROM aldeem_people_private.level_job_roles WHERE level_id = p_level;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM aldeem_people_private.job_roles WHERE cafe_id = c AND id = p_role AND active) THEN RAISE EXCEPTION 'الدور غير متاح'; END IF;
    INSERT INTO aldeem_people_private.level_job_roles (level_id, cafe_id, job_role_id) VALUES (p_level, c, p_role)
    ON CONFLICT (level_id) DO UPDATE SET job_role_id = excluded.job_role_id, updated_at = now();
  END IF;
  FOR e IN SELECT id FROM public.erp_hr_employees WHERE cafe_id = c AND level_id = p_level LOOP
    PERFORM aldeem_people_private.sync_role(e); PERFORM aldeem_people_private.sync_staff(e);
  END LOOP;
  PERFORM public.write_audit_log(c, 'aldeem_level_role', 'erp_org_units', p_level, jsonb_build_object('job_role_id', p_role));
  RETURN public.aldeem_level_roles();
END $$;

-- What the permissions window reads: own ticks, the own role, and the level's role that applies when no own role is chosen
CREATE OR REPLACE FUNCTION public.aldeem_employee_page_access(p_employee uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); e public.erp_hr_employees%ROWTYPE; r aldeem_people_private.job_roles; lr aldeem_people_private.job_roles;
BEGIN
  IF auth.uid() IS NULL OR NOT aldeem_people_private.may_roles(c, 'view') THEN RAISE EXCEPTION 'لا تملك صلاحية الأدوار الوظيفية' USING ERRCODE = '42501'; END IF;
  SELECT * INTO e FROM public.erp_hr_employees WHERE cafe_id = c AND id = p_employee;
  IF NOT FOUND THEN RAISE EXCEPTION 'الموظف غير موجود'; END IF;
  SELECT * INTO r FROM aldeem_people_private.job_roles WHERE cafe_id = c AND id::text = e.payload->>'jobRoleId';
  SELECT j.* INTO lr FROM aldeem_people_private.level_job_roles l JOIN aldeem_people_private.job_roles j ON j.cafe_id = l.cafe_id AND j.id = l.job_role_id AND j.active
    WHERE l.cafe_id = c AND l.level_id = e.level_id;
  RETURN jsonb_build_object(
    'actions', aldeem_people_private.clean_actions(CASE WHEN jsonb_typeof(e.payload->'pageActions') = 'object' THEN e.payload->'pageActions'
      ELSE (SELECT coalesce(jsonb_object_agg(s, jsonb_build_array('view')), '{}'::jsonb) FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(e.payload->'sidebarSections') = 'array' THEN e.payload->'sidebarSections' ELSE '[]'::jsonb END) s) END),
    'role', CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('id', r.id, 'name', r.name, 'actions', r.page_actions, 'active', r.active, 'portalRole', r.portal_role) END,
    'revision', e.revision, 'self', e.user_id IS NOT DISTINCT FROM auth.uid(),
    'capped', '[]'::jsonb,
    'levelRole', lr.name,
    'levelRoleActions', CASE WHEN lr.id IS NULL THEN NULL ELSE lr.page_actions END);
END $$;

DO $resync$
DECLARE e uuid;
BEGIN
  FOR e IN SELECT id FROM public.erp_hr_employees WHERE cafe_id = aldeem_people_private.cafe() LOOP
    PERFORM aldeem_people_private.sync_role(e); PERFORM aldeem_people_private.sync_staff(e);
  END LOOP;
END $resync$;

COMMIT;
