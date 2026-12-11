CREATE TABLE public.agent_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_by_name text NOT NULL,
  status text NOT NULL DEFAULT 'running',
  model text NOT NULL,
  prompt_version text NOT NULL,
  input_snapshot jsonb NOT NULL,
  raw_response text,
  summary text,
  input_tokens integer,
  output_tokens integer,
  request_id text,
  error_code text,
  error_message text,
  suggestions_created integer NOT NULL DEFAULT 0,
  suggestions_discarded integer NOT NULL DEFAULT 0,
  discard_reasons jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  resolution_status text,
  resolved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  resolution_reason text,
  CONSTRAINT agent_runs_status_check CHECK (status IN ('running', 'success', 'failed', 'unknown')),
  CONSTRAINT agent_runs_resolution_status_check
    CHECK (resolution_status IS NULL OR resolution_status IN ('no_charge_confirmed', 'charged_confirmed')),
  CONSTRAINT agent_runs_resolution_only_unknown_check
    CHECK (resolution_status IS NULL OR status = 'unknown'),
  CONSTRAINT agent_runs_resolution_complete_check
    CHECK ((resolution_status IS NULL AND resolved_at IS NULL AND resolution_reason IS NULL AND resolved_by IS NULL)
        OR (resolution_status IS NOT NULL AND resolved_at IS NOT NULL
            AND char_length(btrim(resolution_reason)) >= 10)),
  CONSTRAINT agent_runs_finished_check CHECK ((status = 'running') = (finished_at IS NULL)),
  CONSTRAINT agent_runs_tokens_check
    CHECK ((input_tokens IS NULL OR input_tokens >= 0) AND (output_tokens IS NULL OR output_tokens >= 0)),
  CONSTRAINT agent_runs_counts_check CHECK (suggestions_created >= 0 AND suggestions_discarded >= 0),
  CONSTRAINT agent_runs_error_message_check CHECK (error_message IS NULL OR char_length(error_message) <= 500)
);

CREATE UNIQUE INDEX agent_runs_one_running_per_user_idx
  ON public.agent_runs (created_by) WHERE status = 'running';
CREATE INDEX agent_runs_created_by_started_at_idx
  ON public.agent_runs (created_by, started_at DESC);
CREATE INDEX agent_runs_unresolved_unknown_idx
  ON public.agent_runs (created_by) WHERE status = 'unknown' AND resolution_status IS NULL;
CREATE INDEX agent_runs_resolved_by_idx
  ON public.agent_runs (resolved_by) WHERE resolved_by IS NOT NULL;

REVOKE ALL ON public.agent_runs FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.agent_runs TO service_role;

ALTER TABLE public.agent_runs ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.agent_runs_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
begin
  if old.status <> 'running' and new.status is distinct from old.status then
    raise exception '已結束的執行紀錄不可變更狀態';
  end if;
  if old.resolution_status is not null and (
       new.resolution_status is distinct from old.resolution_status
    or new.resolved_at is distinct from old.resolved_at
    or new.resolution_reason is distinct from old.resolution_reason) then
    raise exception '人工解除結果不可覆寫';
  end if;
  if new.id is distinct from old.id
     or new.started_at is distinct from old.started_at
     or new.input_snapshot is distinct from old.input_snapshot
     or new.created_by_name is distinct from old.created_by_name then
    raise exception '執行紀錄的原始內容不可修改';
  end if;
  return new;
end
$$;

REVOKE ALL ON FUNCTION public.agent_runs_guard_update() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER agent_runs_guard_update
  BEFORE UPDATE ON public.agent_runs
  FOR EACH ROW EXECUTE FUNCTION public.agent_runs_guard_update();

COMMENT ON TABLE public.agent_runs IS 'AI analysis runs. No client access; written only by SECURITY DEFINER procedures.';