ALTER TABLE public.dell_company_revenues
  ADD COLUMN sell_in_trend text CHECK (sell_in_trend IN ('up', 'down')),
  ADD COLUMN sell_in_comment text,
  ADD COLUMN sell_with_trend text CHECK (sell_with_trend IN ('up', 'down')),
  ADD COLUMN sell_with_comment text;

COMMENT ON COLUMN public.dell_company_revenues.sell_in_trend IS 'Optional revenue trend direction (up or down) for Dell Sell-In.';
COMMENT ON COLUMN public.dell_company_revenues.sell_in_comment IS 'Short note alongside Dell Sell-In revenue trending.';
COMMENT ON COLUMN public.dell_company_revenues.sell_with_trend IS 'Optional revenue trend direction (up or down) for Dell Sell-With.';
COMMENT ON COLUMN public.dell_company_revenues.sell_with_comment IS 'Short note alongside Dell Sell-With revenue trending.';