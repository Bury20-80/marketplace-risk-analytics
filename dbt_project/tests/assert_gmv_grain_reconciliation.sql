-- Contract: cross-grain GMV reconciliation between int_order_facts and int_seller_order_facts

WITH order_grain AS (
    SELECT ROUND(SUM(CAST(order_gmv AS DOUBLE)), 2) AS gmv
    FROM {{ ref('int_order_facts') }}
    WHERE is_delivered_eligible
),
seller_order_grain AS (
    SELECT ROUND(SUM(CAST(seller_order_gmv AS DOUBLE)), 2) AS gmv
    FROM {{ ref('int_seller_order_facts') }}
    WHERE is_delivered_eligible
)
SELECT
    o.gmv AS order_grain_gmv,
    s.gmv AS seller_order_grain_gmv
FROM order_grain o
CROSS JOIN seller_order_grain s
WHERE ABS(o.gmv - s.gmv) > 0.05
