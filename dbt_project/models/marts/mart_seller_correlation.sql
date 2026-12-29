-- Eligible seller table for Spearman correlation calculation
-- Ported from sql/marts/mart_seller_correlation.sql for dbt-duckdb

SELECT
    seller_id,
    delivery_quality_orders,
    review_quality_orders,
    late_delivery_rate,
    avg_review_score
FROM {{ ref('int_seller_metrics') }}
WHERE delivery_quality_orders >= 10
  AND review_quality_orders >= 10
  AND late_delivery_rate IS NOT NULL
  AND avg_review_score IS NOT NULL
