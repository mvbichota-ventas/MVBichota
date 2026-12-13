# MV Bichota — precios autoritativos en Supabase

## Alcance
La migración reemplaza únicamente la función create_public_order(jsonb,jsonb).
No modifica tablas, políticas RLS, permisos de tablas, RPC de inventario ni
funciones de confirmación de pedidos.

## Reglas del servidor
- El precio base usa sale_price solo si es positivo y menor que price; de lo
  contrario utiliza price.
- El descuento adicional de Ofertas requiere daily_offers activo, dentro de
  su vigencia, con el UUID del producto y porcentaje válido entre 1 y 90.
- El subtotal de mercancía se calcula antes del descuento de Ofertas.
- No hay descuento automático por combo; sus componentes se cobran una vez.
- Entrega $0.00; cargo por servicio $5.00 por pedido con artículos; recargos $0.00.
- El servidor ignora precios, descuentos, nombres e imágenes enviados por el
  navegador y consulta los datos vigentes en products.
- La creación del pedido no reserva ni descuenta inventario.

## Contrato frontend
El carrito conserva id para presentación y dbId para el UUID real de Supabase.
El checkout envía UUID y cantidades, no importes. La línea padre combo es
informativa y no facturable. La RPC devuelve los importes y líneas calculados;
el WhatsApp del pedido registrado utiliza esos valores devueltos por Supabase.

## Pruebas obligatorias en staging
1. Pedido normal sin ofertas.
2. Producto en daily_offers con oferta activa.
3. Producto fuera de Ofertas: sin descuento.
4. Oferta desactivada, vencida o aún no iniciada: sin descuento.
5. Combo con uno y varios componentes: cada componente se cobra una vez.
6. UUID inexistente, producto inactivo, no disponible o agotado: rechazo.
7. Cantidad cero, negativa, decimal, texto o mayor que 99: rechazo.
8. Manipular unit_price, line_total, subtotal o total: no altera el cálculo servidor.
9. Carrito vacío o combo sin componentes: rechazo.
10. Pedido queda pending; la RPC no cambia products.stock ni crea reservas.
11. El pedido guardado y WhatsApp muestran los mismos importes de la RPC.

No aplicar la migración en producción antes de ejecutar estas pruebas en staging.
