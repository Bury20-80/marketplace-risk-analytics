-- Order-level analytical fact table (1 row = 1 order_id)
-- Ported from sql/intermediate/int_order_facts.sql for dbt-duckdb

WITH order_value AS (
    SELECT
        order_id,
        CAST(SUM(item_gmv) AS DECIMAL(14, 2)) AS order_gmv,
        COUNT(*) AS item_count,
        COUNT(DISTINCT seller_id) AS seller_count
    FROM {{ ref('stg_order_items') }}
    GROUP BY order_id
)

SELECT
    o.order_id,
    o.customer_id,
    o.order_status,
    o.order_purchase_timestamp,
    o.order_delivered_customer_date,
    o.order_estimated_delivery_date,
    o.order_year_month,
    o.is_timestamp_quarantined,
    ov.order_gmv,
    COALESCE(p.payment_value, 0) AS payment_value,
    COALESCE(ov.item_count, 0) AS item_count,
    COALESCE(ov.seller_count, 0) AS seller_count,
    r.avg_review_score,
    r.review_count,
    CASE
        WHEN o.order_status = 'delivered'
         AND o.order_delivered_customer_date IS NOT NULL
        THEN DATEDIFF('day', CAST(o.order_purchase_timestamp AS DATE), CAST(o.order_delivered_customer_date AS DATE))
        ELSE NULL
    END AS delivery_days_total,
    CASE
        WHEN o.order_status = 'delivered'
         AND o.order_delivered_customer_date IS NOT NULL
         AND o.order_estimated_delivery_date IS NOT NULL
        THEN DATEDIFF('day', CAST(o.order_delivered_customer_date AS DATE), CAST(o.order_estimated_delivery_date AS DATE))
        ELSE NULL
    END AS delivery_days_vs_estimate,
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
    c.customer_state
FROM {{ ref('stg_orders') }} o
LEFT JOIN order_value ov
    ON o.order_id = ov.order_id
LEFT JOIN {{ ref('stg_order_payments') }} p
    ON o.order_id = p.order_id
LEFT JOIN {{ ref('stg_reviews') }} r
    ON o.order_id = r.order_id
LEFT JOIN {{ source('raw_olist', 'raw_customers') }} c
    ON o.customer_id = c.customer_id
