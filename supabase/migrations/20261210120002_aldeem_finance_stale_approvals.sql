BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';
-- A pending request whose requester's permissions changed could be neither approved nor rejected and stayed open forever
-- Rejection is now allowed for it, approval is still refused, and the list marks such requests as stale
CREATE OR REPLACE FUNCTION public.brand_finance_approval_review(p_cafe_id uuid, p_request_id uuid, p_permission text, p_decision text, p_note text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r employee_access_private.approvals;role text;staff public.bf_staff;maintenance_expiry timestamptz;
BEGIN
 role:=brand_finance_private.role_for(p_cafe_id);
 IF role='owner' AND NOT employee_access_private.member(p_cafe_id,auth.uid()) THEN
  SELECT CASE WHEN action='maintenance_mode_started' THEN (new_data->>'expires_at')::timestamptz END INTO maintenance_expiry FROM public.audit_logs WHERE actor_id=auth.uid() AND cafe_id=p_cafe_id AND action IN('maintenance_mode_started','maintenance_mode_ended') ORDER BY created_at DESC,id DESC LIMIT 1;
  IF maintenance_expiry IS NULL OR NOT employee_access_private.reviewer_valid(p_cafe_id,auth.uid(),maintenance_expiry) THEN RAISE EXCEPTION 'Active audited maintenance review required' USING ERRCODE='42501';END IF;
 END IF;
 IF p_decision IS NULL OR p_decision NOT IN('approved','rejected') OR p_note IS NULL OR length(p_note)>2000 OR(p_decision='rejected' AND length(btrim(p_note))=0) THEN RAISE EXCEPTION 'Invalid approval decision';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_cafe_id::text,60412));
 SELECT * INTO r FROM employee_access_private.approvals WHERE cafe_id=p_cafe_id AND request_id=p_request_id AND permission=p_permission FOR UPDATE;
 IF NOT FOUND OR r.requester_id=auth.uid() OR(role<>'owner' AND r.approver_id<>auth.uid()) THEN RAISE EXCEPTION 'Approval review is not permitted' USING ERRCODE='42501';END IF;
 IF NOT employee_access_private.member(p_cafe_id,r.requester_id) OR NOT employee_access_private.member(p_cafe_id,r.approver_id) THEN RAISE EXCEPTION 'Approval participant is no longer active' USING ERRCODE='42501';END IF;
 SELECT * INTO staff FROM public.bf_staff WHERE cafe_id=p_cafe_id AND user_id=r.requester_id AND active FOR SHARE;
 -- Rejecting grants nothing, so a request left behind by a permission change can still be closed; approving it stays refused
 IF p_decision='approved' AND(staff.user_id IS NULL OR staff.action_permissions_revision<>r.policy_revision OR NOT coalesce((staff.action_permissions->r.permission->>'enabled')::boolean,false)
  OR nullif(staff.action_permissions->r.permission->>'approverId','')::uuid IS DISTINCT FROM r.approver_id) THEN RAISE EXCEPTION 'Employee permissions changed; a new approval is required' USING ERRCODE='40001';END IF;
 IF r.status<>'pending' THEN
  IF r.status=p_decision AND r.reviewed_by=auth.uid() AND r.review_note=p_note THEN RETURN jsonb_build_object('status',r.status,'requestId',r.request_id);END IF;
  RAISE EXCEPTION 'Approval was already reviewed' USING ERRCODE='40001';
 END IF;
 UPDATE employee_access_private.approvals SET status=p_decision,reviewed_by=auth.uid(),reviewed_at=now(),review_note=p_note,reviewer_maintenance_expires_at=maintenance_expiry WHERE cafe_id=p_cafe_id AND request_id=p_request_id AND permission=p_permission;
 INSERT INTO employee_access_private.events(cafe_id,request_id,permission,actor,action,detail) VALUES(p_cafe_id,p_request_id,p_permission,auth.uid(),p_decision,jsonb_build_object('note',p_note));
 RETURN jsonb_build_object('status',p_decision,'requestId',p_request_id);
END $function$;
CREATE OR REPLACE FUNCTION public.brand_finance_approvals(p_cafe_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE viewer_role text;result jsonb;
BEGIN
 viewer_role:=brand_finance_private.role_for(p_cafe_id);
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC),'[]') INTO result FROM (
  SELECT a.request_id,a.permission,a.operation,a.payload,a.requester_id,a.approver_id,a.status,a.reviewed_by,a.reviewed_at,a.review_note,a.created_at,a.consumed_at,a.branch_id,
   coalesce(s.name,'') requester_name,coalesce(t.name,c.name) approver_name,
   (a.status='pending' AND a.requester_id<>auth.uid() AND(viewer_role='owner' OR a.approver_id=auth.uid())) can_review,
   (a.status='pending' AND(s.user_id IS NULL OR NOT s.active OR s.action_permissions_revision<>a.policy_revision OR NOT coalesce((s.action_permissions->a.permission->>'enabled')::boolean,false)
    OR nullif(s.action_permissions->a.permission->>'approverId','')::uuid IS DISTINCT FROM a.approver_id)) stale
  FROM employee_access_private.approvals a
  LEFT JOIN public.bf_staff s ON s.cafe_id=a.cafe_id AND s.user_id=a.requester_id
  LEFT JOIN public.bf_staff t ON t.cafe_id=a.cafe_id AND t.user_id=a.approver_id
  LEFT JOIN public.cafes c ON c.id=a.cafe_id AND c.owner_user_id=a.approver_id
  WHERE a.cafe_id=p_cafe_id AND(viewer_role='owner' OR a.requester_id=auth.uid() OR a.approver_id=auth.uid())
  ORDER BY a.created_at DESC LIMIT 100
 )x;
 RETURN result;
END $function$;
COMMIT;
