-- Extend the existing product_variants system from PR #203.
-- Additive and idempotent. Run after 20261226_add_product_variants.sql.
-- No production migration is applied by this change.

ALTER TABLE public.product_variants
    ADD COLUMN IF NOT EXISTS description text,
    ADD COLUMN IF NOT EXISTS image_url text,
    ADD COLUMN IF NOT EXISTS is_featured boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.product_variants.description IS
    'Descripción específica opcional de la presentación; si es NULL se usa products.description.';
COMMENT ON COLUMN public.product_variants.image_url IS
    'Imagen específica opcional de la presentación; si es NULL se usa products.image_url.';
COMMENT ON COLUMN public.product_variants.is_featured IS
    'Indica la presentación destacada del producto; solo una puede estar destacada.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_product_variants_one_featured_per_product
    ON public.product_variants(product_id)
    WHERE active IS TRUE AND is_featured IS TRUE;

GRANT SELECT (description, image_url, is_featured)
    ON public.product_variants TO anon, authenticated;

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
              sort_order integer,
              description text,
              image_url text,
              is_featured boolean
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
            OR (v.description IS NOT NULL AND length(v.description) > 2000)
            OR (v.image_url IS NOT NULL AND length(v.image_url) > 2048)
            OR (v.active IS FALSE AND COALESCE(v.is_featured, false) IS TRUE)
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


    IF EXISTS (
        SELECT 1
          FROM jsonb_to_recordset(p_variants) AS v(is_featured boolean, active boolean)
         WHERE v.active IS TRUE AND COALESCE(v.is_featured, false) IS TRUE
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'Solo puede existir una presentación destacada por producto.';
    END IF;

    -- Everything below is one transaction. A failed insert/upsert restores
    -- the previous active presentations instead of leaving them disabled.
    UPDATE public.product_variants
       SET active = false,
           is_available = false,
           is_featured = false,
           updated_at = now()
     WHERE product_id = p_product_id;

    INSERT INTO public.product_variants (
        id, product_id, name, unit, sku, price, price_cup, sale_price,
        stock, active, is_available, sort_order, description, image_url, is_featured, updated_at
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
        NULLIF(v.description, ''),
        NULLIF(v.image_url, ''),
        COALESCE(v.is_featured, false),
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
        sort_order integer,
        description text,
        image_url text,
        is_featured boolean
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
           description = EXCLUDED.description,
           image_url = EXCLUDED.image_url,
           is_featured = EXCLUDED.is_featured,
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


