-- Automatic package pricing based on the product's one-unit price.
-- Depends on the product_variants table and media columns from PRs #203 and #204.
-- Each active variant in multiplier mode must include a 1x row so products.price
-- continues to represent the base unit price.
 
ALTER TABLE public.product_variants
    ADD COLUMN IF NOT EXISTS quantity_multiplier integer;

DO $migration$
BEGIN
    IF NOT EXISTS (
        SELECT 1
          FROM pg_constraint
         WHERE conrelid = 'public.product_variants'::regclass
           AND conname = 'product_variants_quantity_multiplier_check'
    ) THEN
        ALTER TABLE public.product_variants
            ADD CONSTRAINT product_variants_quantity_multiplier_check
            CHECK (
                quantity_multiplier IS NULL
                OR quantity_multiplier BETWEEN 1 AND 1000
            );
    END IF;
END;
$migration$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_product_variants_active_quantity_multiplier
    ON public.product_variants(product_id, quantity_multiplier)
    WHERE active IS TRUE AND quantity_multiplier IS NOT NULL;

COMMENT ON COLUMN public.product_variants.quantity_multiplier IS
    'Optional count of base product units in this presentation. When set, price is calculated from products.price. NULL keeps independent variant pricing.';

GRANT SELECT (quantity_multiplier)
    ON public.product_variants TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.enforce_product_variant_quantity_price()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $function$
DECLARE
    v_unit_price numeric(12,2);
BEGIN
    IF NEW.quantity_multiplier IS NOT NULL THEN
        IF NEW.quantity_multiplier < 1 OR NEW.quantity_multiplier > 1000 THEN
            RAISE EXCEPTION 'La cantidad de unidades por presentación debe estar entre 1 y 1000.';
        END IF;

        SELECT p.price
          INTO v_unit_price
          FROM public.products AS p
         WHERE p.id = NEW.product_id;

        IF NOT FOUND OR v_unit_price IS NULL OR v_unit_price < 0 THEN
            RAISE EXCEPTION 'El producto no tiene un precio unitario válido.';
        END IF;

        NEW.price := round(v_unit_price * NEW.quantity_multiplier, 2);
        -- Las promociones manuales no se mezclan con precios multiplicados.
        NEW.sale_price := NULL;
    END IF;

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.enforce_product_variant_quantity_price()
    FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_product_variant_quantity_price
    ON public.product_variants;
CREATE TRIGGER trg_product_variant_quantity_price
    BEFORE INSERT OR UPDATE OF product_id, quantity_multiplier, price, sale_price
    ON public.product_variants
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_product_variant_quantity_price();

CREATE OR REPLACE FUNCTION public.sync_variant_prices_after_product_price_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $function$
BEGIN
    IF NEW.price IS DISTINCT FROM OLD.price THEN
        UPDATE public.product_variants AS pv
           SET price = round(NEW.price * pv.quantity_multiplier, 2),
               sale_price = NULL,
               updated_at = now()
         WHERE pv.product_id = NEW.id
           AND pv.quantity_multiplier IS NOT NULL
           AND (
               pv.price IS DISTINCT FROM round(NEW.price * pv.quantity_multiplier, 2)
               OR pv.sale_price IS NOT NULL
           );
    END IF;

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.sync_variant_prices_after_product_price_change()
    FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_variant_prices_after_product_price_change
    ON public.products;
CREATE TRIGGER trg_sync_variant_prices_after_product_price_change
    AFTER UPDATE OF price
    ON public.products
    FOR EACH ROW
    WHEN (OLD.price IS DISTINCT FROM NEW.price)
    EXECUTE FUNCTION public.sync_variant_prices_after_product_price_change();

