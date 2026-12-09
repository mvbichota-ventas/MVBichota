-- MV Bichota inventory hardening contract checks.
-- Read-only metadata assertions. Requires both inventory migrations.
-- These checks do not replace transactional/concurrency tests in staging.

DO $tests$
DECLARE
    v_definition TEXT;
BEGIN
    IF to_regprocedure('public.inventory_order_reservations_match(uuid)') IS NULL THEN
        RAISE EXCEPTION 'Missing inventory_order_reservations_match(uuid)';
    END IF;

    v_definition := pg_get_functiondef('public.inventory_order_reservations_match(uuid)'::regprocedure);
    IF position('FULL OUTER JOIN' IN upper(v_definition)) = 0
       OR position('REQUIRED_QUANTITY' IN upper(v_definition)) = 0
       OR position('RESERVED_QUANTITY' IN upper(v_definition)) = 0 THEN
        RAISE EXCEPTION 'Reservation matcher must compare required and active reservations in both directions and by quantity';
    END IF;

    v_definition := pg_get_functiondef('public.confirm_web_order(uuid)'::regprocedure);
    IF position('INVENTORY_ORDER_RESERVATIONS_MATCH' IN upper(v_definition)) = 0 THEN
        RAISE EXCEPTION 'confirm_web_order must validate exact reservations on idempotent retries';
    END IF;

    v_definition := pg_get_functiondef('public.advance_web_order_status(uuid,text)'::regprocedure);
    IF position('INVENTORY_ORDER_RESERVATIONS_MATCH' IN upper(v_definition)) = 0 THEN
        RAISE EXCEPTION 'advance_web_order_status must validate exact reservations';
    END IF;

    v_definition := pg_get_functiondef('public.deliver_web_order(uuid)'::regprocedure);
    IF position('V_STOCK - V_QUANTITY < V_RESERVED_OTHER' IN upper(v_definition)) = 0 THEN
        RAISE EXCEPTION 'deliver_web_order must preserve other orders active reservations';
    END IF;
    IF position('INVENTORY_ORDER_RESERVATIONS_MATCH' IN upper(v_definition)) = 0 THEN
        RAISE EXCEPTION 'deliver_web_order must reject missing, incorrect, and extra active reservations';
    END IF;

    v_definition := pg_get_functiondef('public.create_physical_sale(jsonb,text,text,text)'::regprocedure);
    IF position('PG_ADVISORY_XACT_LOCK' IN upper(v_definition)) = 0 THEN
        RAISE EXCEPTION 'create_physical_sale must serialize idempotency-key checks';
    END IF;

    v_definition := pg_get_functiondef('public.receive_stock(uuid,integer,text,text)'::regprocedure);
    IF position('PG_ADVISORY_XACT_LOCK' IN upper(v_definition)) = 0 THEN
        RAISE EXCEPTION 'receive_stock must serialize idempotency-key checks';
    END IF;

    v_definition := pg_get_functiondef('public.adjust_stock(uuid,integer,text,text)'::regprocedure);
    IF position('PG_ADVISORY_XACT_LOCK' IN upper(v_definition)) = 0 THEN
        RAISE EXCEPTION 'adjust_stock must serialize idempotency-key checks';
    END IF;

    IF has_function_privilege('anon', 'public.inventory_order_reservations_match(uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'anon must not execute inventory_order_reservations_match';
    END IF;

    RAISE NOTICE 'MV Bichota inventory hardening contract checks passed.';
END
$tests$;
