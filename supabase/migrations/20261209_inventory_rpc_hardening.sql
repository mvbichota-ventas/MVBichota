-- MV Bichota inventory RPC hardening.
-- Additive follow-up to 20261208_inventory_transactional_rpcs.sql.
-- Not deployed automatically; validate and run only in staging after review.

BEGIN;

CREATE OR REPLACE FUNCTION public.inventory_order_reservations_match(p_order_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
    SELECT NOT EXISTS (
        SELECT 1
        FROM (
            SELECT oi.product_id, SUM(oi.quantity)::INTEGER AS required_quantity
            FROM public.order_items oi
            WHERE oi.order_id = p_order_id
              AND COALESCE(oi.item_type, 'product') IN ('product', 'combo_item')
            GROUP BY oi.product_id
        ) required
        FULL OUTER JOIN (
            SELECT sr.product_id, SUM(sr.quantity)::INTEGER AS reserved_quantity
            FROM public.stock_reservations sr
            WHERE sr.order_id = p_order_id
              AND sr.status = 'active'
            GROUP BY sr.product_id
        ) reserved USING (product_id)
        WHERE required.product_id IS NULL
           OR reserved.product_id IS NULL
           OR required.required_quantity <> reserved.reserved_quantity
    );
$function$;

CREATE OR REPLACE FUNCTION public.confirm_web_order(p_order_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_status TEXT;
    v_product_id UUID;
    v_product_name TEXT;
    v_quantity INTEGER;
    v_stock INTEGER;
    v_active BOOLEAN;
    v_available BOOLEAN;
    v_reserved INTEGER;
    v_shortages JSONB := '[]'::jsonb;
    v_count INTEGER := 0;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'No autorizado para confirmar pedidos.' USING ERRCODE = '42501';
    END IF;

    SELECT status INTO v_status
    FROM public.orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró el pedido.'; END IF;

    IF v_status IN ('confirmed', 'processing', 'shipped') THEN
        IF NOT public.inventory_order_reservations_match(p_order_id) THEN
            RETURN jsonb_build_object(
                'success', false,
                'code', 'RESERVATION_RECONCILIATION_REQUIRED',
                'order_id', p_order_id,
                'message', 'Las reservas activas no coinciden exactamente con los productos y cantidades del pedido.'
            );
        END IF;
        RETURN jsonb_build_object('success', true, 'already_confirmed', true, 'order_id', p_order_id);
    END IF;

    IF v_status <> 'pending' THEN
        RAISE EXCEPTION 'Solo se pueden confirmar pedidos pendientes. Estado actual: %.', v_status;
    END IF;

    FOR v_product_id, v_quantity IN
        SELECT oi.product_id, SUM(oi.quantity)::INTEGER
        FROM public.order_items oi
        WHERE oi.order_id = p_order_id
          AND COALESCE(oi.item_type, 'product') IN ('product', 'combo_item')
        GROUP BY oi.product_id ORDER BY oi.product_id
    LOOP
        v_count := v_count + 1;
        IF v_product_id IS NULL THEN
            v_shortages := v_shortages || jsonb_build_array(jsonb_build_object(
                'product_id', NULL, 'product_name', 'Producto sin asociación al catálogo',
                'requested', v_quantity, 'available', 0, 'reason', 'missing_product_id'));
            CONTINUE;
        END IF;

        SELECT p.name, COALESCE(p.stock, 0), p.active, p.is_available
        INTO v_product_name, v_stock, v_active, v_available
        FROM public.products p WHERE p.id = v_product_id FOR UPDATE;
        IF NOT FOUND THEN
            v_shortages := v_shortages || jsonb_build_array(jsonb_build_object(
                'product_id', v_product_id, 'product_name', 'Producto no encontrado',
                'requested', v_quantity, 'available', 0, 'reason', 'product_not_found'));
            CONTINUE;
        END IF;

        SELECT COALESCE(SUM(sr.quantity), 0)::INTEGER INTO v_reserved
        FROM public.stock_reservations sr
        WHERE sr.product_id = v_product_id AND sr.status = 'active';

        IF NOT COALESCE(v_active, false) OR NOT COALESCE(v_available, false)
           OR v_stock - v_reserved < v_quantity THEN
            v_shortages := v_shortages || jsonb_build_array(jsonb_build_object(
                'product_id', v_product_id, 'product_name', v_product_name,
                'requested', v_quantity, 'available', GREATEST(0, v_stock - v_reserved),
                'reason', CASE WHEN NOT COALESCE(v_active, false) THEN 'inactive'
                    WHEN NOT COALESCE(v_available, false) THEN 'unavailable'
                    ELSE 'insufficient_stock' END));
        END IF;
    END LOOP;

    IF v_count = 0 THEN RAISE EXCEPTION 'El pedido no contiene líneas que consuman inventario.'; END IF;
    IF jsonb_array_length(v_shortages) > 0 THEN
        RETURN jsonb_build_object('success', false, 'code', 'INSUFFICIENT_STOCK',
            'order_id', p_order_id, 'shortages', v_shortages);
    END IF;

    INSERT INTO public.stock_reservations(order_id, product_id, quantity, status, created_by)
    SELECT p_order_id, oi.product_id, SUM(oi.quantity)::INTEGER, 'active', auth.uid()
    FROM public.order_items oi
    WHERE oi.order_id = p_order_id
      AND COALESCE(oi.item_type, 'product') IN ('product', 'combo_item')
    GROUP BY oi.product_id;

    UPDATE public.orders SET status = 'confirmed' WHERE id = p_order_id;
    RETURN jsonb_build_object('success', true, 'order_id', p_order_id,
        'status', 'confirmed', 'reserved_products', v_count);
END;
$function$;

CREATE OR REPLACE FUNCTION public.advance_web_order_status(p_order_id UUID, p_next_status TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_status TEXT;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'No autorizado para actualizar pedidos.' USING ERRCODE = '42501';
    END IF;
    IF p_next_status NOT IN ('processing', 'shipped') THEN
        RAISE EXCEPTION 'Este procedimiento solo permite pasar a en preparación o enviado.';
    END IF;

    SELECT status INTO v_status FROM public.orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró el pedido.'; END IF;

    IF v_status = p_next_status THEN
        IF NOT public.inventory_order_reservations_match(p_order_id) THEN
            RETURN jsonb_build_object('success', false, 'code', 'RESERVATION_RECONCILIATION_REQUIRED',
                'message', 'Las reservas activas no coinciden exactamente con el pedido.');
        END IF;
        RETURN jsonb_build_object('success', true, 'already_at_status', true,
            'order_id', p_order_id, 'status', v_status);
    END IF;

    IF p_next_status = 'processing' AND v_status <> 'confirmed' THEN
        RAISE EXCEPTION 'El pedido debe estar confirmado antes de pasar a preparación.';
    END IF;
    IF p_next_status = 'shipped' AND v_status <> 'processing' THEN
        RAISE EXCEPTION 'El pedido debe estar en preparación antes de marcarlo como enviado.';
    END IF;
    IF NOT public.inventory_order_reservations_match(p_order_id) THEN
        RAISE EXCEPTION 'No se puede avanzar el pedido: las reservas activas no coinciden exactamente con sus líneas.';
    END IF;

    UPDATE public.orders SET status = p_next_status WHERE id = p_order_id;
    RETURN jsonb_build_object('success', true, 'order_id', p_order_id, 'status', p_next_status);
END;
$function$;

CREATE OR REPLACE FUNCTION public.deliver_web_order(p_order_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_status TEXT;
    v_product_id UUID;
    v_product_name TEXT;
    v_quantity INTEGER;
    v_stock INTEGER;
    v_reserved_other INTEGER;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'No autorizado para entregar pedidos.' USING ERRCODE = '42501';
    END IF;

    SELECT status INTO v_status FROM public.orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró el pedido.'; END IF;
    IF v_status = 'delivered' THEN
        RETURN jsonb_build_object('success', true, 'already_delivered', true, 'order_id', p_order_id);
    END IF;
    IF v_status NOT IN ('confirmed', 'processing', 'shipped') THEN
        RAISE EXCEPTION 'El pedido debe estar confirmado, en preparación o enviado para marcarlo como entregado.';
    END IF;
    IF NOT public.inventory_order_reservations_match(p_order_id) THEN
        RAISE EXCEPTION 'Las reservas activas no coinciden exactamente con el pedido. Requiere revisión administrativa.';
    END IF;

    FOR v_product_id, v_quantity IN
        SELECT oi.product_id, SUM(oi.quantity)::INTEGER
        FROM public.order_items oi
        WHERE oi.order_id = p_order_id
          AND COALESCE(oi.item_type, 'product') IN ('product', 'combo_item')
        GROUP BY oi.product_id ORDER BY oi.product_id
    LOOP
        IF v_product_id IS NULL THEN
            RAISE EXCEPTION 'El pedido contiene un producto sin asociación al catálogo.';
        END IF;
        SELECT p.name, COALESCE(p.stock, 0)
        INTO v_product_name, v_stock
        FROM public.products p WHERE p.id = v_product_id FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró el producto %.', v_product_id; END IF;

        SELECT COALESCE(SUM(sr.quantity), 0)::INTEGER INTO v_reserved_other
        FROM public.stock_reservations sr
        WHERE sr.product_id = v_product_id
          AND sr.status = 'active'
          AND sr.order_id <> p_order_id;

        IF v_stock - v_quantity < v_reserved_other THEN
            RAISE EXCEPTION 'La entrega de % dejaría sin cobertura reservas de otros pedidos (stock posterior %, reservado %).',
                v_product_name, v_stock - v_quantity, v_reserved_other;
        END IF;
    END LOOP;

    FOR v_product_id, v_quantity IN
        SELECT oi.product_id, SUM(oi.quantity)::INTEGER
        FROM public.order_items oi
        WHERE oi.order_id = p_order_id
          AND COALESCE(oi.item_type, 'product') IN ('product', 'combo_item')
        GROUP BY oi.product_id ORDER BY oi.product_id
    LOOP
        SELECT p.name, COALESCE(p.stock, 0) INTO v_product_name, v_stock
        FROM public.products p WHERE p.id = v_product_id;

        UPDATE public.products
        SET stock = COALESCE(stock, 0) - v_quantity, updated_at = now()
        WHERE id = v_product_id;

        INSERT INTO public.stock_movements(
            product_id, product_name, movement_type, quantity, stock_before, stock_after,
            reference_type, reference_id, idempotency_key, notes, created_by)
        VALUES (v_product_id, v_product_name, 'web_delivery', v_quantity, v_stock,
            v_stock - v_quantity, 'order', p_order_id,
            'web-delivery:' || p_order_id::TEXT || ':' || v_product_id::TEXT,
            'Descuento por entrega de pedido web', auth.uid());
    END LOOP;

    UPDATE public.stock_reservations
    SET status = 'consumed', consumed_at = now(), updated_at = now()
    WHERE order_id = p_order_id AND status = 'active';
    UPDATE public.orders SET status = 'delivered' WHERE id = p_order_id;

    RETURN jsonb_build_object('success', true, 'order_id', p_order_id, 'status', 'delivered');
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_physical_sale(
    p_items JSONB, p_payment_method TEXT, p_idempotency_key TEXT, p_notes TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_item JSONB; v_product_id UUID; v_quantity INTEGER; v_product_name TEXT;
    v_stock INTEGER; v_reserved INTEGER; v_active BOOLEAN; v_available BOOLEAN;
    v_price NUMERIC(12,2); v_shortages JSONB := '[]'::jsonb;
    v_sale_id UUID; v_sale_number BIGINT; v_existing_sale_id UUID;
    v_existing_sale_number BIGINT; v_subtotal NUMERIC(12,2) := 0; v_line_total NUMERIC(12,2);
BEGIN
    IF NOT public.is_admin() THEN RAISE EXCEPTION 'No autorizado para registrar ventas físicas.' USING ERRCODE = '42501'; END IF;
    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 OR jsonb_array_length(p_items) > 100 THEN
        RAISE EXCEPTION 'La lista de productos de la venta no es válida.';
    END IF;
    IF NULLIF(trim(p_payment_method), '') IS NULL OR NULLIF(trim(p_idempotency_key), '') IS NULL THEN
        RAISE EXCEPTION 'Debe especificarse el método de pago y la clave de idempotencia.';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('mvbichota:physical-sale:' || trim(p_idempotency_key), 0));
    SELECT id, sale_number INTO v_existing_sale_id, v_existing_sale_number
    FROM public.inventory_sales WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
        RETURN jsonb_build_object('success', true, 'already_applied', true,
            'sale_id', v_existing_sale_id, 'sale_number', v_existing_sale_number);
    END IF;

    FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
    LOOP
        IF COALESCE(v_item->>'product_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR COALESCE((v_item->>'quantity')::INTEGER, 0) <= 0 THEN
            RAISE EXCEPTION 'Cada línea debe contener un producto válido y una cantidad positiva.';
        END IF;
    END LOOP;

    FOR v_product_id, v_quantity IN
        SELECT (item->>'product_id')::UUID, SUM((item->>'quantity')::INTEGER)::INTEGER
        FROM jsonb_array_elements(p_items) AS x(item)
        GROUP BY (item->>'product_id')::UUID ORDER BY (item->>'product_id')::UUID
    LOOP
        SELECT p.name, COALESCE(p.stock, 0), p.active, p.is_available,
            CASE WHEN p.sale_price IS NOT NULL AND p.sale_price > 0 THEN p.sale_price ELSE p.price END
        INTO v_product_name, v_stock, v_active, v_available, v_price
        FROM public.products p WHERE p.id = v_product_id FOR UPDATE;
        IF NOT FOUND THEN
            v_shortages := v_shortages || jsonb_build_array(jsonb_build_object(
                'product_id', v_product_id, 'product_name', 'Producto no encontrado',
                'requested', v_quantity, 'available', 0));
            CONTINUE;
        END IF;
        SELECT COALESCE(SUM(sr.quantity), 0)::INTEGER INTO v_reserved
        FROM public.stock_reservations sr WHERE sr.product_id = v_product_id AND sr.status = 'active';
        IF NOT COALESCE(v_active, false) OR NOT COALESCE(v_available, false) OR v_stock - v_reserved < v_quantity THEN
            v_shortages := v_shortages || jsonb_build_array(jsonb_build_object(
                'product_id', v_product_id, 'product_name', v_product_name,
                'requested', v_quantity, 'available', GREATEST(0, v_stock - v_reserved)));
        END IF;
    END LOOP;
    IF jsonb_array_length(v_shortages) > 0 THEN
        RETURN jsonb_build_object('success', false, 'code', 'INSUFFICIENT_STOCK', 'shortages', v_shortages);
    END IF;

    INSERT INTO public.inventory_sales(subtotal, discount, total, payment_method, notes, created_by, idempotency_key)
    VALUES (0, 0, 0, trim(p_payment_method), p_notes, auth.uid(), p_idempotency_key)
    RETURNING id, sale_number INTO v_sale_id, v_sale_number;

    FOR v_product_id, v_quantity IN
        SELECT (item->>'product_id')::UUID, SUM((item->>'quantity')::INTEGER)::INTEGER
        FROM jsonb_array_elements(p_items) AS x(item)
        GROUP BY (item->>'product_id')::UUID ORDER BY (item->>'product_id')::UUID
    LOOP
        SELECT p.name, COALESCE(p.stock, 0),
            CASE WHEN p.sale_price IS NOT NULL AND p.sale_price > 0 THEN p.sale_price ELSE p.price END
        INTO v_product_name, v_stock, v_price
        FROM public.products p WHERE p.id = v_product_id;
        v_line_total := v_price * v_quantity;
        v_subtotal := v_subtotal + v_line_total;

        INSERT INTO public.inventory_sale_items(sale_id, product_id, product_name, quantity, unit_price, line_total)
        VALUES (v_sale_id, v_product_id, v_product_name, v_quantity, v_price, v_line_total);

        UPDATE public.products SET stock = COALESCE(stock, 0) - v_quantity, updated_at = now()
        WHERE id = v_product_id;

        INSERT INTO public.stock_movements(
            product_id, product_name, movement_type, quantity, stock_before, stock_after,
            reference_type, reference_id, idempotency_key, notes, created_by)
        VALUES (v_product_id, v_product_name, 'physical_sale', v_quantity, v_stock, v_stock - v_quantity,
            'inventory_sale', v_sale_id, 'physical-sale:' || v_sale_id::TEXT || ':' || v_product_id::TEXT,
            'Venta física', auth.uid());
    END LOOP;
    UPDATE public.inventory_sales SET subtotal = v_subtotal, total = v_subtotal WHERE id = v_sale_id;
    RETURN jsonb_build_object('success', true, 'sale_id', v_sale_id, 'sale_number', v_sale_number,
        'subtotal', v_subtotal, 'total', v_subtotal);
END;
$function$;

CREATE OR REPLACE FUNCTION public.receive_stock(
    p_product_id UUID, p_quantity INTEGER, p_notes TEXT, p_idempotency_key TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_name TEXT; v_before INTEGER; v_after INTEGER;
BEGIN
    IF NOT public.is_admin() THEN RAISE EXCEPTION 'No autorizado para registrar entradas de inventario.' USING ERRCODE = '42501'; END IF;
    IF p_quantity IS NULL OR p_quantity <= 0 OR NULLIF(trim(p_idempotency_key), '') IS NULL THEN
        RAISE EXCEPTION 'La cantidad y la clave de idempotencia son obligatorias.';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('mvbichota:stock-movement:' || trim(p_idempotency_key), 0));
    IF EXISTS (SELECT 1 FROM public.stock_movements WHERE idempotency_key = p_idempotency_key) THEN
        RETURN jsonb_build_object('success', true, 'already_applied', true);
    END IF;
    SELECT name, COALESCE(stock, 0) INTO v_name, v_before
    FROM public.products WHERE id = p_product_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró el producto.'; END IF;
    v_after := v_before + p_quantity;
    UPDATE public.products SET stock = v_after, updated_at = now() WHERE id = p_product_id;
    INSERT INTO public.stock_movements(product_id, product_name, movement_type, quantity, stock_before, stock_after,
        reference_type, reference_id, idempotency_key, notes, created_by)
    VALUES (p_product_id, v_name, 'purchase_receipt', p_quantity, v_before, v_after,
        'stock_receipt', NULL, p_idempotency_key, p_notes, auth.uid());
    RETURN jsonb_build_object('success', true, 'product_id', p_product_id,
        'stock_before', v_before, 'stock_after', v_after);
END;
$function$;

CREATE OR REPLACE FUNCTION public.adjust_stock(
    p_product_id UUID, p_delta INTEGER, p_reason TEXT, p_idempotency_key TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_name TEXT; v_before INTEGER; v_after INTEGER; v_reserved INTEGER; v_type TEXT;
BEGIN
    IF NOT public.is_admin() THEN RAISE EXCEPTION 'No autorizado para ajustar inventario.' USING ERRCODE = '42501'; END IF;
    IF p_delta IS NULL OR p_delta = 0 OR NULLIF(trim(p_reason), '') IS NULL
       OR NULLIF(trim(p_idempotency_key), '') IS NULL THEN
        RAISE EXCEPTION 'El ajuste debe tener una cantidad distinta de cero, un motivo y una clave de idempotencia.';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('mvbichota:stock-movement:' || trim(p_idempotency_key), 0));
    IF EXISTS (SELECT 1 FROM public.stock_movements WHERE idempotency_key = p_idempotency_key) THEN
        RETURN jsonb_build_object('success', true, 'already_applied', true);
    END IF;
    SELECT name, COALESCE(stock, 0) INTO v_name, v_before
    FROM public.products WHERE id = p_product_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró el producto.'; END IF;
    SELECT COALESCE(SUM(quantity), 0)::INTEGER INTO v_reserved
    FROM public.stock_reservations WHERE product_id = p_product_id AND status = 'active';
    v_after := v_before + p_delta;
    IF v_after < v_reserved OR v_after < 0 THEN
        RAISE EXCEPTION 'El ajuste dejaría el stock por debajo de las unidades reservadas (%).', v_reserved;
    END IF;
    v_type := CASE WHEN p_delta > 0 THEN 'adjustment_in' ELSE 'adjustment_out' END;
    UPDATE public.products SET stock = v_after, updated_at = now() WHERE id = p_product_id;
    INSERT INTO public.stock_movements(product_id, product_name, movement_type, quantity, stock_before, stock_after,
        reference_type, reference_id, idempotency_key, notes, created_by)
    VALUES (p_product_id, v_name, v_type, ABS(p_delta), v_before, v_after,
        'adjustment', NULL, p_idempotency_key, p_reason, auth.uid());
    RETURN jsonb_build_object('success', true, 'product_id', p_product_id,
        'stock_before', v_before, 'stock_after', v_after);
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_order_reservations_match(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_order_reservations_match(UUID) TO authenticated;

COMMIT;
