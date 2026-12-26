-- MV Bichota: product presentations (variants) with independent price and stock.
-- Additive migration. No existing product, price, stock or order rows are rewritten.
-- Apply only after reviewing the companion application changes in this Pull Request.

CREATE TABLE IF NOT EXISTS public.product_variants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
    unit text NOT NULL DEFAULT 'unidad' CHECK (length(btrim(unit)) BETWEEN 1 AND 40),
    sku text CHECK (sku IS NULL OR length(btrim(sku)) BETWEEN 1 AND 80),
    price numeric(12,2) NOT NULL CHECK (price >= 0),
    price_cup numeric(12,2) CHECK (price_cup IS NULL OR price_cup >= 0),
    sale_price numeric(12,2),
    stock integer NOT NULL DEFAULT 0 CHECK (stock >= 0),
    active boolean NOT NULL DEFAULT true,
    is_available boolean NOT NULL DEFAULT true,
    sort_order integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT product_variants_sale_price_check
      CHECK (sale_price IS NULL OR (sale_price > 0 AND sale_price < price))
);

CREATE INDEX IF NOT EXISTS idx_product_variants_product_active_sort
    ON public.product_variants(product_id, active, sort_order);

CREATE UNIQUE INDEX IF NOT EXISTS uq_product_variants_name_per_product
    ON public.product_variants(product_id, lower(name))
    WHERE active IS TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_product_variants_sku
    ON public.product_variants(lower(btrim(sku)))
    WHERE active IS TRUE AND sku IS NOT NULL AND btrim(sku) <> '';

COMMENT ON TABLE public.product_variants IS
    'Presentaciones comerciales de un producto; cada fila tiene precio y stock independientes.';
COMMENT ON COLUMN public.product_variants.stock IS
    'Cantidad de paquetes/presentaciones disponibles, no el contenido interno de cada paquete.';

ALTER TABLE public.product_variants ENABLE ROW LEVEL SECURITY;

-- Public catalog can read commercial fields only; SKU stays out of the anonymous API.
REVOKE ALL ON TABLE public.product_variants FROM PUBLIC, anon, authenticated;
GRANT SELECT (
    id, product_id, name, unit, price, price_cup, sale_price,
    stock, active, is_available, sort_order
) ON public.product_variants TO anon, authenticated;

DROP POLICY IF EXISTS "Public sees active product variants" ON public.product_variants;
CREATE POLICY "Public sees active product variants"
ON public.product_variants
FOR SELECT
TO anon, authenticated
USING (
    active IS TRUE
    AND EXISTS (
        SELECT 1
        FROM public.products AS p
        WHERE p.id = product_id
          AND p.active IS TRUE
    )
);

DROP POLICY IF EXISTS "Admin manages product variants" ON public.product_variants;
CREATE POLICY "Admin manages product variants"
ON public.product_variants
FOR ALL
TO authenticated
USING (public.is_admin())
WITH CHECK (public.is_admin());

ALTER TABLE public.order_items
    ADD COLUMN IF NOT EXISTS variant_id uuid,
    ADD COLUMN IF NOT EXISTS variant_name text,
    ADD COLUMN IF NOT EXISTS unit text;

DO $migration$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'order_items_variant_id_fkey'
          AND conrelid = 'public.order_items'::regclass
    ) THEN
        ALTER TABLE public.order_items
            ADD CONSTRAINT order_items_variant_id_fkey
            FOREIGN KEY (variant_id)
            REFERENCES public.product_variants(id)
            ON DELETE SET NULL;
    END IF;
END;
$migration$;

CREATE INDEX IF NOT EXISTS idx_order_items_variant_id
    ON public.order_items(variant_id)
    WHERE variant_id IS NOT NULL;

