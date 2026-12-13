-- Read-only contract checks. Run after applying the pricing migration in staging.
DO $$
DECLARE
    v_function_oid regprocedure := 'public.create_public_order(jsonb,jsonb)'::regprocedure;
    v_definition text;
    v_is_security_definer boolean;
BEGIN
    SELECT pg_get_functiondef(v_function_oid), p.prosecdef
      INTO v_definition, v_is_security_definer
      FROM pg_proc AS p
     WHERE p.oid = v_function_oid;
    IF NOT v_is_security_definer THEN
        RAISE EXCEPTION 'create_public_order must remain SECURITY DEFINER.';
    END IF;
    IF position('daily_offers' IN v_definition) = 0
       OR position('combo_item' IN v_definition) = 0
       OR position('v_total' IN v_definition) = 0
       OR position('v_product.price' IN v_definition) = 0 THEN
        RAISE EXCEPTION 'Server pricing or combo validation logic is missing.';
    END IF;
    IF NOT has_function_privilege('anon', v_function_oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'anon must retain EXECUTE for public checkout.';
    END IF;
    IF NOT has_function_privilege('authenticated', v_function_oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'authenticated must retain EXECUTE.';
    END IF;
    RAISE NOTICE 'Public order pricing function contract checks passed.';
END;
$$;
