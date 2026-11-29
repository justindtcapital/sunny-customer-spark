CREATE TABLE public.dell_quarter_summaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quarter text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('past', 'next')),
  positive text[] NOT NULL DEFAULT '{}'::text[],
  concerning text[] NOT NULL DEFAULT '{}'::text[],
  watch text[] NOT NULL DEFAULT '{}'::text[],
  updated_by text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (quarter, kind)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.dell_quarter_summaries TO authenticated;
GRANT ALL ON public.dell_quarter_summaries TO service_role;

ALTER TABLE public.dell_quarter_summaries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Team members can read quarterly summaries"
  ON public.dell_quarter_summaries
  FOR SELECT TO authenticated
  USING ((select public.is_team_member()));

CREATE POLICY "Team members can create quarterly summaries"
  ON public.dell_quarter_summaries
  FOR INSERT TO authenticated
  WITH CHECK ((select public.is_team_member()));

CREATE POLICY "Team members can update quarterly summaries"
  ON public.dell_quarter_summaries
  FOR UPDATE TO authenticated
  USING ((select public.is_team_member()))
  WITH CHECK ((select public.is_team_member()));

CREATE POLICY "Team members can delete quarterly summaries"
  ON public.dell_quarter_summaries
  FOR DELETE TO authenticated
  USING ((select public.is_team_member()));