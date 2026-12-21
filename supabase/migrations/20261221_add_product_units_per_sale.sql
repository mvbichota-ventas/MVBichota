-- Additive product presentation metadata. Stock and order quantities remain
-- measured in sellable presentations (unit of sale), not individual contents.
BEGIN;
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS units_per_sale INTEGER NOT NULL DEFAULT 1;
ALTER TABLE public.products
  DROP CONSTRAINT IF EXISTS products_units_per_sale_check;
ALTER TABLE public.products
  ADD CONSTRAINT products_units_per_sale_check CHECK (units_per_sale >= 1);
COMMENT ON COLUMN public.products.units_per_sale IS
  'Number of individual contents included in one sellable unit/presentation. products.stock and order quantities remain in units of sale.';
COMMIT;
