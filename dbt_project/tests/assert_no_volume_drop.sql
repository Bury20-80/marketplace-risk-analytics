-- Contract: daily_volume_drop_lt_30pct
-- Fails if any daily order batch drops >= 30% below its trailing 14-day moving average.

WITH daily AS (
    SELECT
        CAST(order_purchase_timestamp AS DATE) AS order_date,
        COUNT(*) AS daily_orders
    FROM {{ ref('stg_orders') }}
    GROUP BY 1
),

trailing AS (
    SELECT
        order_date,
        daily_orders,
        AVG(daily_orders) OVER (
            ORDER BY order_date
            ROWS BETWEEN 14 PRECEDING AND 1 PRECEDING
        ) AS trailing_14d_avg,
        ROW_NUMBER() OVER (ORDER BY order_date) AS rn
    FROM daily
)

SELECT
    order_date,
    daily_orders,
    ROUND(trailing_14d_avg, 2) AS trailing_14d_avg
FROM trailing
WHERE rn > 14
  AND trailing_14d_avg > 0
  AND ((trailing_14d_avg - daily_orders) / trailing_14d_avg) >= 0.30
