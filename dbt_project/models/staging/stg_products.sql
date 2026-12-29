-- Translates Portuguese category names to English with fallback to 'Unknown'
-- Ported from sql/staging/stg_products.sql for dbt-duckdb

SELECT
    p.product_id,
    COALESCE(
        pct.product_category_name_english,
        p.product_category_name,
        'Unknown'
    ) AS product_category_en
FROM {{ source('raw_olist', 'raw_products') }} p
LEFT JOIN {{ source('raw_olist', 'raw_product_category_translation') }} pct
    ON p.product_category_name = pct.product_category_name
