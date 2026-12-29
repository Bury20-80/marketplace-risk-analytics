-- Aggregates payments to 1 row per order_id for GMV reconciliation contracts

SELECT
    order_id,
    CAST(SUM(CAST(payment_value AS DECIMAL(12, 2))) AS DECIMAL(14, 2)) AS payment_value,
    COUNT(*) AS payment_rows
FROM {{ source('raw_olist', 'raw_order_payments') }}
GROUP BY order_id
