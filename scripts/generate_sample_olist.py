"""Deterministic lightweight Olist sample CSV generator for dbt-duckdb & CI.

Produces ~1,600 orders across 60 days preserving the exact Kaggle Olist schema,
multi-seller orders, realistic late-delivery vs review-score correlation,
and 15 intentional delivered_at < created_at timestamp anomalies so dbt/pytest
quality contracts detect and quarantine them in real runs.
"""

from __future__ import annotations

import csv
import random
from datetime import datetime, timedelta
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = PROJECT_ROOT / "data" / "sample_olist"

STATES = ["SP", "RJ", "MG", "RS", "PR", "SC", "BA", "DF", "PE", "CE"]
STATE_WEIGHTS = [0.40, 0.14, 0.12, 0.06, 0.06, 0.05, 0.05, 0.04, 0.04, 0.04]

CATEGORIES = [
    ("cama_mesa_banho", "bed_bath_table"),
    ("beleza_saude", "health_beauty"),
    ("esporte_lazer", "sports_leisure"),
    ("informatica_acessorios", "computers_accessories"),
    ("moveis_decoracao", "furniture_decor"),
    ("relogios_presentes", "watches_gifts"),
    ("utilidades_domesticas", "housewares"),
    ("automotivo", "auto"),
    ("telefonia", "telephony"),
    ("eletronicos", "electronics"),
]


