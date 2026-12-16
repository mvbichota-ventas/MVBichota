-- MV Bichota production: classify product inventory ownership.
-- Existing products remain unclassified until an administrator reviews them.
-- Additive only: does not change stock, prices, images, categories or orders.

BEGIN;

ALTER TABLE public.products
ADD COLUMN IF NOT EXISTS inventory_scope TEXT NOT NULL DEFAULT 'unclassified';

ALTER TABLE public.products
ALTER COLUMN inventory_scope SET DEFAULT 'unclassified';

ALTER TABLE public.products
ALTER COLUMN inventory_scope SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.products'::regclass
          AND conname = 'products_inventory_scope_check'
    ) THEN
        ALTER TABLE public.products
        ADD CONSTRAINT products_inventory_scope_check
        CHECK (
            inventory_scope IN (
                'mv_bichota',
                'external_supplier',
                'unclassified'
            )
        );
    END IF;
END
$$;

COMMENT ON COLUMN public.products.inventory_scope IS
'Defines whether a product belongs to MV Bichota inventory, an external supplier, or is awaiting classification.';

COMMIT;
