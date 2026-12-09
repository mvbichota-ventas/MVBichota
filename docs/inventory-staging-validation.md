# MV Bichota — validación de inventario en staging

## Alcance de este PR

Este PR incorpora una comprobación automática de sintaxis SQL para los archivos de `supabase/` y un procedimiento controlado para validar el inventario en una base de staging aislada.

**El análisis de sintaxis no ejecuta SQL ni valida objetos, permisos, RLS, lógica PL/pgSQL o concurrencia.** La validación real debe realizarse contra una instancia PostgreSQL/Supabase de staging separada de producción.

## 1. Preparar el entorno aislado

- Crear un proyecto Supabase de staging independiente. No reutilizar el proyecto de producción.
- Confirmar que el esquema base de staging contiene las tablas y columnas requeridas por las migraciones: `products`, `orders`, `order_items`, `profiles`, y `is_admin()`.
- Usar una cuenta administrativa exclusiva de staging.
- Guardar la cadena de conexión de staging en un gestor seguro o variable local; no incluir claves, JWT ni contraseñas en el repositorio.
- Registrar la versión/esquema inicial y tener un punto de restauración.

## 2. Orden de ejecución en staging

Ejecutar desde una terminal segura con `STAGING_DATABASE_URL` configurada, y detenerse ante el primer error:

```bash
psql "$STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20261208_create_inventory_foundation.sql
psql "$STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20261208_inventory_transactional_rpcs.sql
psql "$STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20261209_inventory_rpc_hardening.sql

psql "$STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/inventory_foundation_smoke.sql
psql "$STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/inventory_rpc_contract_smoke.sql
psql "$STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/inventory_rpc_hardening_contract.sql
```

No ejecutar esta secuencia contra producción. Estas migraciones se deben aplicar en orden y únicamente a staging hasta completar la aprobación de despliegue.

## 3. Pruebas funcionales obligatorias

Usar productos y pedidos de prueba identificables, sin datos de clientes reales. Anotar stock inicial, reservas, movimientos y estado antes y después de cada caso.

| Caso | Preparación | Resultado esperado |
|---|---|---|
| Pedido pendiente | Crear pedido con líneas válidas | No crea reservas ni descuenta stock |
| Confirmación válida | Stock disponible suficiente | Confirma y reserva cada producto/cantidad exactamente una vez |
| Stock insuficiente | Una línea supera el disponible | Rechaza todo el pedido; ninguna reserva parcial ni cambio de estado |
| Confirmación repetida | Repetir la misma confirmación | Respuesta idempotente; no duplica reservas |
| Reserva adicional | Añadir reserva activa ajena a las líneas del pedido | La repetición/avance/entrega detecta discrepancia y bloquea la transición |
| Reserva incorrecta | Alterar cantidad reservada en fixture de prueba | Bloquea el avance y la entrega |
| Preparación y envío | Avanzar un pedido correctamente reservado | Cambia solo en el orden permitido y conserva reservas |
| Entrega | Entregar pedido reservado | Descuenta stock una sola vez y marca reservas como consumidas |
| Cobertura de terceros | Preparar dos pedidos reservados del mismo producto | Entregar uno no puede dejar stock físico por debajo de las reservas del otro |
| Cancelación | Cancelar pedido confirmado | Libera reservas y no descuenta stock físico |
| Venta física | Vender cantidad dentro del disponible | Descuenta stock y crea venta, líneas y movimiento |
| Venta con reservas | Intentar vender unidades reservadas | Rechaza la operación |
| Entrada repetida | Repetir entrada con la misma clave | Solo un movimiento y un incremento |
| Ajuste repetido | Repetir ajuste con la misma clave | Solo un movimiento y un ajuste |
| Rollback | Forzar error en una operación multi-producto | No quedan cambios parciales en stock, reservas, venta ni movimientos |

## 4. Pruebas de concurrencia (dos sesiones independientes)

Estas pruebas no se sustituyen con llamadas secuenciales:

1. **Misma clave de idempotencia:** ejecutar simultáneamente dos llamadas de venta física con idéntica clave. Debe existir una sola venta y ambas llamadas deben resolver al mismo identificador.
2. **Entrada repetida:** ejecutar simultáneamente dos llamadas `receive_stock` con idéntica clave. Debe existir un único movimiento y un solo incremento.
3. **Ajuste repetido:** ejecutar simultáneamente dos llamadas `adjust_stock` con idéntica clave. Debe existir un único movimiento y un solo ajuste.
4. **Dos confirmaciones competidoras:** confirmar pedidos distintos que solicitan las últimas unidades de un producto. Solo debe confirmarse la cantidad que el stock disponible permite; nunca debe haber sobre-reserva.
5. **Entrega concurrente con venta:** intentar entregar un pedido y vender físicamente el mismo producto en paralelo. El stock final debe cubrir todas las reservas activas y nunca ser negativo.

Para cada caso registrar los resultados de ambas sesiones y comprobar tablas `products`, `stock_reservations`, `stock_movements`, `inventory_sales` e `inventory_sale_items`.

## 5. Criterios para aprobar staging

- Todas las migraciones terminan sin error y en el orden indicado.
- Los tres smoke tests terminan sin excepción.
- Todas las pruebas funcionales y de rollback pasan.
- Todas las pruebas concurrentes pasan con dos sesiones reales.
- No existen diferencias entre stock físico, movimientos y reservas activas.
- Los pedidos históricos se han reconciliado antes de probar entregas.
- Se revisa el comportamiento de combos: solo las líneas `combo_item` consumen inventario; el padre `combo` no debe descontar stock.
- El administrador no puede cambiar estados saltándose las RPC cuando la bandera esté habilitada.

## 6. Estado y límites

- El workflow de GitHub Actions analiza sintaxis PostgreSQL de los archivos SQL; no se conecta a Supabase.
- Los smoke tests actuales son comprobaciones de esquema, privilegios y definiciones de funciones; no son una suite de comportamiento/concurrencia.
- Este PR no contiene credenciales ni configura una conexión automática a staging.
- No se ejecutó ninguna migración ni prueba contra una base de datos durante la preparación de este PR.
- No se activó `INVENTORY_RPC_ENABLED` y no se modificó producción.

La activación en producción requiere un PR/decisión posterior y una aprobación explícita tras revisar los resultados de staging.
