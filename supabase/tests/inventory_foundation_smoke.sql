-- MV Bichota Inventory: read-only schema smoke tests.
-- Run after the foundation migration in a non-production/test environment.
-- This script performs assertions only; it does not insert, update or delete data.

DO $tests$
DECLARE
    required_table TEXT;
BEGIN
    FOREACH required_table IN ARRAY ARRAY[
        'stock_reservations',
        'stock_movements',
        'inventory_sales',
        'inventory_sale_items'
    ]
    LOOP
        IF to_regclass('public.' || required_table) IS NULL THEN
            RAISE EXCEPTION 'Missing inventory table: public.%', required_table;
        END IF;
    END LOOP;

    IF NOT (
        SELECT relrowsecurity
        FROM pg_class
        WHERE oid = 'public.stock_reservations'::regclass
    ) THEN
        RAISE EXCEPTION 'RLS is not enabled on stock_reservations';
    END IF;

    IF NOT (
        SELECT relrowsecurity
        FROM pg_class
        WHERE oid = 'public.stock_movements'::regclass
    ) THEN
        RAISE EXCEPTION 'RLS is not enabled on stock_movements';
    END IF;

    IF NOT (
        SELECT relrowsecurity
        FROM pg_class
        WHERE oid = 'public.inventory_sales'::regclass
    ) THEN
        RAISE EXCEPTION 'RLS is not enabled on inventory_sales';
    END IF;

    IF NOT (
        SELECT relrowsecurity
        FROM pg_class
        WHERE oid = 'public.inventory_sale_items'::regclass
    ) THEN
        RAISE EXCEPTION 'RLS is not enabled on inventory_sale_items';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE schemaname = 'public'
          AND tablename = 'stock_reservations'
          AND indexname = 'stock_reservations_order_product_key'
    ) THEN
        RAISE EXCEPTION 'Missing unique order/product reservation constraint';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE schemaname = 'public'
          AND tablename = 'stock_movements'
          AND indexname = 'stock_movements_idempotency_key_key'
    ) THEN
        RAISE EXCEPTION 'Missing unique stock movement idempotency key';
    END IF;

    RAISE NOTICE 'MV Bichota inventory foundation schema checks passed.';
END
$tests$;
