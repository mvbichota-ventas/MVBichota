-- Add manually priced product presentations with a visible unit count.
-- Depends on the product variants, media and multiplier migrations (#203-#205).
-- Public roles receive column-level SELECT only; writes continue through an admin-guarded RPC.

ALTER TABLE public.product_variants
    ADD COLUMN IF NOT EXISTS units_in_presentation integer;

DO $migration$
BEGIN
    IF NOT EXISTS (
        SELECT 1
          FROM pg_constraint
         WHERE conrelid = 'public.product_variants'::regclass
           AND conname = 'product_variants_units_in_presentation_check'
    ) THEN
        ALTER TABLE public.product_variants
            ADD CONSTRAINT product_variants_units_in_presentation_check
            CHECK (
                units_in_presentation IS NULL
                OR units_in_presentation BETWEEN 1 AND 1000
            );
    END IF;
END;
$migration$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_product_variants_active_units_per_product
    ON public.product_variants(product_id, units_in_presentation)
    WHERE active IS TRUE AND units_in_presentation IS NOT NULL;

COMMENT ON COLUMN public.product_variants.units_in_presentation IS
    'Number of individual product units contained in this manually priced presentation. Distinct from quantity_multiplier, which calculates price automatically.';

GRANT SELECT (units_in_presentation)
    ON public.product_variants TO anon, authenticated;

-- Keep save_product_variants_with_multipliers for existing auto-calculated
-- presentations, and add a dedicated path for manually priced unit-count options.
CREATE OR REPLACE FUNCTION public.save_product_variants_with_units(
    p_product_id uuid,
    p_variants jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $function$
DECLARE
    v_active_count integer := 0;
    v_units_count integer := 0;
    v_multiplier_count integer := 0;
    v_result jsonb;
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

    PERFORM 1
      FROM public.products
     WHERE id = p_product_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'El producto que intentas modificar ya no existe.';
    END IF;

    SELECT
        count(*) FILTER (WHERE v.active IS TRUE),
        count(*) FILTER (
            WHERE v.active IS TRUE
              AND v.units_in_presentation IS NOT NULL
        ),
        count(*) FILTER (
            WHERE v.active IS TRUE
              AND v.quantity_multiplier IS NOT NULL
        )
      INTO v_active_count, v_units_count, v_multiplier_count
      FROM jsonb_to_recordset(p_variants) AS v(
          active boolean,
          units_in_presentation integer,
          quantity_multiplier integer
      );

    IF v_units_count > 0 AND v_multiplier_count > 0 THEN
        RAISE EXCEPTION 'No mezcles presentaciones con precio manual y presentaciones con precio automático.';
    END IF;

    IF v_units_count > 0 AND v_units_count <> v_active_count THEN
        RAISE EXCEPTION 'Indica la cantidad de unidades en todas las presentaciones activas.';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM jsonb_to_recordset(p_variants) AS v(
              active boolean,
              units_in_presentation integer,
              quantity_multiplier integer
          )
         WHERE v.active IS TRUE
           AND v.units_in_presentation IS NOT NULL
           AND (
               v.units_in_presentation < 1
               OR v.units_in_presentation > 1000
               OR v.quantity_multiplier IS NOT NULL
           )
    ) THEN
        RAISE EXCEPTION 'La cantidad de unidades por presentación no es válida.';
    END IF;

    IF v_units_count > 0 AND NOT EXISTS (
        SELECT 1
          FROM jsonb_to_recordset(p_variants) AS v(
              active boolean,
              units_in_presentation integer
          )
         WHERE v.active IS TRUE
           AND v.units_in_presentation = 1
    ) THEN
        RAISE EXCEPTION 'Incluye una presentación activa de 1 unidad para mantener el precio base del producto.';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM jsonb_to_recordset(p_variants) AS v(
              id uuid,
              active boolean,
              units_in_presentation integer
          )
         WHERE v.active IS TRUE
           AND v.units_in_presentation IS NOT NULL
           AND v.id IS NULL
    ) THEN
        RAISE EXCEPTION 'Cada presentación necesita un identificador estable.';
    END IF;

    IF EXISTS (
        SELECT v.units_in_presentation
          FROM jsonb_to_recordset(p_variants) AS v(
              active boolean,
              units_in_presentation integer
          )
         WHERE v.active IS TRUE
           AND v.units_in_presentation IS NOT NULL
         GROUP BY v.units_in_presentation
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'No repitas la cantidad de unidades entre presentaciones activas.';
    END IF;

    -- The legacy atomic RPC does not know about the new column. Clear stale
    -- metadata first; after its upsert, restore the submitted unit counts by UUID.
    UPDATE public.product_variants
       SET quantity_multiplier = NULL,
           units_in_presentation = NULL
     WHERE product_id = p_product_id
       AND (
           quantity_multiplier IS NOT NULL
           OR units_in_presentation IS NOT NULL
       );

    v_result := public.save_product_variants_with_multipliers(
        p_product_id,
        p_variants
    );

    UPDATE public.product_variants AS pv
       SET units_in_presentation = v.units_in_presentation
      FROM jsonb_to_recordset(p_variants) AS v(
          id uuid,
          units_in_presentation integer
      )
     WHERE pv.id = v.id
       AND pv.product_id = p_product_id
       AND v.units_in_presentation IS NOT NULL;

    -- The one-unit presentation remains authoritative for the product's
    -- catalog price; bundle prices stay on their own presentation rows.
    IF v_units_count > 0 THEN
        UPDATE public.products AS p
           SET price = unit_variant.price,
               sale_price = NULL,
               unit = COALESCE(NULLIF(unit_variant.unit, ''), p.unit)
          FROM (
              SELECT pv.price, pv.unit
                FROM public.product_variants AS pv
               WHERE pv.product_id = p_product_id
                 AND pv.active IS TRUE
                 AND pv.units_in_presentation = 1
               LIMIT 1
          ) AS unit_variant
         WHERE p.id = p_product_id;
    END IF;

    RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.save_product_variants_with_units(uuid, jsonb)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_product_variants_with_units(uuid, jsonb)
    TO authenticated;
