# MV Bichota — Inventory RPC hardening

This follow-up migration is additive and is **not deployed automatically**. Apply it only after the inventory foundation and transactional RPC migrations have been reviewed and tested in a staging database.

## Changes

- Adds `inventory_order_reservations_match(uuid)`, which compares required order quantities with active reservations using a full comparison. It detects missing rows, incorrect quantities, and extra active reservations.
- Uses the matcher in confirmation retries, intermediate status transitions, and delivery.
- Before delivery, verifies that subtracting the delivered order's quantity leaves enough physical stock to cover active reservations belonging to other orders.
- Serializes idempotency-key checks with transaction-scoped advisory locks in physical sales, stock receipts, and stock adjustments. The existing unique constraints remain a second line of defense.
- Routes both quick order-status buttons and the order editor through the same `transitionOrderStatus` function in `js/admin.js`. When `INVENTORY_RPC_ENABLED` is true, every supported transition uses its RPC and RPC failures do not fall back to a direct table update. When false, the existing legacy update remains available.

## Deployment order

1. Review the foundation migration `20261208_create_inventory_foundation.sql`.
2. Review the transactional RPC migration `20261208_inventory_transactional_rpcs.sql`.
3. Review this hardening migration `20261209_inventory_rpc_hardening.sql`.
4. Run the metadata contract checks in `supabase/tests/inventory_rpc_hardening_contract.sql` in staging.
5. Run behavioral and concurrency tests with representative data before enabling the application flag.

## Required staging scenarios

- Confirmation retry with an exact reservation set succeeds idempotently.
- Confirmation retry with an extra active reservation is rejected for reconciliation.
- Advancing a confirmed/processing order rejects a missing, extra, or wrong-quantity reservation.
- Delivery rejects a reservation mismatch and rejects a stock result that would undercut another order's active reservation.
- Two concurrent calls with the same physical-sale idempotency key create one sale and both resolve to the same result.
- Two concurrent calls with the same receipt key create one stock movement.
- Two concurrent calls with the same adjustment key create one stock movement.
- An RPC error while the inventory flag is enabled leaves the order status unchanged; the admin editor and quick actions use the same transition path.

## Limits

The SQL test is a metadata/definition contract check, not a proof of runtime behavior or concurrency safety. No PostgreSQL instance or live Supabase project was used to execute these migrations or tests during preparation. No migration was applied, no data was changed, and `INVENTORY_RPC_ENABLED` remains disabled.
