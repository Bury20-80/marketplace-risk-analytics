-- Standardizes orders and quarantines corrupted delivery timestamps (delivered_at < created_at)
-- Ported from sql/staging/stg_orders.sql for dbt-duckdb

SELECT
    order_id,
    customer_id,
    order_status,
    CAST(order_purchase_timestamp AS TIMESTAMP) AS order_purchase_timestamp,
    CAST(NULLIF(order_approved_at, '') AS TIMESTAMP) AS order_approved_at,
    CAST(NULLIF(order_delivered_carrier_date, '') AS TIMESTAMP) AS order_delivered_carrier_date,
    CASE
        WHEN NULLIF(order_delivered_customer_date, '') IS NOT NULL
         AND CAST(NULLIF(order_delivered_customer_date, '') AS TIMESTAMP)
             < CAST(order_purchase_timestamp AS TIMESTAMP)
            THEN NULL
        ELSE CAST(NULLIF(order_delivered_customer_date, '') AS TIMESTAMP)
    END AS order_delivered_customer_date,
    CAST(order_estimated_delivery_date AS TIMESTAMP) AS order_estimated_delivery_date,
    CAST(DATE_TRUNC('month', CAST(order_purchase_timestamp AS TIMESTAMP)) AS DATE) AS order_year_month,
    (
        NULLIF(order_delivered_customer_date, '') IS NOT NULL
        AND CAST(NULLIF(order_delivered_customer_date, '') AS TIMESTAMP)
            < CAST(order_purchase_timestamp AS TIMESTAMP)
    ) AS is_timestamp_quarantined
FROM {{ source('raw_olist', 'raw_orders') }}
