# MV Bichota — auditoría técnica de RPC de inventario

Fecha de revisión: 2026-12-08  
Base revisada: `main`, después de los PR #100 y #101.  
Alcance: lectura estática de migraciones SQL, pruebas de contrato, administrador y aplicación web de Inventario.

## Resultado ejecutivo

**No habilitar todavía `INVENTORY_RPC_ENABLED` ni aplicar las migraciones en producción.**

La estructura de tablas y las funciones transaccionales están incorporadas al repositorio, pero la lectura del código encontró puntos que deben corregirse y probarse antes de activar escrituras de inventario.

Esta auditoría es estática. No se ejecutó SQL en Supabase ni en un servidor PostgreSQL; por tanto, no certifica sintaxis en tiempo de ejecución, comportamiento bajo concurrencia ni compatibilidad con el estado vivo de la base de datos.

## Hallazgos que bloquean la activación

### INV-AUD-01 — La transición de estado valida el número de reservas, no su contenido

Archivo: `supabase/migrations/20261208_inventory_transactional_rpcs.sql`  
Función: `advance_web_order_status`.

La función compara el número de productos requeridos con el número de reservas activas. No comprueba que cada reserva corresponda al producto correcto ni que su cantidad coincida con la cantidad del pedido.

Riesgo: un pedido podría avanzar a preparación o envío con reservas equivocadas que casualmente tengan el mismo número de filas. La función de entrega hace una comprobación más estricta, pero el estado intermedio podría quedar incorrecto.

Corrección requerida: validar correspondencia exacta por `product_id` y cantidad, y rechazar reservas adicionales que no pertenezcan a las líneas que consumen inventario.

### INV-AUD-02 — La confirmación idempotente no detecta reservas activas adicionales

Función: `confirm_web_order`.

La rama que reconoce un pedido ya confirmado detecta reservas requeridas ausentes o con cantidad incorrecta, pero no detecta filas activas adicionales para productos que no aparecen en las líneas del pedido.

Riesgo: una reserva extra podría permanecer activa y afectar el disponible de otro pedido sin representar una línea real del pedido original.

Corrección requerida: verificar igualdad en ambos sentidos entre las líneas agregadas del pedido y las reservas activas.

### INV-AUD-03 — La entrega no protege explícitamente las reservas de otros pedidos ante inconsistencias previas

Función: `deliver_web_order`.

La función comprueba que el stock físico alcance para descontar la cantidad del pedido y que la reserva de ese pedido coincida. No comprueba explícitamente que, después del descuento, el stock físico restante siga cubriendo las reservas activas de otros pedidos.

Riesgo: si ya existe una inconsistencia histórica o una modificación manual de existencias, la entrega podría dejar reservas de otros pedidos sin respaldo físico.

Corrección requerida: antes de descontar, calcular las reservas activas de otros pedidos y validar que el stock posterior a la entrega siga cubriéndolas. Si no, abortar toda la operación.

### INV-AUD-04 — Las claves de idempotencia tienen una carrera de concurrencia

Funciones: `create_physical_sale`, `receive_stock` y `adjust_stock`.

Las funciones consultan si la clave ya existe y después realizan la operación. Dos solicitudes simultáneas con la misma clave pueden superar la consulta inicial; los índices únicos evitan que ambas transacciones escriban el mismo identificador, pero una de ellas puede terminar con una violación de unicidad en vez de devolver una respuesta idempotente controlada.

Riesgo: no se espera un doble descuento confirmado por esta vía, pero los reintentos concurrentes pueden recibir errores inesperados y dejar la interfaz sin una respuesta consistente.

Corrección requerida: serializar por clave de idempotencia antes de consultar y escribir, y devolver el resultado original al reintentar la misma operación.

### INV-AUD-05 — El editor de pedidos del administrador todavía permite actualizar el estado directamente

Archivo: `js/admin.js`.

El flujo de botones rápidos usa las RPC cuando `INVENTORY_RPC_ENABLED` está activado. Sin embargo, el formulario «Estado» del editor de pedidos sigue guardando `orders.status` mediante una actualización directa.

