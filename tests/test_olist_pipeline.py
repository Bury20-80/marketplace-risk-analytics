"""Automated test suite for Olist OpsGuard AI data pipeline (pytest & unittest compatible).

Covers idempotency, Olist CSV schema contracts, intentional timestamp anomaly detection,
dual-grain GMV reconciliation, seller risk tier rules, Spearman correlation, and DuckDB load.
"""

from __future__ import annotations

import csv
import importlib.util
import json
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from scripts.run_pipeline import (  # noqa: E402
    compute_sample_metrics,
    compute_spearman_rho,
    export_metrics_json,
    upsert_csv_rows_idempotently,
)

SAMPLE_DIR = PROJECT_ROOT / "data" / "sample_olist"
DBT_DIR = PROJECT_ROOT / "dbt_project"


class TestOlistOpsGuardPipeline(unittest.TestCase):
    def test_01_sample_olist_files_exist(self) -> None:
        expected = [
            "olist_customers_dataset.csv",
            "olist_sellers_dataset.csv",
            "olist_products_dataset.csv",
            "product_category_name_translation.csv",
            "olist_orders_dataset.csv",
            "olist_order_items_dataset.csv",
            "olist_order_payments_dataset.csv",
            "olist_order_reviews_dataset.csv",
        ]
        for filename in expected:
            self.assertTrue((SAMPLE_DIR / filename).exists(), f"Missing {filename}")

    def test_02_orders_schema_contract_columns(self) -> None:
        with (SAMPLE_DIR / "olist_orders_dataset.csv").open(encoding="utf-8") as handle:
            reader = csv.DictReader(handle)
            required = {
                "order_id",
                "customer_id",
                "order_status",
                "order_purchase_timestamp",
                "order_delivered_customer_date",
                "order_estimated_delivery_date",
            }
            self.assertTrue(required.issubset(set(reader.fieldnames or [])))
            rows = list(reader)
            self.assertGreaterEqual(len(rows), 1500)

    def test_03_idempotent_upsert_zero_duplicates(self) -> None:
        orders_csv = SAMPLE_DIR / "olist_orders_dataset.csv"
        store: dict[str, dict[str, str]] = {}

        first = upsert_csv_rows_idempotently(store, orders_csv, "order_id")
        second = upsert_csv_rows_idempotently(store, orders_csv, "order_id")

        self.assertGreaterEqual(first["inserted"], 1500)
        self.assertEqual(first["updated"], 0)
        self.assertEqual(second["inserted"], 0)
        self.assertEqual(second["updated"], first["inserted"])
        self.assertEqual(second["duplicates_blocked"], 0)
        self.assertEqual(second["total_unique"], first["total_unique"])

    def test_04_intentional_raw_timestamp_anomalies_present_for_dbt_detection(self) -> None:
        anomalies = 0
        with (SAMPLE_DIR / "olist_orders_dataset.csv").open(encoding="utf-8") as handle:
            for row in csv.DictReader(handle):
                if row["order_delivered_customer_date"]:
                    created = datetime.strptime(
                        row["order_purchase_timestamp"], "%Y-%m-%d %H:%M:%S"
                    )
                    delivered = datetime.strptime(
                        row["order_delivered_customer_date"], "%Y-%m-%d %H:%M:%S"
                    )
                    if delivered < created:
                        anomalies += 1
        self.assertEqual(anomalies, 15)

    def test_05_dual_grain_gmv_reconciliation(self) -> None:
        metrics = compute_sample_metrics(SAMPLE_DIR)
        order_gmv = float(metrics["delivered_order_gmv_brl"])
        seller_order_gmv = float(metrics["delivered_seller_order_gmv_brl"])
        self.assertGreater(order_gmv, 100_000.0)
        self.assertAlmostEqual(order_gmv, seller_order_gmv, places=2)

    def test_06_positive_item_gmv_contract(self) -> None:
        with (SAMPLE_DIR / "olist_order_items_dataset.csv").open(encoding="utf-8") as handle:
            for row in csv.DictReader(handle):
                item_gmv = float(row["price"]) + float(row["freight_value"])
                self.assertGreater(item_gmv, 0.0)

    def test_07_seller_referential_integrity(self) -> None:
        with (SAMPLE_DIR / "olist_sellers_dataset.csv").open(encoding="utf-8") as handle:
            valid_sellers = {r["seller_id"] for r in csv.DictReader(handle)}

        with (SAMPLE_DIR / "olist_order_items_dataset.csv").open(encoding="utf-8") as handle:
            for row in csv.DictReader(handle):
                self.assertIn(row["seller_id"], valid_sellers)

    def test_08_payment_matches_order_total_contract(self) -> None:
        metrics = compute_sample_metrics(SAMPLE_DIR)
        self.assertEqual(metrics["payment_mismatches"], 0)

    def test_09_spearman_correlation_is_negative(self) -> None:
        metrics = compute_sample_metrics(SAMPLE_DIR)
        rho = float(metrics["spearman_rho"])
        self.assertGreaterEqual(int(metrics["eligible_sellers_for_correlation"]), 15)
        self.assertLess(rho, -0.35)

    def test_10_spearman_helper_exact_monotonic_value(self) -> None:
        rho = compute_spearman_rho([0.05, 0.12, 0.25, 0.40], [4.6, 4.1, 3.3, 2.5])
        self.assertEqual(rho, -1.0)

    def test_11_dbt_project_models_and_tests_present(self) -> None:
        required_paths = [
            DBT_DIR / "dbt_project.yml",
            DBT_DIR / "profiles.yml",
            DBT_DIR / "models" / "schema.yml",
            DBT_DIR / "models" / "intermediate" / "int_order_facts.sql",
            DBT_DIR / "models" / "intermediate" / "int_seller_order_facts.sql",
            DBT_DIR / "models" / "marts" / "mart_seller_risk.sql",
            DBT_DIR / "tests" / "assert_delivered_after_created.sql",
            DBT_DIR / "tests" / "assert_payment_matches_gmv.sql",
            DBT_DIR / "tests" / "assert_no_volume_drop.sql",
        ]
        for path in required_paths:
            self.assertTrue(path.exists(), f"Missing dbt file: {path}")

    def test_12_export_metrics_json_and_optional_duckdb_idempotency(self) -> None:
        metrics = compute_sample_metrics(SAMPLE_DIR)
        with tempfile.TemporaryDirectory() as tmpdir:
            out_path = Path(tmpdir) / "metrics.json"
            export_metrics_json(metrics, out_path)
            loaded = json.loads(out_path.read_text(encoding="utf-8"))
            self.assertEqual(loaded["total_orders"], loaded["unique_orders"])
            self.assertEqual(loaded["corrupted_raw_timestamps"], 15)

            if importlib.util.find_spec("duckdb") is not None:
                from scripts.run_pipeline import load_sample_to_duckdb

                db_file = Path(tmpdir) / "test.duckdb"
                run1 = load_sample_to_duckdb(SAMPLE_DIR, db_file)
                run2 = load_sample_to_duckdb(SAMPLE_DIR, db_file)
                self.assertEqual(run1, run2)


if __name__ == "__main__":
    unittest.main()
