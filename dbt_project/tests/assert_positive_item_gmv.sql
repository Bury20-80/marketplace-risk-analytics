-- Contract: positive_item_gmv
-- Ensures every order item has strictly positive GMV.

SELECT
    order_id,
    order_item_id,
    item_gmv
FROM {{ ref('stg_order_items') }}
WHERE item_gmv IS NULL OR item_gmv <= 0
