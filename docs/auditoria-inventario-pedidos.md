# Auditoría técnica — MV Bichota Inventario

**Alcance:** revisión estática del código en `main`. Este documento no ejecuta SQL, no consulta ni modifica Supabase y no cambia el comportamiento de la tienda.

## 1. Hallazgos confirmados en el código

### Catálogo del inventario
- `inventario/js/app.js` autentica con Supabase Auth.
- Comprueba el permiso `profiles.is_admin`.
- Lee `products` con los campos `id,name,slug,unit,price,sale_price,stock,active,image_url`.
- La pantalla es de solo lectura: no actualiza el stock ni registra movimientos.

### Cambio de estado de pedidos
- `js/admin.js` presenta acciones para cambiar un pedido a confirmado, cancelado, en preparación, enviado o entregado.
- El manejador actualiza directamente `orders.status` mediante una operación `UPDATE`.
- No se observa en ese flujo una llamada RPC de reserva, liberación o descuento de existencias al pasar a `delivered`.

### Registro de pedidos online
- `js/checkout.js` registra pedidos mediante la RPC `create_public_order`.
- Envía el encabezado del pedido y el arreglo de artículos.
- En el código revisado no se observa que el checkout reserve unidades en la tabla de productos ni cree movimientos de inventario.

## 2. Riesgos que deben resolverse antes de activar movimientos

1. **Sobreventa:** no se ha demostrado que pedidos pendientes o confirmados reserven stock.
2. **Descuento duplicado:** el cambio de estado actual es una actualización directa; falta una operación transaccional idempotente que impida descontar dos veces.
3. **Concurrencia:** dos ventas simultáneas podrían intentar consumir las mismas unidades si no se bloquean y validan las filas dentro de una transacción.
4. **Trazabilidad:** no se ha verificado una tabla de movimientos que registre cantidad, motivo, pedido/venta y usuario responsable.
5. **Combos:** el checkout registra el combo y también sus componentes como líneas diferenciadas. La futura lógica debe evitar contar dos veces las cantidades de componentes.

## 3. Esquema conocido y límites de esta auditoría

El esquema descrito previamente por el propietario del proyecto incluye `products.stock`, `orders`, `order_items` y la RPC `create_public_order(p_order jsonb, p_items jsonb)`. También se informó que las tablas de pedidos tienen RLS y políticas administrativas.

**No se ha realizado una lectura directa del esquema actual de Supabase en esta auditoría.** Por tanto, deben confirmarse en el proyecto Supabase antes de diseñar migraciones:
- columnas, tipos, restricciones, índices y claves foráneas reales de `products`, `orders` y `order_items`;
- todas las tablas relacionadas con inventario que ya existan;
- definición y permisos efectivos de `create_public_order`;
- políticas RLS y funciones auxiliares, incluidas `is_admin()`;
- triggers asociados a cambios de estado o stock;
- estados y transiciones permitidos para pedidos.

No inferir que una tabla, columna, policy o RPC propuesta no existe sin consultar el esquema.

## 4. Diseño técnico recomendado para la siguiente fase

Una vez verificado el esquema real, implementar operaciones de inventario en funciones PostgreSQL transaccionales, no mediante varias llamadas independientes desde el navegador.

- Reservar unidades al confirmar un pedido, si esa es la política operativa aprobada.
- Liberar la reserva al cancelar antes de la entrega.
- Al entregar: validar la reserva, descontar stock físico, registrar el movimiento y marcar la deducción como procesada dentro de la misma transacción.
- Hacer la operación idempotente por pedido y producto; repetir la acción no debe volver a descontar.
- Para el POS, validar stock disponible y registrar venta, artículos, pagos y movimientos atómicamente.
- Mantener trazabilidad de ajustes, compras, anulaciones y devoluciones con movimientos compensatorios, sin borrar el historial.

## 5. Pruebas obligatorias antes de producción

- Pedido de 5 unidades: no descontar en pendiente; reservar según la política aprobada; descontar una sola vez al entregar.
- Pulsar «Entregado» dos veces: el stock debe cambiar una sola vez.
- Cancelar antes de entregar: liberar la reserva sin disminuir stock físico.
- Intentar vender más unidades que las disponibles: rechazar sin dejar escrituras parciales.
- Dos operaciones simultáneas sobre el mismo producto: nunca permitir stock negativo.
- Pedido con combo: verificar que los componentes se descuenten exactamente una vez.
- Fallo a mitad de operación: revertir todos los cambios de la transacción.

## 6. Decisiones pendientes del propietario

- En qué estado exacto se reserva el stock (confirmado o antes).
- Si los componentes de combos consumen stock individual y cómo se define la receta del combo.
- Política de devoluciones: cuándo se reintegra stock y quién confirma recepción física.
- Moneda base para costos y valoración del inventario.

## Conclusión

La interfaz web inicial está validada por el propietario y permite consultar el catálogo. El control operativo de inventario aún no está implementado. El siguiente entregable seguro es confirmar el esquema vivo de Supabase y, con esa evidencia, diseñar las RPC y tablas mínimas necesarias. No se deben habilitar descuentos de stock desde el cliente ni modificar la base de datos basándose únicamente en este análisis estático.
