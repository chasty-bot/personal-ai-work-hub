CREATE TABLE public.agent_run_companies (
  agent_run_id uuid NOT NULL REFERENCES public.agent_runs(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  CONSTRAINT agent_run_companies_pkey PRIMARY KEY (agent_run_id, company_id)
);

CREATE INDEX agent_run_companies_company_id_idx ON public.agent_run_companies (company_id);

REVOKE ALL ON public.agent_run_companies FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.agent_run_companies TO service_role;

ALTER TABLE public.agent_run_companies ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.agent_run_companies IS 'Companies covered by an AI analysis run. No client access; written only by SECURITY DEFINER procedures.';

CREATE TABLE public.agent_run_keys (
  agent_run_id uuid NOT NULL REFERENCES public.agent_runs(id) ON DELETE CASCADE,
  task_code text NOT NULL,
  task_id uuid REFERENCES public.tasks(id) ON DELETE SET NULL,
  task_updated_at timestamptz NOT NULL,
  CONSTRAINT agent_run_keys_pkey PRIMARY KEY (agent_run_id, task_code),
  CONSTRAINT agent_run_keys_run_task_key UNIQUE (agent_run_id, task_id),
  CONSTRAINT agent_run_keys_task_code_check CHECK (task_code ~ '^T[0-9]{2,4}$')
);

CREATE INDEX agent_run_keys_task_id_idx ON public.agent_run_keys (task_id);

REVOKE ALL ON public.agent_run_keys FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.agent_run_keys ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.agent_run_keys IS 'Task code to task id key for one AI analysis run. No client or service_role access; used only inside SECURITY DEFINER procedures.';