def generate_sample_olist(output_dir: Path = OUT_DIR, seed: int = 99441) -> dict[str, int]:
    rng = random.Random(seed)
    output_dir.mkdir(parents=True, exist_ok=True)

    # 1. Category translations
    translations = [
        {"product_category_name": pt, "product_category_name_english": en}
        for pt, en in CATEGORIES
    ]

    # 2. Sellers (45 sellers across HIGH, MEDIUM, LOW, WATCH profiles)
    sellers = []
    seller_profiles = {}
    for i in range(1, 46):
        sid = f"seller_{i:04d}"
        state = rng.choices(STATES, weights=STATE_WEIGHTS, k=1)[0]
        if i <= 4:
            # HIGH-risk sellers
            late_prob, base_review, avg_price = 0.38, 2.55, 115.0
        elif i <= 14:
            # MEDIUM-risk sellers
            late_prob, base_review, avg_price = 0.14, 3.55, 145.0
        elif i <= 38:
            # LOW-risk sellers
            late_prob, base_review, avg_price = 0.035, 4.45, 155.0
        else:
            # WATCH low-volume sellers
            late_prob, base_review, avg_price = 0.07, 4.10, 120.0

        sellers.append(
            {
                "seller_id": sid,
                "seller_zip_code_prefix": 10000 + i * 137,
                "seller_city": f"city_{state.lower()}_{i % 5 + 1}",
                "seller_state": state,
            }
        )
        seller_profiles[sid] = (late_prob, base_review, avg_price)

    seller_ids = [s["seller_id"] for s in sellers]
    seller_weights = [
        0.5 if i <= 4 else (1.2 if i <= 14 else (2.4 if i <= 38 else 0.25))
        for i in range(1, 46)
    ]

    # 3. Products (120 products)
    products = []
    for i in range(1, 121):
        pt_cat = CATEGORIES[i % len(CATEGORIES)][0]
        products.append(
            {
                "product_id": f"prod_{i:04d}",
                "product_category_name": pt_cat,
                "product_name_lenght": 42,
                "product_description_lenght": 520,
                "product_photos_qty": 3,
                "product_weight_g": 650,
                "product_length_cm": 24,
                "product_height_cm": 14,
                "product_width_cm": 18,
            }
        )
    product_ids = [p["product_id"] for p in products]

    # 4. Customers, Orders, Items, Payments, Reviews (1,620 orders across 60 days)
    customers = []
    orders = []
    order_items = []
    order_payments = []
    order_reviews = []

    base_start = datetime(2026, 4, 16, 8, 0, 0)
    corrupted_indices = set(range(1505, 1520))  # 15 intentional delivered_at < created_at rows
    seq = 1

    for day in range(60):
        daily_orders = 27  # 60 * 27 = 1,620 orders (steady volume -> no >30% drop)
        for _ in range(daily_orders):
            oid = f"ord_{seq:06d}"
            cid = f"cust_{seq:06d}"
            c_state = rng.choices(STATES, weights=STATE_WEIGHTS, k=1)[0]

            customers.append(
                {
                    "customer_id": cid,
                    "customer_unique_id": f"cuniq_{seq:06d}",
                    "customer_zip_code_prefix": 20000 + (seq % 70000),
                    "customer_city": f"city_{c_state.lower()}",
                    "customer_state": c_state,
                }
            )

            purchase_dt = base_start + timedelta(days=day, minutes=rng.randint(0, 720))
            approved_dt = purchase_dt + timedelta(hours=2)
            carrier_dt = purchase_dt + timedelta(days=2)
            estimated_dt = (purchase_dt + timedelta(days=12)).replace(hour=0, minute=0, second=0)

            primary_sid = rng.choices(seller_ids, weights=seller_weights, k=1)[0]
            late_prob, base_review, avg_price = seller_profiles[primary_sid]

            is_canceled = rng.random() < 0.018
            status = "canceled" if is_canceled else "delivered"

            if is_canceled:
                delivered_str = ""
                is_late = False
            elif seq in corrupted_indices:
                # Intentional raw timestamp corruption: delivered 48h BEFORE purchase
                delivered_dt = purchase_dt - timedelta(hours=48)
                delivered_str = delivered_dt.strftime("%Y-%m-%d %H:%M:%S")
                is_late = False
            else:
                is_late = rng.random() < late_prob
                actual_days = rng.randint(13, 20) if is_late else rng.randint(4, 11)
                delivered_dt = purchase_dt + timedelta(days=actual_days, hours=3)
                delivered_str = delivered_dt.strftime("%Y-%m-%d %H:%M:%S")

            orders.append(
                {
                    "order_id": oid,
                    "customer_id": cid,
                    "order_status": status,
                    "order_purchase_timestamp": purchase_dt.strftime("%Y-%m-%d %H:%M:%S"),
                    "order_approved_at": approved_dt.strftime("%Y-%m-%d %H:%M:%S"),
                    "order_delivered_carrier_date": "" if is_canceled else carrier_dt.strftime("%Y-%m-%d %H:%M:%S"),
                    "order_delivered_customer_date": delivered_str,
                    "order_estimated_delivery_date": estimated_dt.strftime("%Y-%m-%d %H:%M:%S"),
                }
            )

            # ~5% multi-seller orders to test int_seller_order_facts grain reconciliation
            order_seller_list = [primary_sid]
            if rng.random() < 0.05:
                other_sid = rng.choices(seller_ids, weights=seller_weights, k=1)[0]
                if other_sid != primary_sid:
                    order_seller_list.append(other_sid)

            order_total_gmv = 0.0
            for item_idx, sid in enumerate(order_seller_list, start=1):
                _, _, s_price = seller_profiles[sid]
                price = round(s_price * rng.uniform(0.75, 1.35), 2)
                freight = round(rng.uniform(12.5, 29.5), 2)
                order_total_gmv = round(order_total_gmv + price + freight, 2)
                order_items.append(
                    {
                        "order_id": oid,
                        "order_item_id": item_idx,
                        "product_id": rng.choice(product_ids),
                        "seller_id": sid,
                        "shipping_limit_date": (purchase_dt + timedelta(days=4)).strftime("%Y-%m-%d %H:%M:%S"),
                        "price": f"{price:.2f}",
                        "freight_value": f"{freight:.2f}",
                    }
                )

            order_payments.append(
                {
                    "order_id": oid,
                    "payment_sequential": 1,
                    "payment_type": "credit_card",
                    "payment_installments": rng.choice([1, 2, 3, 6]),
                    "payment_value": f"{order_total_gmv:.2f}",
                }
            )

            if status == "delivered":
                raw_score = base_review - (1.5 if is_late else 0.0) + rng.uniform(-0.45, 0.45)
                score = max(1, min(5, round(raw_score)))
                review_dt = purchase_dt + timedelta(days=15)
                order_reviews.append(
                    {
                        "review_id": f"rev_{seq:06d}",
                        "order_id": oid,
                        "review_score": score,
                        "review_comment_title": "",
                        "review_comment_message": "",
                        "review_creation_date": review_dt.strftime("%Y-%m-%d %H:%M:%S"),
                        "review_answer_timestamp": (review_dt + timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S"),
                    }
                )

            seq += 1

    datasets: dict[str, list[dict[str, object]]] = {
        "product_category_name_translation.csv": translations,
        "olist_sellers_dataset.csv": sellers,
        "olist_products_dataset.csv": products,
        "olist_customers_dataset.csv": customers,
        "olist_orders_dataset.csv": orders,
        "olist_order_items_dataset.csv": order_items,
        "olist_order_payments_dataset.csv": order_payments,
        "olist_order_reviews_dataset.csv": order_reviews,
    }

    counts: dict[str, int] = {}
    for filename, rows in datasets.items():
        path = output_dir / filename
        with path.open("w", newline="", encoding="utf-8") as handle:
            writer = csv.DictWriter(handle, fieldnames=list(rows[0].keys()))
            writer.writeheader()
            writer.writerows(rows)
        counts[filename] = len(rows)

    return counts


if __name__ == "__main__":
    summary = generate_sample_olist()
    for name, count in summary.items():
        print(f"Generated {name}: {count} rows")