-- Preserve the live server-authoritative order function and extend only
-- product-line validation/pricing with the selected product_variant.
-- Admin-only read path for internal SKU values. Public catalog roles receive
-- column-level SELECT grants that intentionally exclude sku.
CREATE OR REPLACE FUNCTION public.get_admin_product_variants(p_product_id uuid)
RETURNS SETOF public.product_variants
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $function$
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'No tienes permisos para consultar los SKU internos.'
            USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT pv.*
      FROM public.product_variants AS pv
     WHERE pv.product_id = p_product_id
     ORDER BY pv.sort_order, pv.created_at;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_admin_product_variants(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_product_variants(uuid) TO authenticated;

-- Save all presentations for one product in a single transaction.
-- Explicit admin check; the browser cannot write variant rows directly.
CREATE OR REPLACE FUNCTION public.save_product_variants(
    p_product_id uuid,
    p_variants jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $function$
DECLARE
    v_product public.products%ROWTYPE;
    v_variant_count integer := 0;
    v_active_count integer := 0;
    v_stock integer := 0;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'No tienes permisos para modificar presentaciones.'
            USING ERRCODE = '42501';
    END IF;

    IF p_product_id IS NULL THEN
        RAISE EXCEPTION 'El producto no tiene un identificador válido.';
    END IF;

    IF jsonb_typeof(p_variants) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'La lista de presentaciones no es válida.';
    END IF;

    v_variant_count := jsonb_array_length(p_variants);
    IF v_variant_count > 50 THEN
        RAISE EXCEPTION 'Un producto no puede tener más de 50 presentaciones.';
    END IF;

    SELECT p.*
      INTO v_product
      FROM public.products AS p
     WHERE p.id = p_product_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'El producto que intentas modificar ya no existe.';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM jsonb_to_recordset(p_variants) AS v(id uuid)
         WHERE v.id IS NOT NULL
           AND NOT EXISTS (
               SELECT 1
                 FROM public.product_variants AS pv
                WHERE pv.id = v.id
                  AND pv.product_id = p_product_id
           )
    ) THEN
        RAISE EXCEPTION 'Una presentación pertenece a otro producto o ya no existe.';
    END IF;

    IF EXISTS (
        SELECT v.id
          FROM jsonb_to_recordset(p_variants) AS v(id uuid)
         WHERE v.id IS NOT NULL
         GROUP BY v.id
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'La lista contiene identificadores de presentación repetidos.';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM jsonb_to_recordset(p_variants) AS v(
              name text,
              unit text,
              sku text,
              price numeric,
              price_cup numeric,
              sale_price numeric,
              stock integer,
              active boolean,
              is_available boolean,
              sort_order integer
          )
         WHERE NULLIF(btrim(v.name), '') IS NULL
            OR length(btrim(v.name)) > 80
            OR NULLIF(btrim(v.unit), '') IS NULL
            OR length(btrim(v.unit)) > 40
            OR (v.sku IS NOT NULL AND length(btrim(v.sku)) > 80)
            OR v.price IS NULL
            OR v.price < 0
            OR (v.price_cup IS NOT NULL AND v.price_cup < 0)
            OR (v.sale_price IS NOT NULL AND
                (v.sale_price <= 0 OR v.sale_price >= v.price))
            OR v.stock IS NULL
            OR v.stock < 0
            OR v.active IS NULL
            OR v.is_available IS NULL
            OR v.sort_order IS NULL
    ) THEN
        RAISE EXCEPTION 'Una presentación contiene valores no válidos.';
    END IF;

    IF EXISTS (
        SELECT lower(btrim(v.name))
          FROM jsonb_to_recordset(p_variants) AS v(name text, active boolean)
         WHERE v.active IS TRUE
         GROUP BY lower(btrim(v.name))
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'No puede haber dos presentaciones con el mismo nombre.';
    END IF;

    IF EXISTS (
        SELECT lower(btrim(v.sku))
          FROM jsonb_to_recordset(p_variants) AS v(sku text, active boolean)
         WHERE v.active IS TRUE
           AND NULLIF(btrim(v.sku), '') IS NOT NULL
         GROUP BY lower(btrim(v.sku))
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'No puede repetirse el SKU entre presentaciones del mismo producto.';
    END IF;

    IF v_variant_count > 0 AND NOT EXISTS (
        SELECT 1
          FROM jsonb_to_recordset(p_variants) AS v(active boolean)
         WHERE v.active IS TRUE
    ) THEN
        RAISE EXCEPTION 'Activa al menos una presentación o deshabilita la función de presentaciones.';
    END IF;

    -- Everything below is one transaction. A failed insert/upsert restores
    -- the previous active presentations instead of leaving them disabled.
    UPDATE public.product_variants
       SET active = false,
           is_available = false,
           updated_at = now()
     WHERE product_id = p_product_id;

    INSERT INTO public.product_variants (
        id, product_id, name, unit, sku, price, price_cup, sale_price,
        stock, active, is_available, sort_order, updated_at
    )
    SELECT
        COALESCE(v.id, gen_random_uuid()),
        p_product_id,
        btrim(v.name),
        btrim(v.unit),
        NULLIF(btrim(v.sku), ''),
        v.price,
        v.price_cup,
        v.sale_price,
        v.stock,
        v.active,
        v.is_available,
        v.sort_order,
        now()
    FROM jsonb_to_recordset(p_variants) AS v(
        id uuid,
        name text,
        unit text,
        sku text,
        price numeric,
        price_cup numeric,
        sale_price numeric,
        stock integer,
        active boolean,
        is_available boolean,
        sort_order integer
    )
    ON CONFLICT (id) DO UPDATE
       SET name = EXCLUDED.name,
           unit = EXCLUDED.unit,
           sku = EXCLUDED.sku,
           price = EXCLUDED.price,
           price_cup = EXCLUDED.price_cup,
           sale_price = EXCLUDED.sale_price,
           stock = EXCLUDED.stock,
           active = EXCLUDED.active,
           is_available = EXCLUDED.is_available,
           sort_order = EXCLUDED.sort_order,
           updated_at = now();

    IF v_variant_count > 0 THEN
        SELECT
            count(*) FILTER (WHERE pv.active IS TRUE),
            COALESCE(sum(pv.stock) FILTER (WHERE pv.active IS TRUE), 0)::integer
          INTO v_active_count, v_stock
          FROM public.product_variants AS pv
         WHERE pv.product_id = p_product_id;

        UPDATE public.products AS p
           SET price = COALESCE((
                   SELECT min(pv.price)
                     FROM public.product_variants AS pv
                    WHERE pv.product_id = p_product_id
                      AND pv.active IS TRUE
               ), p.price),
               sale_price = NULL,
               unit = COALESCE((
                   SELECT pv.unit
                     FROM public.product_variants AS pv
                    WHERE pv.product_id = p_product_id
                      AND pv.active IS TRUE
                    ORDER BY pv.sort_order, pv.created_at
                    LIMIT 1
               ), p.unit),
               stock = v_stock,
               is_available = EXISTS (
                   SELECT 1
                     FROM public.product_variants AS pv
                    WHERE pv.product_id = p_product_id
                      AND pv.active IS TRUE
                      AND pv.is_available IS TRUE
                      AND pv.stock > 0
               ),
               allow_in_combo = false
         WHERE p.id = p_product_id;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'product_id', p_product_id,
        'variant_count', v_variant_count,
        'active_variant_count', v_active_count,
        'stock_total', v_stock
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.save_product_variants(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_product_variants(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_public_order(p_order jsonb, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
    v_order_id uuid;
    v_order_number bigint;

    v_item jsonb;
    v_line jsonb;
    v_offer jsonb;

    v_offer_config jsonb := '{}'::jsonb;
    v_requested_stock jsonb := '{}'::jsonb;
    v_combo_product_ids jsonb := '{}'::jsonb;
    v_lines jsonb := '[]'::jsonb;

    v_offer_start timestamptz;
    v_offer_end timestamptz;
    v_offer_active boolean := false;
    v_offer_discount numeric := 0;

    v_item_type text;
    v_product_id_text text;
    v_product_id uuid;
    v_variant_id_text text;
    v_variant_id uuid;
    v_variant public.product_variants%ROWTYPE;
    v_variant_name text;
    v_quantity integer;

    v_product public.products%ROWTYPE;

    v_product_image text;
    v_product_unit text;

    v_base_price numeric;
    v_unit_price numeric;
    v_line_total numeric;
    v_line_discount numeric;

    v_stock_key text;
    v_requested_quantity integer;

    v_items_count integer := 0;
    v_items_saved integer := 0;
    v_billable_count integer := 0;

    v_combo_pending boolean := false;
    v_combo_component_count integer := 0;

    v_subtotal numeric := 0;
    v_discount numeric := 0;
    v_delivery_fee numeric := 0;
    v_service_fee numeric := 0;
    v_surcharge numeric := 0;
    v_total numeric := 0;

    v_now timestamptz := now();

BEGIN
    -- 1. Validar los datos principales del pedido.

    IF jsonb_typeof(p_order) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Los datos del pedido no son validos.';
    END IF;

    IF NULLIF(trim(p_order->>'customer_name'), '') IS NULL
       OR NULLIF(trim(p_order->>'phone'), '') IS NULL THEN
        RAISE EXCEPTION 'Falta el nombre o telefono del cliente.';
    END IF;

    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'La lista de articulos no es valida.';
    END IF;

    v_items_count := jsonb_array_length(p_items);

    IF v_items_count < 1 OR v_items_count > 100 THEN
        RAISE EXCEPTION
            'El pedido debe contener entre 1 y 100 lineas.';
    END IF;

    -- 2. Primera pasada: validar articulos y acumular
    -- cantidades repetidas del mismo producto.

    FOR v_item IN
        SELECT x.value
        FROM jsonb_array_elements(p_items)
             WITH ORDINALITY AS x(value, position)
        ORDER BY x.position
    LOOP
        IF jsonb_typeof(v_item) IS DISTINCT FROM 'object' THEN
            RAISE EXCEPTION 'Una linea del pedido no es valida.';
        END IF;

        v_item_type := lower(
            COALESCE(
                NULLIF(trim(v_item->>'item_type'), ''),
                'product'
            )
        );

        IF v_item_type NOT IN ('product', 'combo', 'combo_item') THEN
            RAISE EXCEPTION 'Tipo de articulo no permitido.';
        END IF;

        IF COALESCE(v_item->>'quantity', '') !~ '^[0-9]+$' THEN
            RAISE EXCEPTION 'La cantidad de un articulo no es valida.';
        END IF;

        v_quantity := (v_item->>'quantity')::integer;

        IF v_quantity < 1 OR v_quantity > 99 THEN
            RAISE EXCEPTION
                'La cantidad debe estar entre 1 y 99.';
        END IF;

        -- La linea principal del combo es informativa.
        IF v_item_type = 'combo' THEN
            IF v_quantity <> 1
               OR NULLIF(trim(v_item->>'product_name'), '') IS NULL
            THEN
                RAISE EXCEPTION 'La linea principal del combo no es valida.';
            END IF;

            CONTINUE;
        END IF;

        v_product_id_text :=
            NULLIF(trim(v_item->>'product_id'), '');

        IF v_product_id_text IS NULL
           OR v_product_id_text !~*
           '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN
            RAISE EXCEPTION
                'Un producto no tiene un UUID valido de Supabase.';
        END IF;

        v_product_id := v_product_id_text::uuid;
        v_variant_id_text := NULLIF(trim(v_item->>'variant_id'), '');

        IF v_variant_id_text IS NULL THEN
            v_stock_key := 'p:' || lower(v_product_id_text);
        ELSE
            IF v_variant_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
                RAISE EXCEPTION 'La presentación seleccionada no tiene un UUID válido.';
            END IF;
            v_stock_key := 'v:' || lower(v_variant_id_text);
        END IF;

        v_requested_quantity :=
            COALESCE(
                (v_requested_stock->>v_stock_key)::integer,
                0
            ) + v_quantity;

        v_requested_stock := jsonb_set(
            v_requested_stock,
            ARRAY[v_stock_key],
            to_jsonb(v_requested_quantity),
            true
        );

        IF v_item_type = 'combo_item' THEN
            v_combo_product_ids := jsonb_set(
                v_combo_product_ids,
                ARRAY[lower(v_product_id_text)],
                'true'::jsonb,
                true
            );
        END IF;
    END LOOP;

    -- 3. Comprobar disponibilidad y existencias por producto o presentación.
    -- FOR SHARE protege las filas durante esta validación; no reserva ni descuenta stock.

    FOR v_stock_key, v_requested_quantity IN
        SELECT x.key, x.value::text::integer
        FROM jsonb_each(v_requested_stock) AS x
    LOOP
        IF left(v_stock_key, 2) = 'v:' THEN
            v_variant_id := substring(v_stock_key FROM 3)::uuid;

            -- Lock in the same order as save_product_variants:
            -- parent product first, then its presentation, to avoid deadlocks.
            SELECT pv.product_id
            INTO v_product_id
            FROM public.product_variants AS pv
            WHERE pv.id = v_variant_id;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'Una de las presentaciones ya no existe.';
            END IF;

            SELECT p.*
            INTO v_product
            FROM public.products AS p
            WHERE p.id = v_product_id
            FOR SHARE;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'El producto de una presentación ya no existe.';
            END IF;

            SELECT pv.*
            INTO v_variant
            FROM public.product_variants AS pv
            WHERE pv.id = v_variant_id
              AND pv.product_id = v_product.id
            FOR SHARE;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'La presentación seleccionada cambió o ya no existe.';
            END IF;

            IF v_product.active IS DISTINCT FROM true
               OR v_product.is_available IS DISTINCT FROM true
               OR v_variant.active IS DISTINCT FROM true
               OR v_variant.is_available IS DISTINCT FROM true
               OR COALESCE(v_variant.stock, 0) < v_requested_quantity
            THEN
                RAISE EXCEPTION
                    'La presentación "%" del producto "%" no tiene existencias suficientes.',
                    v_variant.name, v_product.name;
            END IF;
        ELSE
            v_product_id := substring(v_stock_key FROM 3)::uuid;

            SELECT p.*
            INTO v_product
            FROM public.products AS p
            WHERE p.id = v_product_id
            FOR SHARE;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'Uno de los productos ya no existe.';
            END IF;

            IF v_product.active IS DISTINCT FROM true
               OR v_product.is_available IS DISTINCT FROM true
               OR COALESCE(v_product.stock, 0) < v_requested_quantity
            THEN
                RAISE EXCEPTION
                    'El producto "%" no tiene disponibilidad suficiente.',
                    v_product.name;
            END IF;
        END IF;

        IF COALESCE(
            (v_combo_product_ids->>(v_product.id::text))::boolean,
            false
        ) AND v_product.allow_in_combo IS FALSE THEN
            RAISE EXCEPTION
                'El producto "%" no esta permitido en combos.',
                v_product.name;
        END IF;
    END LOOP;

    -- 4. Leer configuracion de ofertas.

    SELECT setting_value
    INTO v_offer_config
    FROM public.store_settings
    WHERE setting_key = 'daily_offers'
    LIMIT 1;

    IF v_offer_config IS NULL THEN
        v_offer_config := '{}'::jsonb;
    END IF;

    -- Compatibilidad por si la configuracion estuviera guardada
    -- como texto JSON en lugar de objeto JSON.

    IF jsonb_typeof(v_offer_config) = 'string' THEN
        BEGIN
            v_offer_config := (v_offer_config #>> '{}')::jsonb;
        EXCEPTION WHEN OTHERS THEN
            v_offer_config := '{}'::jsonb;
        END;
    END IF;

    IF jsonb_typeof(v_offer_config) = 'object'
       AND v_offer_config->>'active' = 'true'
    THEN
        BEGIN
            v_offer_start :=
                NULLIF(v_offer_config->>'startsAt', '')::timestamptz;

            v_offer_end :=
                NULLIF(v_offer_config->>'endsAt', '')::timestamptz;

            IF v_offer_end IS NULL
               AND v_offer_start IS NOT NULL
               AND COALESCE(
                   v_offer_config->>'durationHours',
                   ''
               ) ~ '^[0-9]+([.][0-9]+)?$'
            THEN
                v_offer_end := v_offer_start
                    + make_interval(
                        secs =>
                        (v_offer_config->>'durationHours')::double precision
                        * 3600
                    );
            END IF;

            v_offer_active :=
                v_offer_start IS NOT NULL
                AND v_offer_end IS NOT NULL
                AND v_offer_start <= v_now
                AND v_offer_end > v_now;

        EXCEPTION WHEN OTHERS THEN
            v_offer_active := false;
            v_offer_start := NULL;
            v_offer_end := NULL;
        END;
    END IF;

    -- 5. Segunda pasada: calcular y construir las lineas
    -- respetando exactamente el orden recibido del checkout.

    FOR v_item IN
        SELECT x.value
        FROM jsonb_array_elements(p_items)
             WITH ORDINALITY AS x(value, position)
        ORDER BY x.position
    LOOP
        v_item_type := lower(
            COALESCE(
                NULLIF(trim(v_item->>'item_type'), ''),
                'product'
            )
        );

        v_quantity := (v_item->>'quantity')::integer;

        -- Linea principal del combo.
        IF v_item_type = 'combo' THEN
            IF v_combo_pending AND v_combo_component_count = 0 THEN
                RAISE EXCEPTION
                    'El combo anterior no tiene componentes.';
            END IF;

            v_combo_pending := true;
            v_combo_component_count := 0;

            v_lines := v_lines || jsonb_build_array(
                jsonb_build_object(
                    'product_id', NULL,
                    'product_name', trim(v_item->>'product_name'),
                    'product_image', NULL,
                    'quantity', 1,
                    'unit_price', 0,
                    'line_total', 0,
                    'item_type', 'combo',
                    'unit', NULL
                )
            );

            CONTINUE;
        END IF;

        IF v_item_type = 'combo_item' AND NOT v_combo_pending THEN
            RAISE EXCEPTION
                'Se recibio un componente sin una linea de combo previa.';
        END IF;

        IF v_item_type = 'product' AND v_combo_pending THEN
            IF v_combo_component_count = 0 THEN
                RAISE EXCEPTION 'El combo no contiene componentes.';
            END IF;

            v_combo_pending := false;
            v_combo_component_count := 0;
        END IF;

        v_product_id := (v_item->>'product_id')::uuid;
        v_variant_id_text := NULLIF(trim(v_item->>'variant_id'), '');
        v_variant_id := NULL;
        v_variant_name := NULL;

        SELECT p.*
        INTO v_product
        FROM public.products AS p
        WHERE p.id = v_product_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Uno de los productos ya no existe.';
        END IF;

        IF v_variant_id_text IS NOT NULL THEN
            IF v_variant_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
                RAISE EXCEPTION 'La presentación seleccionada no tiene un UUID válido.';
            END IF;
            v_variant_id := v_variant_id_text::uuid;

            SELECT pv.*
            INTO v_variant
            FROM public.product_variants AS pv
            WHERE pv.id = v_variant_id
              AND pv.product_id = v_product_id
              AND pv.active IS TRUE
              AND pv.is_available IS TRUE
            FOR SHARE;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'La presentación seleccionada ya no está disponible.';
            END IF;
            IF COALESCE(v_variant.stock, 0) < v_quantity THEN
                RAISE EXCEPTION 'No hay existencias suficientes de la presentación "%".', v_variant.name;
            END IF;

            v_variant_name := v_variant.name;
            IF v_variant.sale_price IS NOT NULL
               AND v_variant.sale_price > 0
               AND v_variant.sale_price < v_variant.price
            THEN
                v_base_price := v_variant.sale_price;
            ELSE
                v_base_price := v_variant.price;
            END IF;
        ELSE
            IF EXISTS (
                SELECT 1
                FROM public.product_variants AS pv
                WHERE pv.product_id = v_product_id
                  AND pv.active IS TRUE
            ) THEN
                RAISE EXCEPTION 'Selecciona una presentación para el producto "%".', v_product.name;
            END IF;

            IF v_product.sale_price IS NOT NULL
               AND v_product.sale_price > 0
               AND v_product.sale_price < v_product.price
            THEN
                v_base_price := v_product.sale_price;
            ELSE
                v_base_price := v_product.price;
            END IF;
        END IF;

        IF v_base_price IS NULL OR v_base_price < 0 THEN
            RAISE EXCEPTION
                'El precio del producto "%" no es valido.',
                v_product.name;
        END IF;

        -- Buscar el descuento configurado para este producto.

        v_offer_discount := 0;

        IF v_offer_active
           AND jsonb_typeof(v_offer_config->'products') = 'array'
        THEN
            FOR v_offer IN
                SELECT x.value
                FROM jsonb_array_elements(
                    v_offer_config->'products'
                ) AS x(value)
            LOOP
                IF COALESCE(
                    v_offer->>'productId',
                    v_offer->>'product_id',
                    v_offer->>'id',
                    ''
                ) = v_product_id::text
                THEN
                    IF COALESCE(
                        v_offer->>'discount',
                        ''
                    ) ~ '^[0-9]+([.][0-9]+)?$'
                    THEN
                        v_offer_discount :=
                            (v_offer->>'discount')::numeric;
                    END IF;

                    EXIT;
                END IF;
            END LOOP;
        END IF;

        IF v_offer_discount <= 0 OR v_offer_discount > 90 THEN
            v_offer_discount := 0;
        END IF;

        -- El porcentaje se aplica sobre el precio base vigente.
        -- Sin oferta vigente, se conserva el precio base.

        v_unit_price := round(
            v_base_price * (1 - v_offer_discount / 100),
            2
        );

        v_line_total := round(
            v_unit_price * v_quantity,
            2
        );

        v_line_discount := round(
            (v_base_price - v_unit_price) * v_quantity,
            2
        );

        v_subtotal := v_subtotal
            + round(v_base_price * v_quantity, 2);

        v_discount := v_discount + v_line_discount;
        v_billable_count := v_billable_count + 1;

        -- Imagen principal; si falta, usar la primera imagen
        -- de products.images cuando sea una cadena.

        v_product_image := COALESCE(
            v_product.image_url,
            CASE
                WHEN jsonb_typeof(v_product.images) = 'array'
                 AND jsonb_typeof(v_product.images->0) = 'string'
                THEN v_product.images->>0
                ELSE NULL
            END
        );

        v_product_unit := CASE
            WHEN v_variant_id IS NOT NULL THEN COALESCE(NULLIF(v_variant.unit, ''), NULLIF(v_product.unit, ''), 'unidad')
            ELSE COALESCE(NULLIF(v_product.unit, ''), 'unidad')
        END;

        -- No añadir flechas al nombre:
        -- admin.js ya añade su propia flecha a combo_item.

        v_lines := v_lines || jsonb_build_array(
            jsonb_build_object(
                'product_id', v_product_id,
                'product_name', v_product.name,
                'product_image', v_product_image,
                'variant_id', v_variant_id,
                'variant_name', v_variant_name,
                'quantity', v_quantity,
                'unit_price', v_unit_price,
                'line_total', v_line_total,
                'item_type', v_item_type,
                'unit', v_product_unit
            )
        );

        IF v_item_type = 'combo_item' THEN
            v_combo_component_count :=
                v_combo_component_count + 1;
        END IF;
    END LOOP;

    IF v_combo_pending AND v_combo_component_count = 0 THEN
        RAISE EXCEPTION 'El combo no contiene componentes.';
    END IF;

    IF v_billable_count = 0 THEN
        RAISE EXCEPTION
            'El pedido no contiene productos facturables.';
    END IF;

    -- 6. Reglas comerciales acordadas.

    v_subtotal := round(v_subtotal, 2);
    v_discount := round(v_discount, 2);

    v_delivery_fee := 0;
    v_service_fee := 5.00;
    v_surcharge := 0;

    v_total := round(
        v_subtotal
        - v_discount
        + v_delivery_fee
        + v_service_fee
        + v_surcharge,
        2
    );

    -- 7. Insertar el pedido principal.
    -- Se conservan las notas originales del checkout.

    INSERT INTO public.orders (
        customer_name,
        phone,
        email,
        address,
        notes,
        subtotal,
        total,
        status
    )
    VALUES (
        trim(p_order->>'customer_name'),
        trim(p_order->>'phone'),
        NULLIF(trim(p_order->>'email'), ''),
        NULLIF(trim(p_order->>'address'), ''),
        NULLIF(trim(p_order->>'notes'), ''),
        v_subtotal,
        v_total,
        'pending'
    )
    RETURNING id, order_number
    INTO v_order_id, v_order_number;

    -- 8. Insertar los articulos en el mismo orden recibido.
    -- La unidad se devuelve en la respuesta RPC; order_items
    -- no tiene una columna unit en el esquema actual.

    FOR v_line IN
        SELECT x.value
        FROM jsonb_array_elements(v_lines)
             WITH ORDINALITY AS x(value, position)
        ORDER BY x.position
    LOOP
        INSERT INTO public.order_items (
            order_id,
            product_id,
            product_name,
            product_image,
            quantity,
            unit_price,
            total,
            line_total,
            item_type,
            variant_id,
            variant_name,
            unit
        )
        VALUES (
            v_order_id,
            NULLIF(v_line->>'product_id', '')::uuid,
            v_line->>'product_name',
            NULLIF(v_line->>'product_image', ''),
            (v_line->>'quantity')::integer,
            (v_line->>'unit_price')::numeric,
            (v_line->>'line_total')::numeric,
            (v_line->>'line_total')::numeric,
            v_line->>'item_type',
            NULLIF(v_line->>'variant_id', '')::uuid,
            NULLIF(v_line->>'variant_name', ''),
            NULLIF(v_line->>'unit', '')
        );

        v_items_saved := v_items_saved + 1;
    END LOOP;

    -- 9. Respuesta requerida por checkout.js y cart.js.

    RETURN jsonb_build_object(
        'success', true,
        'order_id', v_order_id,
        'order_number', v_order_number,
        'items_saved', v_items_saved,
        'items', v_lines,
        'subtotal', v_subtotal,
        'discount', v_discount,
        'delivery_fee', v_delivery_fee,
        'service_fee', v_service_fee,
        'surcharge', v_surcharge,
        'total', v_total
    );
END;
$function$;


REVOKE ALL ON FUNCTION public.create_public_order(jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_order(jsonb, jsonb)
    TO anon, authenticated, service_role;
