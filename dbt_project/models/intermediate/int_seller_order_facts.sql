-- Seller-order analytical fact table (1 row = order_id x seller_id)
-- Ported from sql/intermediate/int_seller_order_facts.sql for dbt-duckdb

WITH seller_order_value AS (
    SELECT
        order_id,
        seller_id,
        CAST(SUM(item_gmv) AS DECIMAL(14, 2)) AS seller_order_gmv,
        COUNT(*) AS seller_item_count
    FROM {{ ref('stg_order_items') }}
    GROUP BY order_id, seller_id
),

seller_count AS (
    SELECT
        order_id,
        COUNT(*) AS seller_count_in_order
    FROM seller_order_value
    GROUP BY order_id
)

SELECT
    sov.order_id,
    sov.seller_id,
    o.order_status,
    o.order_purchase_timestamp,
    o.order_year_month,
    sov.seller_order_gmv,
    sov.seller_item_count,
    sc.seller_count_in_order,
    (sc.seller_count_in_order = 1) AS is_single_seller_order,
    r.avg_review_score,
    CASE
        WHEN o.order_status = 'delivered'
         AND o.order_delivered_customer_date IS NOT NULL
         AND o.order_estimated_delivery_date IS NOT NULL
        THEN CAST(o.order_delivered_customer_date AS DATE) > CAST(o.order_estimated_delivery_date AS DATE)
        ELSE NULL
    END AS is_late,
    (
        o.order_status = 'delivered'
        AND o.order_delivered_customer_date IS NOT NULL
    ) AS is_delivered_eligible,
    (
        o.order_status = 'delivered'
        AND o.order_delivered_customer_date IS NOT NULL
        AND o.order_estimated_delivery_date IS NOT NULL
        AND sc.seller_count_in_order = 1
    ) AS is_delivery_quality_eligible,
    (
        o.order_status = 'delivered'
        AND o.order_delivered_customer_date IS NOT NULL
        AND sc.seller_count_in_order = 1
        AND r.avg_review_score IS NOT NULL
    ) AS is_review_quality_eligible
FROM seller_order_value sov
JOIN seller_count sc
    ON sov.order_id = sc.order_id
JOIN {{ ref('stg_orders') }} o
    ON sov.order_id = o.order_id
LEFT JOIN {{ ref('stg_reviews') }} r
    ON sov.order_id = r.order_id
