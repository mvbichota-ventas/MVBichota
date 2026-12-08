-- MV Bichota: jerarquía de categorías sin alterar las categorías ni los productos existentes.
-- Las filas actuales conservan parent_id = NULL y siguen siendo categorías principales.
ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS parent_id UUID NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'categories_parent_id_fkey'
      AND conrelid = 'public.categories'::regclass
  ) THEN
    ALTER TABLE public.categories
      ADD CONSTRAINT categories_parent_id_fkey
      FOREIGN KEY (parent_id)
      REFERENCES public.categories(id)
      ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS categories_parent_id_idx
  ON public.categories(parent_id);

ALTER TABLE public.categories
  DROP CONSTRAINT IF EXISTS categories_parent_not_self;

ALTER TABLE public.categories
  ADD CONSTRAINT categories_parent_not_self
  CHECK (parent_id IS NULL OR parent_id <> id);

CREATE OR REPLACE FUNCTION public.mv_categories_prevent_cycles()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  ancestor_id UUID;
BEGIN
  IF NEW.parent_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS NOT NULL AND NEW.parent_id = NEW.id THEN
    RAISE EXCEPTION 'Una categoría no puede ser su propia categoría superior.';
  END IF;

  WITH RECURSIVE ancestors(id, parent_id) AS (
    SELECT id, parent_id
    FROM public.categories
    WHERE id = NEW.parent_id
    UNION ALL
    SELECT c.id, c.parent_id
    FROM public.categories c
    JOIN ancestors a ON c.id = a.parent_id
  )
  SELECT id INTO ancestor_id
  FROM ancestors
  WHERE id = NEW.id
  LIMIT 1;

  IF ancestor_id IS NOT NULL THEN
    RAISE EXCEPTION 'La jerarquía de categorías no puede contener ciclos.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS categories_prevent_cycles ON public.categories;
CREATE TRIGGER categories_prevent_cycles
BEFORE INSERT OR UPDATE OF parent_id
ON public.categories
FOR EACH ROW
EXECUTE FUNCTION public.mv_categories_prevent_cycles();

COMMENT ON COLUMN public.categories.parent_id IS
'Categoría superior. NULL identifica una categoría principal; permite jerarquías de varios niveles.';
