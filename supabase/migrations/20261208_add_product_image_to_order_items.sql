-- MV Bichota: guardar la URL de la imagen del producto en cada línea del pedido.
-- Seguro para ejecutar más de una vez: no altera ni elimina datos existentes.
ALTER TABLE public.order_items
ADD COLUMN IF NOT EXISTS product_image TEXT;

COMMENT ON COLUMN public.order_items.product_image IS
'URL pública de la imagen del producto asociada a la línea del pedido';
