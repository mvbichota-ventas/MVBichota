-- MV Bichota: completar los campos de importes y tipo de línea usados por create_public_order.
-- Operación aditiva e idempotente; no elimina ni modifica datos existentes.
ALTER TABLE public.order_items
    ADD COLUMN IF NOT EXISTS line_total NUMERIC(12,2),
    ADD COLUMN IF NOT EXISTS item_type TEXT;

COMMENT ON COLUMN public.order_items.line_total IS
'Importe total de la línea del pedido (precio unitario por cantidad)';

COMMENT ON COLUMN public.order_items.item_type IS
'Tipo de línea: product, combo o combo_item';
