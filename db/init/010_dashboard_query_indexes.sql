-- Support the dashboard's 30-day received-purchase summary and payable balance view.
-- Apply manually to an existing database; CONCURRENTLY keeps normal writes available.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_purchases_received_order_date
  ON purchases (tenant_id, order_date DESC)
  WHERE status = 'received';

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_purchase_payments_open_purchase
  ON purchase_payments (tenant_id, purchase_id)
  WHERE voided_at IS NULL;
