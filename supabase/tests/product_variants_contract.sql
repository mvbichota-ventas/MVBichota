-- Product presentation schema contract (read-only assertions).
DO $test$
DECLARE
    v_rls boolean;
    v_rpc text;
BEGIN
    IF to_regclass('public.product_variants') IS NULL THEN
        RAISE EXCEPTION 'public.product_variants is missing';
    END IF;

    SELECT c.relrowsecurity
      INTO v_rls
      FROM pg_class AS c
     WHERE c.oid = 'public.product_variants'::regclass;
    IF v_rls IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'RLS must be enabled on public.product_variants';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='order_items' AND column_name='variant_id'
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='order_items' AND column_name='variant_name'
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='order_items' AND column_name='unit'
    ) THEN
        RAISE EXCEPTION 'order_items is missing the selected variant snapshot columns';
    END IF;

    SELECT pg_get_functiondef('public.create_public_order(jsonb,jsonb)'::regprocedure)
      INTO v_rpc;
    IF position('variant_id' in v_rpc) = 0
       OR position('product_variants' in v_rpc) = 0 THEN
        RAISE EXCEPTION 'create_public_order does not validate selected product variants';
    END IF;
END;
$test$;
