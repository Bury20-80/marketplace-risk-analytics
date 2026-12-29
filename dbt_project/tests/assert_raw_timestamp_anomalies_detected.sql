-- Audit Contract (warn severity): surfaces intentionally corrupted raw_orders timestamps
-- so operators see exact count of raw anomalies quarantined in stg_orders without breaking CI.
{{ config(severity = 'warn') }}

SELECT
    order_id,
    order_purchase_timestamp,
    order_delivered_customer_date
FROM {{ source('raw_olist', 'raw_orders') }}
WHERE NULLIF(order_delivered_customer_date, '') IS NOT NULL
  AND CAST(NULLIF(order_delivered_customer_date, '') AS TIMESTAMP)
      < CAST(order_purchase_timestamp AS TIMESTAMP)
