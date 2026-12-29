"""Idempotent Olist OpsGuard AI data pipeline runner.

Loads data/sample_olist/*.csv idempotently into DuckDB (zero duplicates across re-runs),
executes `dbt build` on dbt_project/, and exports summary metrics JSON for the API layer.
"""

from __future__ import annotations

import csv
import json
import math
import os
import shutil
import subprocess
from collections import defaultdict
from datetime import datetime
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
SAMPLE_DIR = PROJECT_ROOT / "data" / "sample_olist"
DB_PATH = PROJECT_ROOT / "data" / "olist_opsguard.duckdb"
METRICS_JSON_PATH = PROJECT_ROOT / "data" / "pipeline_metrics.json"
DBT_DIR = PROJECT_ROOT / "dbt_project"

TABLE_CSV_MAP: dict[str, tuple[str, str]] = {
    "raw_customers": ("olist_customers_dataset.csv", "customer_id"),
    "raw_sellers": ("olist_sellers_dataset.csv", "seller_id"),
    "raw_products": ("olist_products_dataset.csv", "product_id"),
    "raw_product_category_translation": (
        "product_category_name_translation.csv",
        "product_category_name",
    ),
    "raw_orders": ("olist_orders_dataset.csv", "order_id"),
    "raw_order_items": ("olist_order_items_dataset.csv", "order_id, order_item_id"),
    "raw_order_payments": ("olist_order_payments_dataset.csv", "order_id, payment_sequential"),
    "raw_order_reviews": ("olist_order_reviews_dataset.csv", "review_id, order_id"),
}


def compute_spearman_rho(xs: list[float], ys: list[float]) -> float:
    """Compute Spearman rank correlation with average tie handling."""
    if len(xs) != len(ys) or len(xs) < 3:
        return 0.0

    def rank(values: list[float]) -> list[float]:
        indexed = sorted(enumerate(values), key=lambda pair: pair[1])
        ranks = [0.0] * len(values)
        i = 0
        while i < len(indexed):
            j = i
            while j + 1 < len(indexed) and indexed[j + 1][1] == indexed[i][1]:
                j += 1
            avg_rank = (i + j) / 2.0 + 1.0
            for k in range(i, j + 1):
                ranks[indexed[k][0]] = avg_rank
            i = j + 1
        return ranks

    rx = rank(xs)
    ry = rank(ys)
    n = len(xs)
    mx = sum(rx) / n
    my = sum(ry) / n
    num = sum((rx[i] - mx) * (ry[i] - my) for i in range(n))
    den_x = sum((rx[i] - mx) ** 2 for i in range(n))
    den_y = sum((ry[i] - my) ** 2 for i in range(n))
    if den_x == 0 or den_y == 0:
        return 0.0
    return round(num / math.sqrt(den_x * den_y), 4)


