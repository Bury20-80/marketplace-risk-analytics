-- Aggregates reviews to 1 row per order_id
-- Ported from sql/staging/stg_reviews.sql for dbt-duckdb

SELECT
    order_id,
    CAST(AVG(CAST(review_score AS DOUBLE)) AS DECIMAL(4, 2)) AS avg_review_score,
    COUNT(*) AS review_count
FROM {{ source('raw_olist', 'raw_order_reviews') }}
GROUP BY order_id
