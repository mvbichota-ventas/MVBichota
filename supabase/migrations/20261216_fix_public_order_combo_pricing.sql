-- MV Bichota: server-authoritative public order pricing.
-- Replaces only create_public_order(jsonb,jsonb); no table, RLS policy or stock mutation.
CREATE OR REPLACE FUNCTION public.create_public_order(p_order jsonb, p_items jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $function$
DECLARE
    v_order_id uuid;
    v_order_number bigint;
    v_item jsonb;
    v_line jsonb;
    v_offer jsonb;
    v_offer_config jsonb := '{}'::jsonb;
    v_offer_start timestamptz;
    v_offer_end timestamptz;
    v_offer_active boolean := false;
    v_offer_discount numeric := 0;
    v_now timestamptz := now();
    v_item_type text;
    v_product_id_text text;
    v_product_id uuid;
    v_quantity integer;
    v_product public.products%ROWTYPE;
    v_product_name text;
    v_product_image text;
    v_product_unit text;
    v_base_price numeric;
    v_unit_price numeric;
    v_line_total numeric;
    v_line_discount numeric;
    v_items_count integer := 0;
    v_items_saved integer := 0;
    v_billable_count integer := 0;
    v_combo_pending boolean := false;
    v_combo_component_count integer := 0;
    v_combo_subtotal numeric := 0;
    v_subtotal numeric := 0;
    v_discount numeric := 0;
    v_delivery_fee numeric := 0;
    v_service_fee numeric := 0;
    v_surcharge numeric := 0;
    v_total numeric := 0;
    v_lines jsonb := '[]'::jsonb;
    v_server_notes text;
BEGIN
    IF jsonb_typeof(p_order) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Los datos principales del pedido no son válidos.';
    END IF;
    IF NULLIF(trim(p_order->>'customer_name'), '') IS NULL
       OR NULLIF(trim(p_order->>'phone'), '') IS NULL THEN
        RAISE EXCEPTION 'Falta el nombre o teléfono del cliente.';
    END IF;
    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'La lista de artículos no es válida.';
    END IF;
    v_items_count := jsonb_array_length(p_items);
    IF v_items_count = 0 OR v_items_count > 100 THEN
        RAISE EXCEPTION 'La lista debe contener entre 1 y 100 líneas de pedido.';
    END IF;

    SELECT setting_value INTO v_offer_config
      FROM public.store_settings
     WHERE setting_key = 'daily_offers'
     LIMIT 1;

    IF jsonb_typeof(v_offer_config) = 'string' THEN
        BEGIN
            v_offer_config := (v_offer_config #>> '{}')::jsonb;
        EXCEPTION WHEN OTHERS THEN
            v_offer_config := '{}'::jsonb;
        END;
    END IF;

    IF jsonb_typeof(v_offer_config) = 'object'
       AND v_offer_config->>'active' = 'true' THEN
        BEGIN
            v_offer_start := NULLIF(v_offer_config->>'startsAt', '')::timestamptz;
            v_offer_end := NULLIF(v_offer_config->>'endsAt', '')::timestamptz;
            IF v_offer_end IS NULL
               AND v_offer_start IS NOT NULL
               AND COALESCE(v_offer_config->>'durationHours', '') ~ '^[0-9]+([.][0-9]+)?$' THEN
                v_offer_end := v_offer_start
                    + make_interval(secs => (v_offer_config->>'durationHours')::double precision * 3600);
            END IF;
            v_offer_active := v_offer_start IS NOT NULL
                AND v_offer_end IS NOT NULL
                AND v_offer_start <= v_now
                AND v_offer_end > v_now;
        EXCEPTION WHEN OTHERS THEN
            v_offer_active := false;
            v_offer_start := NULL;
            v_offer_end := NULL;
        END;
    END IF;

    FOR v_item IN
        SELECT value
          FROM jsonb_array_elements(p_items) WITH ORDINALITY AS item(value, position)
         ORDER BY position
    LOOP
        v_item_type := lower(COALESCE(NULLIF(trim(v_item->>'item_type'), ''), 'product'));
        IF v_item_type NOT IN ('product', 'combo', 'combo_item') THEN
            RAISE EXCEPTION 'Tipo de artículo no permitido: %.', v_item_type;
        END IF;
        IF COALESCE(v_item->>'quantity', '') !~ '^[0-9]+$' THEN
            RAISE EXCEPTION 'La cantidad de un artículo no es válida.';
        END IF;
        v_quantity := (v_item->>'quantity')::integer;
        IF v_quantity < 1 OR v_quantity > 99 THEN
            RAISE EXCEPTION 'La cantidad debe estar entre 1 y 99.';
        END IF;

        IF v_item_type = 'combo' THEN
            IF v_combo_pending AND v_combo_component_count = 0 THEN
                RAISE EXCEPTION 'Un combo debe contener al menos un componente.';
            END IF;
            IF v_combo_pending AND v_combo_subtotal >= 100 THEN
                v_discount := v_discount + round(v_combo_subtotal * 0.05, 2);
            END IF;
            IF v_quantity <> 1 OR NULLIF(trim(v_item->>'product_name'), '') IS NULL THEN
                RAISE EXCEPTION 'La línea informativa del combo no es válida.';
            END IF;
            v_combo_pending := true;
            v_combo_component_count := 0;
            v_combo_subtotal := 0;
            v_lines := v_lines || jsonb_build_array(jsonb_build_object(
                'product_id', NULL, 'product_name', trim(v_item->>'product_name'),
                'product_image', NULL, 'quantity', 1, 'unit_price', 0,
                'line_total', 0, 'item_type', 'combo', 'unit', NULL
            ));
            CONTINUE;
        END IF;

        IF v_item_type = 'combo_item' AND NOT v_combo_pending THEN
            RAISE EXCEPTION 'Se recibió un componente de combo sin una línea de combo previa.';
        END IF;
        IF v_item_type = 'product' AND v_combo_pending THEN
            IF v_combo_component_count = 0 THEN
                RAISE EXCEPTION 'Un combo debe contener al menos un componente.';
            END IF;
            IF v_combo_subtotal >= 100 THEN
                v_discount := v_discount + round(v_combo_subtotal * 0.05, 2);
            END IF;
            v_combo_pending := false;
            v_combo_component_count := 0;
            v_combo_subtotal := 0;
        END IF;

        v_product_id_text := NULLIF(trim(v_item->>'product_id'), '');
        IF v_product_id_text IS NULL
           OR v_product_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            RAISE EXCEPTION 'Un artículo no contiene un identificador UUID válido de Supabase.';
        END IF;
        v_product_id := v_product_id_text::uuid;

        SELECT p.* INTO v_product
          FROM public.products AS p
         WHERE p.id = v_product_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Uno de los productos ya no existe en el catálogo.';
        END IF;
        IF v_product.active IS DISTINCT FROM true
           OR v_product.is_available IS DISTINCT FROM true
           OR COALESCE(v_product.stock, 0) <= 0 THEN
            RAISE EXCEPTION 'El producto "%" ya no está disponible.', v_product.name;
        END IF;

        IF v_product.sale_price IS NOT NULL
           AND v_product.sale_price > 0
           AND v_product.sale_price < v_product.price THEN
            v_base_price := v_product.sale_price;
        ELSE
            v_base_price := v_product.price;
        END IF;
        IF v_base_price IS NULL OR v_base_price < 0 THEN
            RAISE EXCEPTION 'El precio actual del producto "%" no es válido.', v_product.name;
        END IF;

        v_offer_discount := 0;
        IF v_offer_active AND jsonb_typeof(v_offer_config->'products') = 'array' THEN
            FOR v_offer IN
                SELECT value FROM jsonb_array_elements(v_offer_config->'products') AS offer(value)
            LOOP
                IF COALESCE(v_offer->>'productId', v_offer->>'product_id', v_offer->>'id', '') = v_product_id::text THEN
                    IF COALESCE(v_offer->>'discount', '') ~ '^[0-9]+([.][0-9]+)?$' THEN
                        v_offer_discount := (v_offer->>'discount')::numeric;
                    END IF;
                    EXIT;
                END IF;
            END LOOP;
        END IF;
        IF v_offer_discount <= 0 OR v_offer_discount > 90 THEN
            v_offer_discount := 0;
        END IF;

        v_unit_price := round(v_base_price * (1 - v_offer_discount / 100), 2);
        v_line_total := round(v_unit_price * v_quantity, 2);
        v_line_discount := round((v_base_price - v_unit_price) * v_quantity, 2);
        v_subtotal := v_subtotal + round(v_base_price * v_quantity, 2);
        v_discount := v_discount + v_line_discount;
        v_billable_count := v_billable_count + 1;

        v_product_name := CASE WHEN v_item_type = 'combo_item'
            THEN '↳ ' || v_product.name ELSE v_product.name END;
        v_product_image := v_product.image_url;
        v_product_unit := COALESCE(NULLIF(v_product.unit, ''), 'unidad');
        v_lines := v_lines || jsonb_build_array(jsonb_build_object(
            'product_id', v_product_id, 'product_name', v_product_name,
            'product_image', v_product_image, 'quantity', v_quantity,
            'unit_price', v_unit_price, 'line_total', v_line_total,
            'item_type', v_item_type, 'unit', v_product_unit
        ));
        IF v_item_type = 'combo_item' THEN
            v_combo_component_count := v_combo_component_count + 1;
            v_combo_subtotal := v_combo_subtotal + round(v_base_price * v_quantity, 2);
        END IF;
    END LOOP;

    IF v_combo_pending AND v_combo_component_count = 0 THEN
        RAISE EXCEPTION 'Un combo debe contener al menos un componente.';
    END IF;
    IF v_combo_pending AND v_combo_subtotal >= 100 THEN
        v_discount := v_discount + round(v_combo_subtotal * 0.05, 2);
    END IF;
    IF v_billable_count = 0 THEN
        RAISE EXCEPTION 'El pedido no contiene productos facturables.';
    END IF;

    v_subtotal := round(v_subtotal, 2);
    v_discount := round(v_discount, 2);
    v_delivery_fee := 0;
    v_service_fee := 5.00;
    v_surcharge := 0;
    v_total := round(v_subtotal - v_discount + v_delivery_fee + v_service_fee + v_surcharge, 2);

    v_server_notes := concat_ws(E'\n',
        NULLIF(trim(p_order->>'notes'), ''),
        '--- CÁLCULO VALIDADO POR SUPABASE ---',
        'Subtotal de mercancía: $' || to_char(v_subtotal, 'FM999999990.00'),
        'Descuentos (ofertas y combos): -
        'Entrega: $' || to_char(v_delivery_fee, 'FM999999990.00'),
        'Cargo por servicio: $' || to_char(v_service_fee, 'FM999999990.00'),
        'Recargo de pago: $' || to_char(v_surcharge, 'FM999999990.00'),
        'Total validado: $' || to_char(v_total, 'FM999999990.00')
    );

    INSERT INTO public.orders (
        customer_name, phone, email, address, notes, subtotal, total, status
    )
    VALUES (
        trim(p_order->>'customer_name'), trim(p_order->>'phone'),
        NULLIF(trim(p_order->>'email'), ''), NULLIF(trim(p_order->>'address'), ''),
        v_server_notes, v_subtotal, v_total, 'pending'
    )
    RETURNING id, order_number INTO v_order_id, v_order_number;

    FOR v_line IN SELECT value FROM jsonb_array_elements(v_lines)
    LOOP
        INSERT INTO public.order_items (
            order_id, product_id, product_name, product_image,
            quantity, unit_price, total, line_total, item_type
        )
        VALUES (
            v_order_id, NULLIF(v_line->>'product_id', '')::uuid,
            v_line->>'product_name', NULLIF(v_line->>'product_image', ''),
            (v_line->>'quantity')::integer, (v_line->>'unit_price')::numeric,
            (v_line->>'line_total')::numeric, (v_line->>'line_total')::numeric,
            v_line->>'item_type'
        );
        v_items_saved := v_items_saved + 1;
    END LOOP;

    RETURN jsonb_build_object(
        'success', true, 'order_id', v_order_id, 'order_number', v_order_number,
        'items_saved', v_items_saved, 'items', v_lines,
        'subtotal', v_subtotal, 'discount', v_discount,
        'delivery_fee', v_delivery_fee, 'service_fee', v_service_fee,
        'surcharge', v_surcharge, 'total', v_total
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_public_order(jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_order(jsonb, jsonb)
    TO anon, authenticated, service_role;
 || to_char(v_discount, 'FM999999990.00'),
        'Entrega: $' || to_char(v_delivery_fee, 'FM999999990.00'),
        'Cargo por servicio: $' || to_char(v_service_fee, 'FM999999990.00'),
        'Recargo de pago: $' || to_char(v_surcharge, 'FM999999990.00'),
        'Total validado: $' || to_char(v_total, 'FM999999990.00')
    );

    INSERT INTO public.orders (
        customer_name, phone, email, address, notes, subtotal, total, status
    )
    VALUES (
        trim(p_order->>'customer_name'), trim(p_order->>'phone'),
        NULLIF(trim(p_order->>'email'), ''), NULLIF(trim(p_order->>'address'), ''),
        v_server_notes, v_subtotal, v_total, 'pending'
    )
    RETURNING id, order_number INTO v_order_id, v_order_number;

    FOR v_line IN SELECT value FROM jsonb_array_elements(v_lines)
    LOOP
        INSERT INTO public.order_items (
            order_id, product_id, product_name, product_image,
            quantity, unit_price, total, line_total, item_type
        )
        VALUES (
            v_order_id, NULLIF(v_line->>'product_id', '')::uuid,
            v_line->>'product_name', NULLIF(v_line->>'product_image', ''),
            (v_line->>'quantity')::integer, (v_line->>'unit_price')::numeric,
            (v_line->>'line_total')::numeric, (v_line->>'line_total')::numeric,
            v_line->>'item_type'
        );
        v_items_saved := v_items_saved + 1;
    END LOOP;

    RETURN jsonb_build_object(
        'success', true, 'order_id', v_order_id, 'order_number', v_order_number,
        'items_saved', v_items_saved, 'items', v_lines,
        'subtotal', v_subtotal, 'discount', v_discount,
        'delivery_fee', v_delivery_fee, 'service_fee', v_service_fee,
        'surcharge', v_surcharge, 'total', v_total
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_public_order(jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_order(jsonb, jsonb)
    TO anon, authenticated, service_role;
