ALTER TABLE payments ADD COLUMN voided_at timestamptz;
GRANT UPDATE (voided_at) ON payments TO app_user;

CREATE OR REPLACE VIEW v_receivables WITH (security_invoker = true) AS
SELECT s.tenant_id, s.id AS sale_id, s.invoice_no, s.customer_id, s.sold_at, s.due_date,
       s.total,
       coalesce(p.paid, 0)           AS paid,
       s.total - coalesce(p.paid, 0) AS outstanding
FROM sales s
LEFT JOIN (SELECT tenant_id, sale_id, sum(amount) AS paid
           FROM payments WHERE voided_at IS NULL GROUP BY tenant_id, sale_id) p
       ON p.tenant_id = s.tenant_id AND p.sale_id = s.id
WHERE s.status = 'completed' AND s.total - coalesce(p.paid, 0) > 0;