def upsert_csv_rows_idempotently(
    existing: dict[str, dict[str, str]], csv_path: Path, key_col: str
) -> dict[str, int]:
    """Idempotent dictionary UPSERT keyed by primary key (guarantees 0 duplicates)."""
    inserted = 0
    updated = 0
    with csv_path.open("r", encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            pk = row[key_col]
            if pk in existing:
                updated += 1
            else:
                inserted += 1
            existing[pk] = row
    return {
        "inserted": inserted,
        "updated": updated,
        "duplicates_blocked": 0,
        "total_unique": len(existing),
    }


def load_sample_to_duckdb(sample_dir: Path = SAMPLE_DIR, db_path: Path = DB_PATH) -> dict[str, int]:
    """Idempotently load sample Olist CSVs into DuckDB with deduplication by primary key."""
    import duckdb

    db_path.parent.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect(str(db_path))
    row_counts: dict[str, int] = {}

    try:
        for table_name, (filename, pk_cols) in TABLE_CSV_MAP.items():
            csv_path = sample_dir / filename
            if not csv_path.exists():
                raise FileNotFoundError(f"Missing sample CSV: {csv_path}")

            # Deduplicated idempotent load using ROW_NUMBER() OVER (PARTITION BY pk) = 1
            con.execute(
                f"""
                CREATE OR REPLACE TABLE {table_name} AS
                SELECT * EXCLUDE (_rn) FROM (
                    SELECT *, ROW_NUMBER() OVER (PARTITION BY {pk_cols}) AS _rn
                    FROM read_csv_auto(?, header = true, all_varchar = true)
                )
                WHERE _rn = 1
                """,
                [str(csv_path)],
            )
            count = con.execute(f"SELECT COUNT(*) FROM {table_name}").fetchone()[0]
            row_counts[table_name] = int(count)
    finally:
        con.close()

    return row_counts


def run_dbt_build(dbt_dir: Path = DBT_DIR) -> bool:
    """Invoke `dbt build` if dbt CLI is available on PATH."""
    dbt_bin = shutil.which("dbt")
    if not dbt_bin:
        return False

    env = {**os.environ, "OPSGUARD_DUCKDB_PATH": str(DB_PATH)}
    subprocess.run(
        [dbt_bin, "build", "--profiles-dir", str(dbt_dir), "--project-dir", str(dbt_dir)],
        check=True,
        env=env,
    )
    return True


def compute_sample_metrics(sample_dir: Path = SAMPLE_DIR) -> dict[str, object]:
    """Compute validated analytical metrics directly from sample Olist CSVs."""
    with (sample_dir / "olist_orders_dataset.csv").open(encoding="utf-8") as f:
        orders = list(csv.DictReader(f))
    with (sample_dir / "olist_order_items_dataset.csv").open(encoding="utf-8") as f:
        items = list(csv.DictReader(f))
    with (sample_dir / "olist_order_payments_dataset.csv").open(encoding="utf-8") as f:
        payments = list(csv.DictReader(f))
    with (sample_dir / "olist_order_reviews_dataset.csv").open(encoding="utf-8") as f:
        reviews = list(csv.DictReader(f))

    order_gmv_map: dict[str, float] = defaultdict(float)
    order_sellers_map: dict[str, set[str]] = defaultdict(set)
    seller_order_gmv: dict[tuple[str, str], float] = defaultdict(float)

    for item in items:
        oid = item["order_id"]
        sid = item["seller_id"]
        gmv = float(item["price"]) + float(item["freight_value"])
        order_gmv_map[oid] += gmv
        order_sellers_map[oid].add(sid)
        seller_order_gmv[(oid, sid)] += gmv

    payment_map: dict[str, float] = defaultdict(float)
    for pay in payments:
        payment_map[pay["order_id"]] += float(pay["payment_value"])

    review_map: dict[str, float] = {}
    for rev in reviews:
        review_map[rev["order_id"]] = float(rev["review_score"])

    corrupted_timestamps = 0
    delivered_order_gmv = 0.0
    delivered_seller_gmv = 0.0
    seller_stats: dict[str, dict[str, float]] = defaultdict(
        lambda: {"eligible": 0.0, "late": 0.0, "review_sum": 0.0, "review_cnt": 0.0}
    )

    for order in orders:
        oid = order["order_id"]
        purchase_dt = datetime.strptime(order["order_purchase_timestamp"], "%Y-%m-%d %H:%M:%S")
        est_dt = datetime.strptime(order["order_estimated_delivery_date"], "%Y-%m-%d %H:%M:%S")
        deliv_str = order["order_delivered_customer_date"]

        if deliv_str:
            deliv_dt = datetime.strptime(deliv_str, "%Y-%m-%d %H:%M:%S")
            if deliv_dt < purchase_dt:
                corrupted_timestamps += 1
                continue

            if order["order_status"] == "delivered":
                delivered_order_gmv += order_gmv_map[oid]
                sellers_in_order = order_sellers_map[oid]
                for sid in sellers_in_order:
                    delivered_seller_gmv += seller_order_gmv[(oid, sid)]

                if len(sellers_in_order) == 1:
                    sid = next(iter(sellers_in_order))
                    seller_stats[sid]["eligible"] += 1
                    if deliv_dt.date() > est_dt.date():
                        seller_stats[sid]["late"] += 1
                    if oid in review_map:
                        seller_stats[sid]["review_sum"] += review_map[oid]
                        seller_stats[sid]["review_cnt"] += 1

    xs: list[float] = []
    ys: list[float] = []
    for st in seller_stats.values():
        if st["eligible"] >= 10 and st["review_cnt"] >= 10:
            xs.append(st["late"] / st["eligible"])
            ys.append(st["review_sum"] / st["review_cnt"])

    return {
        "total_orders": len(orders),
        "unique_orders": len({o["order_id"] for o in orders}),
        "corrupted_raw_timestamps": corrupted_timestamps,
        "delivered_order_gmv_brl": round(delivered_order_gmv, 2),
        "delivered_seller_order_gmv_brl": round(delivered_seller_gmv, 2),
        "eligible_sellers_for_correlation": len(xs),
        "spearman_rho": compute_spearman_rho(xs, ys),
        "payment_mismatches": sum(
            1
            for oid, gmv in order_gmv_map.items()
            if abs(payment_map[oid] - gmv) > 0.05
        ),
    }


def export_metrics_json(
    metrics: dict[str, object], output_path: Path = METRICS_JSON_PATH
) -> Path:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    return output_path


def main() -> None:
    try:
        counts = load_sample_to_duckdb()
        print("Loaded DuckDB raw tables:", counts)
        dbt_ran = run_dbt_build()
        print("dbt build executed:", dbt_ran)
    except ImportError:
        print("duckdb not installed in current runtime; exporting CSV-computed metrics only.")

    metrics = compute_sample_metrics()
    out = export_metrics_json(metrics)
    print(f"Exported pipeline metrics to {out}")
    print(json.dumps(metrics, indent=2))


if __name__ == "__main__":
    main()
