CREATE TABLE public.dell_investment_summaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  calendar_year integer NOT NULL CHECK (calendar_year >= 2000 AND calendar_year <= 2100),
  section text NOT NULL CHECK (section IN ('recent', 'watch', 'observations')),
  bullets text[] NOT NULL DEFAULT '{}',
  company_notes jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (calendar_year, section)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.dell_investment_summaries TO authenticated;
GRANT ALL ON public.dell_investment_summaries TO service_role;

ALTER TABLE public.dell_investment_summaries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Team members can read investment summaries"
  ON public.dell_investment_summaries
  FOR SELECT
  TO authenticated
  USING ((SELECT public.is_team_member()));

CREATE POLICY "Team members can create investment summaries"
  ON public.dell_investment_summaries
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT public.is_team_member()));

CREATE POLICY "Team members can update investment summaries"
  ON public.dell_investment_summaries
  FOR UPDATE
  TO authenticated
  USING ((SELECT public.is_team_member()))
  WITH CHECK ((SELECT public.is_team_member()));

CREATE POLICY "Team members can delete investment summaries"
  ON public.dell_investment_summaries
  FOR DELETE
  TO authenticated
  USING ((SELECT public.is_team_member()));