-- This wrapper reuses the existing atomic save RPC, then persists the multiplier
-- metadata. New client-generated UUIDs let the wrapper map each saved row exactly.
CREATE OR REPLACE FUNCTION public.save_product_variants_with_multipliers(
    p_product_id uuid,
    p_variants jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $function$
DECLARE
    v_unit_price numeric(12,2);
    v_active_count integer := 0;
    v_multiplier_count integer := 0;
    v_normalized_variants jsonb;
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

    SELECT p.price
      INTO v_unit_price
      FROM public.products AS p
     WHERE p.id = p_product_id
     FOR UPDATE;

    IF NOT FOUND OR v_unit_price IS NULL OR v_unit_price < 0 THEN
        RAISE EXCEPTION 'El producto no tiene un precio unitario válido.';
    END IF;

    SELECT
        count(*) FILTER (WHERE v.active IS TRUE),
        count(*) FILTER (
            WHERE v.active IS TRUE
              AND v.quantity_multiplier IS NOT NULL
        )
      INTO v_active_count, v_multiplier_count
      FROM jsonb_to_recordset(p_variants) AS v(
          active boolean,
          quantity_multiplier integer
      );

    IF v_multiplier_count > 0 AND v_multiplier_count <> v_active_count THEN
        RAISE EXCEPTION 'Todas las presentaciones activas deben usar el mismo modo de cálculo.';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM jsonb_to_recordset(p_variants) AS v(
              active boolean,
              quantity_multiplier integer
          )
         WHERE v.active IS TRUE
           AND v.quantity_multiplier IS NOT NULL
           AND (v.quantity_multiplier < 1 OR v.quantity_multiplier > 1000)
    ) THEN
        RAISE EXCEPTION 'La cantidad de unidades por presentación no es válida.';
    END IF;

    IF v_multiplier_count > 0 AND NOT EXISTS (
        SELECT 1
          FROM jsonb_to_recordset(p_variants) AS v(
              active boolean,
              quantity_multiplier integer
          )
         WHERE v.active IS TRUE
           AND v.quantity_multiplier = 1
    ) THEN
        RAISE EXCEPTION 'El cálculo automático requiere una presentación activa de 1 unidad.';
    END IF;

    IF v_multiplier_count > 0 AND EXISTS (
        SELECT 1
          FROM jsonb_to_recordset(p_variants) AS v(
              id uuid,
              active boolean,
              quantity_multiplier integer
          )
         WHERE v.active IS TRUE
           AND v.quantity_multiplier IS NOT NULL
           AND v.id IS NULL
    ) THEN
        RAISE EXCEPTION 'Cada presentación calculada necesita un identificador estable.';
    END IF;

    IF EXISTS (
        SELECT v.quantity_multiplier
          FROM jsonb_to_recordset(p_variants) AS v(
              active boolean,
              quantity_multiplier integer
          )
         WHERE v.active IS TRUE
           AND v.quantity_multiplier IS NOT NULL
         GROUP BY v.quantity_multiplier
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'No puede repetirse la cantidad de unidades de una presentación.';
    END IF;

    -- Override client-sent prices for calculated rows with server-side values.
    SELECT COALESCE(
        jsonb_agg(
            CASE
                WHEN NULLIF(x.value->>'quantity_multiplier', '') IS NOT NULL
                 AND (x.value->>'quantity_multiplier') ~ '^[0-9]+$'
                THEN jsonb_set(
                    jsonb_set(
                        x.value,
                        '{price}',
                        to_jsonb(round(
                            v_unit_price * (x.value->>'quantity_multiplier')::integer,
                            2
                        )),
                        true
                    ),
                    '{sale_price}',
                    'null'::jsonb,
                    true
                )
                ELSE x.value
            END
            ORDER BY x.ordinality
        ),
        '[]'::jsonb
    )
      INTO v_normalized_variants
      FROM jsonb_array_elements(p_variants)
           WITH ORDINALITY AS x(value, ordinality);

    -- Clear previous multiplier mode before the legacy save RPC updates prices.
    -- Otherwise the BEFORE trigger would recalculate from stale multipliers and
    -- override manually supplied prices when the admin switches back to manual mode.
    UPDATE public.product_variants
       SET quantity_multiplier = NULL
     WHERE product_id = p_product_id
       AND quantity_multiplier IS NOT NULL;

    v_result := public.save_product_variants(
        p_product_id,
        v_normalized_variants
    );

    -- Set the requested mode metadata by stable UUID; the BEFORE trigger then
    -- recalculates the server-side price for every multiplier presentation.
    UPDATE public.product_variants AS pv
       SET quantity_multiplier = v.quantity_multiplier
      FROM jsonb_to_recordset(p_variants) AS v(
          id uuid,
          quantity_multiplier integer
      )
     WHERE pv.id = v.id
       AND pv.product_id = p_product_id
       AND v.quantity_multiplier IS NOT NULL;

    RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.save_product_variants_with_multipliers(uuid, jsonb)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_product_variants_with_multipliers(uuid, jsonb)
    TO authenticated;
