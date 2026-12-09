# MV Bichota — Inventory foundation design

## Approved business rules

1. A web order is created as `pending` without reserving or decrementing stock.
2. An administrator confirms the order. Confirmation reserves every inventory-consuming product atomically.
3. If any requested product has insufficient available stock, the entire confirmation is rejected. No reservation is created and the order remains pending.
4. A confirmed order keeps its reservation while it is `confirmed`, `processing`, or `shipped`.
5. Delivery decrements physical stock and consumes reservations in one transaction.
6. Cancellation releases active reservations and does not change physical stock.
7. Physical POS sales decrement only unreserved stock.
8. A combo header is informational and does not consume stock; its `combo_item` component lines consume stock exactly once.
9. Repeated delivery/cancellation requests must be idempotent.
10. Available stock is `products.stock - SUM(active reservations)`.

## Existing schema preserved

- `products.stock` remains the physical stock source of truth.
- Existing `orders` and `order_items` remain the web-order records.
- Existing `create_public_order(p_order, p_items)` is not changed by this foundation migration.
- The current web checkout sends `item_type = product`, `combo`, and `combo_item`. The combo parent must not be reserved; only component rows are inventory-consuming.
- No existing RLS policy is dropped or replaced.

## New tables in the foundation migration

### `stock_reservations`
One row per order/product, with quantity and lifecycle status: `active`, `consumed`, or `released`. The unique order/product constraint supports aggregate quantities when a product appears more than once in an order.

### `stock_movements`
Audit history for opening balances, purchase receipts, physical sales, web deliveries, and adjustments. A unique `idempotency_key` is required for each stock-changing operation.

### `inventory_sales` and `inventory_sale_items`
Header and detail for physical POS sales. Product names and prices are snapshotted so historical receipts remain readable if a catalog product is later renamed or removed.

## Security model

RLS is enabled on all four tables. Authenticated administrators can read them through `public.is_admin()`. Direct client-side writes are intentionally not granted. The next phase must add narrowly scoped `SECURITY DEFINER` RPC functions with fixed `search_path`, explicit admin checks for administrative operations, row locks, transaction-wide validation, and idempotency controls.

## RPC contracts for the next phase

- `confirm_web_order(order_id)`: verify `pending`; aggregate inventory-consuming order lines; lock product rows in deterministic product-id order; compare requested quantity against physical stock minus active reservations; return a structured shortage list without partial writes if insufficient; otherwise insert reservations and transition order to `confirmed`.
- `deliver_web_order(order_id)`: verify allowed state and active reservations; lock affected products; decrement `products.stock`; insert one `web_delivery` movement per product; mark reservations `consumed`; transition order to `delivered`. All changes in one transaction.
- `cancel_web_order(order_id)`: verify cancellable state; release active reservations; transition order to `cancelled`. No physical stock movement.
- `create_physical_sale(payload)`: validate products and prices server-side; lock products in deterministic order; calculate available stock excluding active reservations; reject the whole sale if any line is short; write sale header/items, stock movements, and stock updates atomically.
- `receive_stock(payload)`: add physical stock and write a purchase-receipt movement atomically.
- `adjust_stock(payload)`: apply an authorized, reasoned adjustment without allowing negative available stock.

## Transactional RPC implementation

The companion migration `20261208_inventory_transactional_rpcs.sql` now prepares administrator-only RPCs for confirmation, delivery, cancellation, physical sales, stock receipts, and stock adjustments. See `docs/inventory-transactional-rpcs.md` for contracts and compatibility notes. These functions are not connected to the browser UI yet and must not be treated as active production behavior.

## Deployment caution

The migration is not executed by this PR. Before applying it to production, inspect the live schema and run the smoke tests in a staging project. Existing order deletion must also be reviewed because reservation rows use `ON DELETE RESTRICT` to preserve the reservation audit trail.
