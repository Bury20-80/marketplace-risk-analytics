-- Contract: payment_matches_order_total
-- Ensures captured payment_value reconciles with item price + freight order_gmv within R$0.05.

SELECT
    order_id,
    order_gmv,
    payment_value,
    ABS(CAST(payment_value AS DOUBLE) - CAST(order_gmv AS DOUBLE)) AS delta_brl
FROM {{ ref('int_order_facts') }}
WHERE order_gmv IS NOT NULL
  AND ABS(CAST(payment_value AS DOUBLE) - CAST(order_gmv AS DOUBLE)) > 0.05
