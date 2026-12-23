-- Stock control enforcement (prevents silent overselling)
-- Replaces update_product_stock to RAISE on insufficient stock for OUT movements.

CREATE OR REPLACE FUNCTION public.update_product_stock(
    product_uuid UUID,
    movement_type VARCHAR(50),
    quantity DECIMAL(10,3)
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  v_current NUMERIC;
  v_name TEXT;
BEGIN
  IF quantity IS NULL OR quantity <= 0 THEN
    RAISE EXCEPTION 'Quantity must be greater than 0';
  END IF;

  SELECT stock_quantity, name INTO v_current, v_name
  FROM public.products
  WHERE id = product_uuid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found: %', product_uuid;
  END IF;

  IF movement_type = 'IN' THEN
    UPDATE public.products
    SET stock_quantity = COALESCE(stock_quantity, 0) + quantity,
        updated_at = NOW()
    WHERE id = product_uuid;

  ELSIF movement_type = 'OUT' THEN
    IF COALESCE(v_current, 0) < quantity THEN
      RAISE EXCEPTION 'Insufficient stock for % (available: %, requested: %)', COALESCE(v_name, product_uuid::text), COALESCE(v_current,0), quantity;
    END IF;

    UPDATE public.products
    SET stock_quantity = COALESCE(stock_quantity, 0) - quantity,
        updated_at = NOW()
    WHERE id = product_uuid;
  ELSE
    RAISE EXCEPTION 'Invalid movement_type: %', movement_type;
  END IF;
END;
$$;

-- Optional helper for UI/pre-checks
CREATE OR REPLACE FUNCTION public.check_stock_available(
  product_uuid UUID,
  requested_qty NUMERIC
)
RETURNS TABLE(product_id UUID, product_name TEXT, available NUMERIC, requested NUMERIC, ok BOOLEAN)
LANGUAGE sql
STABLE
AS $$
  SELECT p.id, p.name, COALESCE(p.stock_quantity,0)::numeric, requested_qty::numeric,
         COALESCE(p.stock_quantity,0) >= requested_qty
  FROM public.products p
  WHERE p.id = product_uuid;
$$;
