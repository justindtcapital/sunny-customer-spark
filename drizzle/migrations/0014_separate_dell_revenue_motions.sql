ALTER TABLE public.dell_company_revenues ADD COLUMN sell_with_revenue numeric(18,2) CHECK (sell_with_revenue >= 0);
COMMENT ON COLUMN public.dell_company_revenues.revenue IS 'Dell-related Sell-To (Sell-In) revenue for this calendar year.';
COMMENT ON COLUMN public.dell_company_revenues.sell_with_revenue IS 'Dell-related Sell-With revenue for this calendar year.';