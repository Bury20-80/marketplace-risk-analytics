-- Aggregates seller performance metrics using single-seller quality attribution
-- Ported from sql/intermediate/int_seller_metrics.sql for dbt-duckdb

WITH seller_agg AS (
    SELECT
        seller_id,
        COUNT(*) AS all_orders,
        COUNT(*) FILTER (WHERE order_status = 'canceled') AS cancelled_orders,
        COUNT(*) FILTER (WHERE is_delivered_eligible) AS delivered_orders,
        COUNT(*) FILTER (WHERE is_delivery_quality_eligible) AS delivery_quality_orders,
        COUNT(*) FILTER (WHERE is_review_quality_eligible) AS review_quality_orders,
        COUNT(*) FILTER (WHERE is_delivery_quality_eligible AND is_late) AS late_delivery_count,
        AVG(avg_review_score) FILTER (WHERE is_review_quality_eligible) AS avg_review_score_raw,
        AVG(
            CASE
                WHEN is_review_quality_eligible AND avg_review_score <= 2 THEN 1.0
                WHEN is_review_quality_eligible THEN 0.0
                ELSE NULL
            END
        ) AS low_rating_pct_raw,
        SUM(seller_order_gmv) FILTER (WHERE is_delivered_eligible) AS seller_gmv
    FROM {{ ref('int_seller_order_facts') }}
    GROUP BY seller_id
)

SELECT
    seller_id,
    all_orders,
    delivered_orders,
    cancelled_orders,
    ROUND(CAST(cancelled_orders AS DOUBLE) / NULLIF(all_orders, 0), 4) AS cancellation_rate,
    delivery_quality_orders,
    review_quality_orders,
    late_delivery_count,
    ROUND(CAST(late_delivery_count AS DOUBLE) / NULLIF(delivery_quality_orders, 0), 4) AS late_delivery_rate,
    ROUND(CAST(avg_review_score_raw AS DOUBLE), 2) AS avg_review_score,
    ROUND(CAST(low_rating_pct_raw AS DOUBLE), 4) AS low_rating_pct,
    ROUND(COALESCE(CAST(seller_gmv AS DOUBLE), 0), 2) AS seller_gmv
FROM seller_agg
