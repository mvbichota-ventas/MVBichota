-- Product presentation schema contract (read-only assertions).
DO $test$
DECLARE
    v_rls boolean;
    v_rpc text;
    v_rpc_security_definer boolean;
    v_admin_read_rpc text;
    v_admin_read_security_definer boolean;
    v_save_rpc text;
    v_save_security_definer boolean;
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
        SELECT 1 FROM pg_policies
         WHERE schemaname='public' AND tablename='product_variants'
           AND policyname='Public sees active product variants'
    ) OR NOT EXISTS (
        SELECT 1 FROM pg_policies
         WHERE schemaname='public' AND tablename='product_variants'
           AND policyname='Admin manages product variants'
    ) THEN
        RAISE EXCEPTION 'Product variant RLS policies are incomplete';
    END IF;

    IF has_column_privilege('anon', 'public.product_variants', 'sku', 'SELECT')
       OR has_column_privilege('authenticated', 'public.product_variants', 'sku', 'SELECT') THEN
        RAISE EXCEPTION 'Only the admin RPC may expose internal variant SKUs';
    END IF;

    IF NOT has_column_privilege('authenticated', 'public.product_variants', 'price', 'SELECT')
       OR NOT has_column_privilege('anon', 'public.product_variants', 'price', 'SELECT') THEN
        RAISE EXCEPTION 'Catalog roles must be able to read public variant prices';
    END IF;

    IF has_function_privilege('anon', 'public.get_admin_product_variants(uuid)', 'EXECUTE')
       OR NOT has_function_privilege('authenticated', 'public.get_admin_product_variants(uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'Internal variant read RPC must be restricted to authenticated users with an admin check';
    END IF;

    SELECT pg_get_functiondef('public.get_admin_product_variants(uuid)'::regprocedure),
           p.prosecdef
      INTO v_admin_read_rpc, v_admin_read_security_definer
      FROM pg_proc AS p
     WHERE p.oid='public.get_admin_product_variants(uuid)'::regprocedure;

    IF v_admin_read_security_definer IS DISTINCT FROM true
       OR position('public.is_admin()' in v_admin_read_rpc) = 0 THEN
        RAISE EXCEPTION 'Internal variant read RPC must be SECURITY DEFINER with explicit admin validation';
    END IF;

    IF NOT has_column_privilege('anon', 'public.product_variants', 'price', 'SELECT') THEN
        RAISE EXCEPTION 'The anonymous API must expose public variant prices';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname='public' AND tablename='product_variants'
           AND indexname='uq_product_variants_name_per_product'
    ) OR NOT EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname='public' AND tablename='product_variants'
           AND indexname='uq_product_variants_sku'
    ) THEN
        RAISE EXCEPTION 'Product variant uniqueness indexes are missing';
    END IF;

    IF to_regprocedure('public.save_product_variants(uuid,jsonb)') IS NULL THEN
        RAISE EXCEPTION 'save_product_variants RPC is missing';
    END IF;

    IF has_function_privilege('anon', 'public.save_product_variants(uuid,jsonb)', 'EXECUTE') THEN
        RAISE EXCEPTION 'Anonymous users must not execute save_product_variants';
    END IF;

    IF NOT has_function_privilege('authenticated', 'public.save_product_variants(uuid,jsonb)', 'EXECUTE') THEN
        RAISE EXCEPTION 'Authenticated users must be able to call the admin-guarded save RPC';
    END IF;

    SELECT pg_get_functiondef('public.save_product_variants(uuid,jsonb)'::regprocedure),
           p.prosecdef
      INTO v_save_rpc, v_save_security_definer
      FROM pg_proc AS p
     WHERE p.oid='public.save_product_variants(uuid,jsonb)'::regprocedure;

    IF v_save_security_definer IS DISTINCT FROM true
       OR position('public.is_admin()' in v_save_rpc) = 0
       OR position('SET search_path TO' in v_save_rpc) = 0 THEN
        RAISE EXCEPTION 'Presentation save RPC must be SECURITY DEFINER, admin-guarded and use a locked search_path';
    END IF;

    IF has_table_privilege('authenticated', 'public.product_variants', 'INSERT')
       OR has_table_privilege('authenticated', 'public.product_variants', 'UPDATE')
       OR has_table_privilege('authenticated', 'public.product_variants', 'DELETE') THEN
        RAISE EXCEPTION 'Direct authenticated table writes must remain disabled; use the guarded RPC';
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

    SELECT pg_get_functiondef('public.create_public_order(jsonb,jsonb)'::regprocedure),
           p.prosecdef
      INTO v_rpc, v_rpc_security_definer
      FROM pg_proc AS p
     WHERE p.oid='public.create_public_order(jsonb,jsonb)'::regprocedure;

    IF v_rpc_security_definer IS DISTINCT FROM true
       OR position('variant_id' in v_rpc) = 0
       OR position('product_variants' in v_rpc) = 0 THEN
        RAISE EXCEPTION 'create_public_order must remain SECURITY DEFINER and validate product variants';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='product_variants' AND column_name='description'
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='product_variants' AND column_name='image_url'
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='product_variants' AND column_name='is_featured'
    ) THEN
        RAISE EXCEPTION 'Product variants are missing presentation-specific media/featured columns';
    END IF;

    IF NOT has_column_privilege('anon', 'public.product_variants', 'description', 'SELECT')
       OR NOT has_column_privilege('anon', 'public.product_variants', 'image_url', 'SELECT')
       OR NOT has_column_privilege('anon', 'public.product_variants', 'is_featured', 'SELECT') THEN
        RAISE EXCEPTION 'Public catalog roles must be able to read presentation description, image and featured flag';
    END IF;

    IF has_column_privilege('anon', 'public.product_variants', 'sku', 'SELECT')
       OR has_column_privilege('authenticated', 'public.product_variants', 'sku', 'SELECT') THEN
        RAISE EXCEPTION 'Internal SKU must remain excluded from public and authenticated direct SELECT';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname='public' AND tablename='product_variants'
           AND indexname='uq_product_variants_one_featured_per_product'
    ) THEN
        RAISE EXCEPTION 'Unique featured presentation index is missing';
    END IF;

    SELECT pg_get_functiondef('public.save_product_variants(uuid,jsonb)'::regprocedure)
      INTO v_save_rpc;
    IF position('is_featured' in v_save_rpc) = 0
       OR position('image_url' in v_save_rpc) = 0
       OR position('description' in v_save_rpc) = 0 THEN
        RAISE EXCEPTION 'save_product_variants must persist the additional presentation fields';
    END IF;

    -- Quantity-multiplier contract for calculated package prices.
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='product_variants'
           AND column_name='quantity_multiplier'
    ) THEN
        RAISE EXCEPTION 'Product variants are missing quantity_multiplier';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid='public.product_variants'::regclass
           AND conname='product_variants_quantity_multiplier_check'
    ) THEN
        RAISE EXCEPTION 'Quantity multiplier range constraint is missing';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname='public' AND tablename='product_variants'
           AND indexname='uq_product_variants_active_quantity_multiplier'
    ) THEN
        RAISE EXCEPTION 'Active quantity multiplier uniqueness index is missing';
    END IF;

    IF NOT has_column_privilege('anon', 'public.product_variants', 'quantity_multiplier', 'SELECT')
       OR NOT has_column_privilege('authenticated', 'public.product_variants', 'quantity_multiplier', 'SELECT') THEN
        RAISE EXCEPTION 'Catalog roles must be able to read quantity_multiplier';
    END IF;

    IF to_regprocedure('public.save_product_variants_with_multipliers(uuid,jsonb)') IS NULL THEN
        RAISE EXCEPTION 'Multiplier-aware save RPC is missing';
    END IF;

    IF has_function_privilege('anon', 'public.save_product_variants_with_multipliers(uuid,jsonb)', 'EXECUTE')
       OR NOT has_function_privilege('authenticated', 'public.save_product_variants_with_multipliers(uuid,jsonb)', 'EXECUTE') THEN
        RAISE EXCEPTION 'Multiplier-aware save RPC must be authenticated-only';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_trigger
         WHERE tgrelid='public.product_variants'::regclass
           AND tgname='trg_product_variant_quantity_price'
           AND NOT tgisinternal
    ) OR NOT EXISTS (
        SELECT 1 FROM pg_trigger
         WHERE tgrelid='public.products'::regclass
           AND tgname='trg_sync_variant_prices_after_product_price_change'
           AND NOT tgisinternal
    ) THEN
        RAISE EXCEPTION 'Automatic multiplier price triggers are missing';
    END IF;

    IF has_function_privilege('anon', 'public.enforce_product_variant_quantity_price()', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.enforce_product_variant_quantity_price()', 'EXECUTE')
       OR has_function_privilege('anon', 'public.sync_variant_prices_after_product_price_change()', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.sync_variant_prices_after_product_price_change()', 'EXECUTE') THEN
        RAISE EXCEPTION 'Trigger helper functions must not be directly executable by client roles';
    END IF;

    SELECT pg_get_functiondef(
        'public.save_product_variants_with_multipliers(uuid,jsonb)'::regprocedure
    )
      INTO v_save_rpc;

    IF position('public.is_admin()' in v_save_rpc) = 0
       OR position('SET search_path TO' in v_save_rpc) = 0 THEN
        RAISE EXCEPTION 'Multiplier-aware save RPC must check admin and lock search_path';
    END IF;

    -- Manual, customer-facing unit-count presentation contract.
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='product_variants'
           AND column_name='units_in_presentation'
    ) THEN
        RAISE EXCEPTION 'Product variants are missing units_in_presentation';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid='public.product_variants'::regclass
           AND conname='product_variants_units_in_presentation_check'
    ) THEN
        RAISE EXCEPTION 'Presentation unit count range constraint is missing';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname='public' AND tablename='product_variants'
           AND indexname='uq_product_variants_active_units_per_product'
    ) THEN
        RAISE EXCEPTION 'Active presentation unit count uniqueness index is missing';
    END IF;

    IF NOT has_column_privilege('anon', 'public.product_variants', 'units_in_presentation', 'SELECT')
       OR NOT has_column_privilege('authenticated', 'public.product_variants', 'units_in_presentation', 'SELECT') THEN
        RAISE EXCEPTION 'Catalog roles must be able to read presentation unit counts';
    END IF;

    IF to_regprocedure('public.save_product_variants_with_units(uuid,jsonb)') IS NULL THEN
        RAISE EXCEPTION 'Manual unit-count presentation save RPC is missing';
    END IF;

    IF has_function_privilege('anon', 'public.save_product_variants_with_units(uuid,jsonb)', 'EXECUTE')
       OR NOT has_function_privilege('authenticated', 'public.save_product_variants_with_units(uuid,jsonb)', 'EXECUTE') THEN
        RAISE EXCEPTION 'Manual unit-count save RPC must be authenticated-only';
    END IF;

    SELECT pg_get_functiondef(
        'public.save_product_variants_with_units(uuid,jsonb)'::regprocedure
    )
      INTO v_save_rpc;

    IF position('public.is_admin()' in v_save_rpc) = 0
       OR position('SET search_path TO' in v_save_rpc) = 0
       OR position('units_in_presentation' in v_save_rpc) = 0 THEN
        RAISE EXCEPTION 'Manual unit-count save RPC must check admin, lock search_path and persist unit counts';
    END IF;
END;
$test$;
