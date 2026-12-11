ALTER TABLE public.positions DROP CONSTRAINT IF EXISTS positions_permissions_check;
ALTER TABLE public.positions ADD CONSTRAINT positions_permissions_check
  CHECK (permissions <@ ARRAY['task_edit'::text, 'task_delete'::text, 'member_manage'::text, 'ai_approve'::text, 'log_view'::text, 'ai_analyze'::text]);