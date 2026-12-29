-- Preserves atomic order-item grain and calculates additive item_gmv = price + freight_value
-- Ported from sql/staging/stg_order_items.sql for dbt-duckdb

SELECT
    order_id,
    CAST(order_item_id AS INTEGER) AS order_item_id,
    product_id,
    seller_id,
    CAST(shipping_limit_date AS TIMESTAMP) AS shipping_limit_date,
    CAST(price AS DECIMAL(12, 2)) AS price,
    CAST(freight_value AS DECIMAL(12, 2)) AS freight_value,
    CAST(CAST(price AS DECIMAL(12, 2)) + CAST(freight_value AS DECIMAL(12, 2)) AS DECIMAL(12, 2)) AS item_gmv
FROM {{ source('raw_olist', 'raw_order_items') }}
