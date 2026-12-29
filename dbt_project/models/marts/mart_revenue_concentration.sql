-- Deterministic Pareto GMV concentration across sellers
-- Ported from sql/marts/mart_revenue_concentration.sql for dbt-duckdb

WITH ranked AS (
    SELECT
        seller_id,
        seller_gmv,
        ROW_NUMBER() OVER (ORDER BY seller_gmv DESC, seller_id) AS revenue_rank,
        COUNT(*) OVER () AS seller_count,
        SUM(seller_gmv) OVER () AS total_gmv
    FROM {{ ref('int_seller_metrics') }}
),

cumulative AS (
    SELECT
        seller_id,
        seller_gmv,
        revenue_rank,
        seller_count,
        total_gmv,
        SUM(seller_gmv) OVER (
            ORDER BY revenue_rank
            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
        ) AS cumulative_gmv
    FROM ranked
)

SELECT
    seller_id,
    seller_gmv,
    revenue_rank,
    ROUND(100.0 * cumulative_gmv / NULLIF(total_gmv, 0), 2) AS cumulative_gmv_pct,
    ROUND(100.0 * revenue_rank / NULLIF(seller_count, 0), 2) AS cumulative_seller_pct
FROM cumulative
