-- Order-item grain category risk exposure
-- Ported from sql/marts/mart_category_risk.sql for dbt-duckdb

WITH delivered_items AS (
    SELECT
        p.product_category_en AS category_en,
        oi.seller_id,
        r.risk_tier,
        oi.item_gmv
    FROM {{ ref('stg_order_items') }} oi
    JOIN {{ ref('stg_orders') }} o
        ON oi.order_id = o.order_id
    LEFT JOIN {{ ref('stg_products') }} p
        ON oi.product_id = p.product_id
    JOIN {{ ref('mart_seller_risk') }} r
        ON oi.seller_id = r.seller_id
    WHERE o.order_status = 'delivered'
      AND o.order_delivered_customer_date IS NOT NULL
),

category_tier AS (
    SELECT
        category_en,
        risk_tier,
        COUNT(DISTINCT seller_id) AS seller_count,
        CAST(SUM(item_gmv) AS DECIMAL(14, 2)) AS category_risk_gmv
    FROM delivered_items
    GROUP BY category_en, risk_tier
)

SELECT
    category_en,
    risk_tier,
    seller_count,
    ROUND(CAST(category_risk_gmv AS DOUBLE), 2) AS category_risk_gmv,
    ROUND(SUM(CAST(category_risk_gmv AS DOUBLE)) OVER (PARTITION BY category_en), 2) AS category_total_gmv,
    ROUND(
        100.0 * CAST(category_risk_gmv AS DOUBLE)
        / NULLIF(SUM(CAST(category_risk_gmv AS DOUBLE)) OVER (PARTITION BY category_en), 0),
        2
    ) AS pct_of_category_gmv
FROM category_tier
