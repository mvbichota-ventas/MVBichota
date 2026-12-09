# Admin order status — inventory RPC rollout

## What changed

The order quick-status handler in `js/admin.js` now contains the integration path for these administrator-only RPCs:

- `confirm_web_order(p_order_id)` when setting `confirmed`.
- `advance_web_order_status(p_order_id, p_next_status)` when setting `processing` or `shipped`.
- `deliver_web_order(p_order_id)` when setting `delivered`.
- `cancel_web_order(p_order_id)` when setting `cancelled`.

If confirmation returns `success: false`, the UI reports the shortage list returned by the server and does not refresh the order as though it succeeded.

## Rollout guard

`INVENTORY_RPC_ENABLED` is intentionally `false` in this PR. Until the two inventory migrations are applied and validated in Supabase, the admin retains its existing status-update behavior. This avoids shipping a UI that calls RPC functions that do not yet exist in the live database.

After the migrations have been reviewed, applied in staging, and smoke-tested, a separate reviewed change can enable the flag. Do not toggle it merely because this PR is merged.

## Required checks before enabling

1. Apply `20261208_create_inventory_foundation.sql` in a staging project.
2. Apply `20261208_inventory_transactional_rpcs.sql` in staging.
3. Run `inventory_foundation_smoke.sql` and `inventory_rpc_contract_smoke.sql`.
4. Test a pending order with enough stock; verify confirmation creates active reservations but does not decrement physical stock.
5. Test an order where one or more lines are short; verify no reservation is written and the UI lists the affected products.
6. Test combo orders; only `product` and `combo_item` lines consume stock, never the informational `combo` parent.
7. Test transitions `confirmed → processing → shipped → delivered`; delivery decrements stock exactly once and consumes reservations.
8. Test cancellation from pending and confirmed states; cancellation releases reservations and does not decrement physical stock.
9. Test duplicate clicks/retries and concurrent confirmation/sale attempts.
10. Reconcile any pre-existing confirmed/processing/shipped orders that were created before reservations existed.

## Scope

This PR changes only the admin order-status integration path and its rollout documentation. It does not execute SQL, modify Supabase, change checkout, enable inventory writes, or build the POS/movements screens.
