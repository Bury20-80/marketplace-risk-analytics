-- Contract: delivered_after_created_timestamp
-- Enforces that 0 corrupted delivery timestamps leak into curated stg_orders / int_order_facts.

SELECT
    order_id,
    order_purchase_timestamp,
    order_delivered_customer_date
FROM {{ ref('stg_orders') }}
WHERE order_delivered_customer_date IS NOT NULL
  AND order_delivered_customer_date < order_purchase_timestamp