Riesgo: después de activar la bandera, un administrador podría cambiar un pedido a confirmado, enviado, entregado o cancelado sin ejecutar la reserva, el descuento o la liberación correspondiente.

Corrección requerida: centralizar todos los cambios de estado en una única función de transición. El formulario y los botones rápidos deben llamar a esa función; no debe quedar ninguna ruta de actualización directa de `orders.status`.

### INV-AUD-06 — Las pruebas actuales son pruebas de contrato, no de comportamiento transaccional

Archivo: `supabase/tests/inventory_rpc_contract_smoke.sql`.

La prueba comprueba que existan las funciones y que sus permisos no estén concedidos a `anon`, pero no ejecuta escenarios de reserva, faltantes, cancelación, entrega, idempotencia, combos, rollback ni concurrencia.

Corrección requerida: añadir pruebas de comportamiento en un proyecto de staging con datos aislados y una matriz manual/automatizada de concurrencia. No usar datos reales de clientes ni productos de producción para estas pruebas.

## Dependencias y decisiones que no se deben asumir

- La política de precio del punto de venta todavía requiere confirmación: el SQL usa `sale_price` cuando es mayor que cero y, en caso contrario, `price`. No cambiar esta regla sin aprobación.
- El RPC actual de checkout `create_public_order` guarda importes recibidos desde el navegador. La auditoría de inventario no lo corrige. Debe evaluarse por separado la validación de precios y totales del lado servidor antes de considerar el flujo comercial completamente endurecido.
- Los pedidos antiguos en estados `confirmed`, `processing` o `shipped` pueden no tener reservas. Deben reconciliarse con un procedimiento explícito antes de usar la función de entrega.
- Los combos deben consumir inventario solo mediante las líneas `combo_item`; la línea informativa `combo` no debe descontar stock.
- La bandera `INVENTORY_RPC_ENABLED` debe permanecer en `false` hasta completar la validación en staging.

## Matriz de pruebas requerida antes de activar

1. Pedido pendiente con stock suficiente: confirmar crea todas las reservas y no cambia `products.stock`.
2. Pedido con faltante en una o varias líneas: no crea ninguna reserva y devuelve todos los productos afectados.
3. Pedido con líneas repetidas del mismo producto: agrega cantidades y crea una sola reserva por producto.
4. Combo: solo las líneas `combo_item` reservan y descuentan stock.
5. Pedido confirmado: reintentar confirmación no duplica reservas y detecta reservas faltantes, incorrectas o sobrantes.
6. Transiciones: solo permite `confirmed → processing → shipped → delivered`.
7. Entrega: descuenta una sola vez, registra movimientos y consume exactamente las reservas correspondientes.
8. Cancelación pendiente: cambia estado sin tocar stock.
9. Cancelación confirmada: libera todas las reservas sin descontar stock físico.
10. Venta física: descuenta únicamente stock no reservado.
11. Entrada y ajuste: no permiten stock negativo ni stock posterior inferior a las reservas activas.
12. Idempotencia: repetir una misma clave devuelve el resultado original sin repetir movimientos.
13. Concurrencia: confirmar dos pedidos que compiten por las últimas unidades; solo una operación puede reservarlas.
14. Concurrencia: una venta física y una confirmación simultáneas no pueden consumir las mismas unidades.
15. Permisos: un usuario no administrador y el rol `anon` no pueden ejecutar operaciones de escritura.
16. Fallos intermedios: cualquier error revierte íntegramente stock, movimientos, reservas y estado del pedido.

## Plan de corrección propuesto

1. Corregir las validaciones exactas de reservas en confirmación y transiciones.
2. Proteger las reservas de otros pedidos durante la entrega.
3. Serializar las claves de idempotencia en todas las operaciones que modifican inventario.
4. Eliminar la actualización directa del estado desde el editor de pedidos y centralizar el flujo.
5. Añadir pruebas de comportamiento y documentar los resultados obtenidos en staging.
6. Revisar el RPC de checkout y reconciliar los pedidos antiguos antes del despliegue.

## Límites de este PR

Este PR agrega únicamente este informe de auditoría. No cambia código ejecutable, no modifica migraciones existentes, no aplica SQL, no altera políticas RLS, no cambia datos y no activa funciones en producción.
