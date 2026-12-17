-- MV Bichota: agregado público y mínimo de ventas históricas por producto.
-- No expone pedidos ni líneas de pedido; devuelve únicamente UUID del producto y unidades agregadas.
-- Los estados pendientes y cancelados quedan excluidos. Las líneas combo son informativas.
CREATE OR REPLACE FUNCTION public.get_public_product_sales_popularity()
RETURNS TABLE (product_id uuid, units_sold bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
    SELECT
        oi.product_id,
        COALESCE(SUM(oi.quantity), 0)::bigint AS units_sold
    FROM public.order_items AS oi
    INNER JOIN public.orders AS o
        ON o.id = oi.order_id
    INNER JOIN public.products AS p
        ON p.id = oi.product_id
    WHERE o.status IN ('confirmed', 'processing', 'shipped', 'delivered')
      AND oi.item_type IN ('product', 'combo_item')
      AND oi.product_id IS NOT NULL
      AND p.active IS TRUE
    GROUP BY oi.product_id;
$function$;

REVOKE ALL ON FUNCTION public.get_public_product_sales_popularity() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_product_sales_popularity() TO anon, authenticated;
