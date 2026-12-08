-- MV Bichota Inventory: RPC contract and privilege smoke tests.
-- Read-only assertions. Run only after both inventory migrations in staging.

DO $tests$
DECLARE
    required_function TEXT;
BEGIN
    FOREACH required_function IN ARRAY ARRAY[
        'public.confirm_web_order(uuid)',
        'public.advance_web_order_status(uuid,text)',
        'public.deliver_web_order(uuid)',
        'public.cancel_web_order(uuid)',
        'public.create_physical_sale(jsonb,text,text,text)',
        'public.receive_stock(uuid,integer,text,text)',
        'public.adjust_stock(uuid,integer,text,text)'
    ]
    LOOP
        IF to_regprocedure(required_function) IS NULL THEN
            RAISE EXCEPTION 'Missing inventory RPC: %', required_function;
        END IF;
    END LOOP;

    IF has_function_privilege('anon', 'public.confirm_web_order(uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'anon must not execute confirm_web_order';
    END IF;

    IF has_function_privilege('anon', 'public.create_physical_sale(jsonb,text,text,text)', 'EXECUTE') THEN
        RAISE EXCEPTION 'anon must not execute create_physical_sale';
    END IF;

    IF NOT has_function_privilege('authenticated', 'public.confirm_web_order(uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'authenticated must execute confirm_web_order';
    END IF;

    IF NOT has_function_privilege('authenticated', 'public.deliver_web_order(uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'authenticated must execute deliver_web_order';
    END IF;

    IF NOT has_function_privilege('authenticated', 'public.create_physical_sale(jsonb,text,text,text)', 'EXECUTE') THEN
        RAISE EXCEPTION 'authenticated must execute create_physical_sale';
    END IF;

    RAISE NOTICE 'MV Bichota inventory RPC contract checks passed.';
END
$tests$;
