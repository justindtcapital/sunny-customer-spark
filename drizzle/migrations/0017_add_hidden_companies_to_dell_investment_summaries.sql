ALTER TABLE public.dell_investment_summaries
ADD COLUMN IF NOT EXISTS hidden_companies TEXT[] NOT NULL DEFAULT '{}'::text[];