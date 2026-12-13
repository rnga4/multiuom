-- Void pembelian: pembayaran hutang ikut dicabut supaya v_payables bersih.
ALTER TABLE purchase_payments ADD COLUMN voided_at timestamptz;
GRANT UPDATE (voided_at) ON purchase_payments TO app_user;

CREATE OR REPLACE VIEW v_payables WITH (security_invoker = true) AS
SELECT pu.tenant_id, pu.id AS purchase_id, pu.po_no, pu.supplier_id, pu.order_date, pu.due_date,
       pu.total,
       coalesce(p.paid, 0)            AS paid,
       pu.total - coalesce(p.paid, 0) AS outstanding
FROM purchases pu
LEFT JOIN (SELECT tenant_id, purchase_id, sum(amount) AS paid
           FROM purchase_payments WHERE voided_at IS NULL GROUP BY tenant_id, purchase_id) p
       ON p.tenant_id = pu.tenant_id AND p.purchase_id = pu.id
WHERE pu.status = 'received' AND pu.total - coalesce(p.paid, 0) > 0;
