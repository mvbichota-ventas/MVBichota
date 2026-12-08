-- MV Bichota Inventory: foundational tables only.
-- This migration is additive. It does not alter products.stock, orders,
-- order_items, existing RPCs, or any existing RLS policy.
-- Do not enable inventory writes in the UI until the transactional RPC phase is complete.

BEGIN;

CREATE TABLE IF NOT EXISTS public.stock_reservations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
    product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'consumed', 'released')),
    created_by UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    consumed_at TIMESTAMPTZ,
    released_at TIMESTAMPTZ,
    CONSTRAINT stock_reservations_order_product_key UNIQUE (order_id, product_id)
);

CREATE INDEX IF NOT EXISTS stock_reservations_product_status_idx
    ON public.stock_reservations (product_id, status);

CREATE INDEX IF NOT EXISTS stock_reservations_order_status_idx
    ON public.stock_reservations (order_id, status);

CREATE TABLE IF NOT EXISTS public.stock_movements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
    product_name TEXT NOT NULL,
    movement_type TEXT NOT NULL
        CHECK (movement_type IN (
            'opening_balance',
            'purchase_receipt',
            'physical_sale',
            'web_delivery',
            'adjustment_in',
            'adjustment_out'
        )),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    stock_before INTEGER NOT NULL,
    stock_after INTEGER NOT NULL CHECK (stock_after >= 0),
    reference_type TEXT NOT NULL,
    reference_id UUID,
    idempotency_key TEXT NOT NULL UNIQUE,
    notes TEXT,
    created_by UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS stock_movements_product_created_idx
    ON public.stock_movements (product_id, created_at DESC);

CREATE INDEX IF NOT EXISTS stock_movements_reference_idx
    ON public.stock_movements (reference_type, reference_id);

CREATE TABLE IF NOT EXISTS public.inventory_sales (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sale_number BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
    subtotal NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
    discount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
    total NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
    payment_method TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'completed'
        CHECK (status IN ('completed', 'voided')),
    notes TEXT,
    created_by UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    voided_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS inventory_sales_created_idx
    ON public.inventory_sales (created_at DESC);

CREATE TABLE IF NOT EXISTS public.inventory_sale_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sale_id UUID NOT NULL REFERENCES public.inventory_sales(id) ON DELETE CASCADE,
    product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
    product_name TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_price NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
    line_total NUMERIC(12,2) NOT NULL CHECK (line_total >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS inventory_sale_items_sale_idx
    ON public.inventory_sale_items (sale_id);

CREATE INDEX IF NOT EXISTS inventory_sale_items_product_idx
    ON public.inventory_sale_items (product_id);

ALTER TABLE public.stock_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_sale_items ENABLE ROW LEVEL SECURITY;

-- Read access is limited to administrators. Writes will be performed only
-- through SECURITY DEFINER RPC functions added in the next implementation phase.
DO $policies$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'stock_reservations'
          AND policyname = 'Admins read stock reservations'
    ) THEN
        CREATE POLICY "Admins read stock reservations"
            ON public.stock_reservations FOR SELECT TO authenticated
            USING (public.is_admin());
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'stock_movements'
          AND policyname = 'Admins read stock movements'
    ) THEN
        CREATE POLICY "Admins read stock movements"
            ON public.stock_movements FOR SELECT TO authenticated
            USING (public.is_admin());
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'inventory_sales'
          AND policyname = 'Admins read inventory sales'
    ) THEN
        CREATE POLICY "Admins read inventory sales"
            ON public.inventory_sales FOR SELECT TO authenticated
            USING (public.is_admin());
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'inventory_sale_items'
          AND policyname = 'Admins read inventory sale items'
    ) THEN
        CREATE POLICY "Admins read inventory sale items"
            ON public.inventory_sale_items FOR SELECT TO authenticated
            USING (public.is_admin());
    END IF;
END
$policies$;

GRANT SELECT ON public.stock_reservations,
                public.stock_movements,
                public.inventory_sales,
                public.inventory_sale_items
TO authenticated;

COMMENT ON TABLE public.stock_reservations IS
    'Reservations created only when an administrator confirms a web order.';
COMMENT ON TABLE public.stock_movements IS
    'Immutable audit trail for physical stock entries, sales, web deliveries and adjustments.';
COMMENT ON TABLE public.inventory_sales IS
    'Physical point-of-sale transactions. Writes are reserved for transactional RPC functions.';
COMMENT ON TABLE public.inventory_sale_items IS
    'Product lines belonging to a physical inventory sale.';

COMMIT;
