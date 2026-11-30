CREATE TABLE public.dell_company_revenues (
  company_key text NOT NULL,
  calendar_year integer NOT NULL CHECK (calendar_year BETWEEN 2000 AND 2100),
  revenue numeric(18,2) CHECK (revenue >= 0),
  updated_by text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_key, calendar_year)
);
GRANT SELECT, INSERT, UPDATE ON public.dell_company_revenues TO authenticated;
GRANT ALL ON public.dell_company_revenues TO service_role;
ALTER TABLE public.dell_company_revenues ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Team members can read company revenues" ON public.dell_company_revenues FOR SELECT TO authenticated USING ((select public.is_team_member()));
CREATE POLICY "Team members can create company revenues" ON public.dell_company_revenues FOR INSERT TO authenticated WITH CHECK ((select public.is_team_member()));
CREATE POLICY "Team members can update company revenues" ON public.dell_company_revenues FOR UPDATE TO authenticated USING ((select public.is_team_member())) WITH CHECK ((select public.is_team_member()));