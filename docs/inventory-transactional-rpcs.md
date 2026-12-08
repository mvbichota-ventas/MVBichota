# MV Bichota — Transactional inventory RPC design

This document accompanies `20261208_inventory_transactional_rpcs.sql`. The migration is additive and is not executed automatically.

## RPCs prepared

- `confirm_web_order(p_order_id)`: administrator-only. Locks the order and product rows, aggregates `product` and `combo_item` lines (never the informational `combo` parent), validates the entire order, returns a structured shortage list without partial reservations, or reserves all required products and sets the order to `confirmed`.
- `advance_web_order_status(p_order_id, p_next_status)`: administrator-only transition guard for `confirmed → processing → shipped`. It refuses to advance orders without active reservations.
- `deliver_web_order(p_order_id)`: administrator-only. Requires an active reservation matching every inventory-consuming order line, decrements physical stock, records `web_delivery` movements, consumes reservations and marks the order delivered in one transaction. Repeated calls after delivery return an idempotent success.
- `cancel_web_order(p_order_id)`: administrator-only. Releases active reservations and cancels eligible orders without changing physical stock. Repeated cancellation returns idempotent success.
- `create_physical_sale(p_items, p_payment_method, p_idempotency_key, p_notes)`: administrator-only and idempotent by sale key. Uses catalog prices (`sale_price` when positive, otherwise `price`), checks availability after active reservations, rejects the whole sale on shortages, and records sale lines, stock changes and movements atomically.
- `receive_stock(p_product_id, p_quantity, p_notes, p_idempotency_key)`: administrator-only receipt entry with an idempotency key.
- `adjust_stock(p_product_id, p_delta, p_reason, p_idempotency_key)`: administrator-only signed stock adjustment; it cannot reduce physical stock below active reservations.

## Important integration requirements before activation

1. Replace the direct `orders.status` update in `js/admin.js` with the corresponding RPC. The UI must display each entry in the `shortages` array returned by `confirm_web_order`.
2. For order delivery and cancellation, call `deliver_web_order` and `cancel_web_order`; never update these statuses directly.
3. Build the POS UI to call `create_physical_sale`; never update `products.stock` directly from the browser.
4. Build receiving and adjustment forms around their respective RPCs and generate a unique idempotency key per user action.
5. Do not enable direct writes to the new inventory tables.
6. Test in a staging project before production deployment.

## Known compatibility and review points

- Current checkout sends standalone lines as `product`, combo parents as `combo`, and components as `combo_item`. Only `product` and `combo_item` consume stock.
- The current order schema has no dedicated payment-method or recipient columns; those details remain in notes unless a separately approved schema change is made.
- POS pricing currently uses `sale_price` when it is greater than zero, otherwise `price`. Confirm that this matches the store's price policy before enabling POS.
- Existing orders already in confirmed/processing/shipped states may not have reservations. The delivery RPC intentionally refuses to deliver such orders until an administrator reconciles them.
- The current admin UI still updates order status directly. This PR does not yet change that UI, so these RPCs must not be used in production until the UI integration is merged.
- `create_physical_sale`, `receive_stock` and `adjust_stock` use caller-supplied idempotency keys. The application must create a new unique key for each intended operation and reuse it only when retrying that same operation.
- The functions depend on the four foundation tables and on the current `public.is_admin()` function.

## Safety boundary

No live database operation is performed by committing these SQL files to GitHub. The migration must be reviewed, syntax-tested and exercised in staging before any production application.
