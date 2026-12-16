-- MV Bichota: guarded reset for test web orders.
-- Apply only after the matching schema is installed in mvbichota-staging.
BEGIN;

CREATE OR REPLACE FUNCTION public.admin_reset_test_orders()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v_orders BIGINT := 0;
    v_items BIGINT := 0;
    v_sequence TEXT;
    v_has_inventory_refs BOOLEAN := false;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'No autorizado para reiniciar los pedidos.' USING ERRCODE = '42501';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('mvbichota:admin-reset-test-orders', 0));

    -- Do not erase order records that already participate in inventory accounting.
    IF to_regclass('public.stock_reservations') IS NOT NULL THEN
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.stock_reservations)'
        INTO v_has_inventory_refs;
    END IF;

    IF v_has_inventory_refs THEN
        RETURN jsonb_build_object(
            'success', false,
            'code', 'INVENTORY_RESERVATIONS_EXIST',
            'message', 'Hay reservas de inventario vinculadas a pedidos. No se borró ningún dato; revisa primero esas reservas.'
        );
    END IF;

    IF to_regclass('public.stock_movements') IS NOT NULL THEN
        EXECUTE $sql$
            SELECT EXISTS (
                SELECT 1
                FROM public.stock_movements
                WHERE reference_type = 'order'
                  AND reference_id IS NOT NULL
            )
        $sql$
        INTO v_has_inventory_refs;

        IF v_has_inventory_refs THEN
            RETURN jsonb_build_object(
                'success', false,
                'code', 'INVENTORY_MOVEMENTS_EXIST',
                'message', 'Hay movimientos de inventario asociados a pedidos. No se borró ningún dato para conservar la auditoría.'
            );
        END IF;
    END IF;

    SELECT count(*) INTO v_orders FROM public.orders;
    SELECT count(*) INTO v_items FROM public.order_items;

    DELETE FROM public.order_items;
    DELETE FROM public.orders;

    v_sequence := pg_get_serial_sequence('public.orders', 'order_number');
    IF v_sequence IS NULL THEN
        RAISE EXCEPTION 'No se encontró la secuencia de order_number. La transacción se revirtió.';
    END IF;

    PERFORM setval(v_sequence::regclass, 1, false);

    RETURN jsonb_build_object(
        'success', true,
        'deleted_orders', v_orders,
        'deleted_items', v_items,
        'next_order_number', 1
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_reset_test_orders() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reset_test_orders() TO authenticated;

COMMENT ON FUNCTION public.admin_reset_test_orders() IS
    'Admin-only destructive reset of test web orders and order items; refuses to run when inventory reservations or order-linked stock movements exist.';

COMMIT;
