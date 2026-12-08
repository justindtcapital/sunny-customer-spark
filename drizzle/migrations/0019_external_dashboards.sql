CREATE TABLE public.external_dashboards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', ''),
  kind text NOT NULL DEFAULT 'octo-workstreams',
  title text NOT NULL,
  audience text NOT NULL DEFAULT '',
  companies text[] NOT NULL DEFAULT '{}'::text[],
  editable_fields text[] NOT NULL DEFAULT '{}'::text[],
  show_notes boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  created_by text NOT NULL DEFAULT '',
  updated_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT external_dashboards_token_length CHECK (char_length(token) >= 22)
);
GRANT SELECT, INSERT, UPDATE ON public.external_dashboards TO authenticated;
GRANT ALL ON public.external_dashboards TO service_role;
ALTER TABLE public.external_dashboards ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Team members can read external dashboards" ON public.external_dashboards FOR SELECT TO authenticated USING ((SELECT public.is_team_member()));
CREATE POLICY "Team members can create external dashboards" ON public.external_dashboards FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_team_member()));
CREATE POLICY "Team members can update external dashboards" ON public.external_dashboards FOR UPDATE TO authenticated USING ((SELECT public.is_team_member())) WITH CHECK ((SELECT public.is_team_member()));

CREATE TABLE public.external_dashboard_viewers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dashboard_id uuid NOT NULL REFERENCES public.external_dashboards(id) ON DELETE CASCADE,
  email text NOT NULL,
  added_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT external_dashboard_viewers_unique UNIQUE (dashboard_id, email),
  CONSTRAINT external_dashboard_viewers_dell_only CHECK (email = lower(email) AND email ~ '^[a-z0-9._%+-]+@dell\.com$')
);
CREATE INDEX external_dashboard_viewers_email_idx ON public.external_dashboard_viewers (email);
GRANT SELECT, INSERT, DELETE ON public.external_dashboard_viewers TO authenticated;
GRANT ALL ON public.external_dashboard_viewers TO service_role;
ALTER TABLE public.external_dashboard_viewers ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Team members can read external viewers" ON public.external_dashboard_viewers FOR SELECT TO authenticated USING ((SELECT public.is_team_member()));
CREATE POLICY "Team members can add external viewers" ON public.external_dashboard_viewers FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_team_member()));
CREATE POLICY "Team members can remove external viewers" ON public.external_dashboard_viewers FOR DELETE TO authenticated USING ((SELECT public.is_team_member()));

CREATE TABLE public.external_dashboard_edits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dashboard_id uuid NOT NULL REFERENCES public.external_dashboards(id) ON DELETE CASCADE,
  viewer_email text NOT NULL,
  company text NOT NULL,
  field text NOT NULL,
  old_value text NOT NULL DEFAULT '',
  new_value text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX external_dashboard_edits_dashboard_idx ON public.external_dashboard_edits (dashboard_id, created_at DESC);
GRANT SELECT ON public.external_dashboard_edits TO authenticated;
GRANT ALL ON public.external_dashboard_edits TO service_role;
ALTER TABLE public.external_dashboard_edits ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Team members can read external edits" ON public.external_dashboard_edits FOR SELECT TO authenticated USING ((SELECT public.is_team_member()));

INSERT INTO public.external_dashboards (kind, title, audience, editable_fields, created_by)
VALUES ('octo-workstreams', 'OCTO status review', 'Dan Mitchell', ARRAY['Dell OCTO Status', 'Dell OCTO Notes'], 'Venture Pulse');