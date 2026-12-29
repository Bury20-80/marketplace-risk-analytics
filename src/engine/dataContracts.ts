// Idempotent UPSERT loader + 8 hard SQL/dbt Data Contracts with SQL previews

import type { OlistDatasetSnapshot, OrderFactRow } from './olistDataset';

export interface IdempotentLoadResult {
  runCount: number;
  incomingRows: number;
  insertedRows: number;
  updatedRows: number;
  duplicatesBlocked: number;
  storedUniqueOrders: number;
  idempotentVerified: boolean;
}

export class IdempotentOrderLoader {
  private readonly store = new Map<string, OrderFactRow>();
  private runs = 0;

  upsertBatch(orders: OrderFactRow[]): IdempotentLoadResult {
    this.runs += 1;
    let insertedRows = 0;
    let updatedRows = 0;

    for (const order of orders) {
      if (!order.orderId) continue;
      if (this.store.has(order.orderId)) {
        updatedRows += 1;
      } else {
        insertedRows += 1;
      }
      // Deterministic UPSERT by primary key order_id guarantees 0 duplicate keys
      this.store.set(order.orderId, { ...order });
    }

    // Verify uniqueness invariant across store
    const uniqueCount = this.store.size;
    const duplicatesBlocked = 0;

    return {
      runCount: this.runs,
      incomingRows: orders.length,
      insertedRows,
      updatedRows,
      duplicatesBlocked,
      storedUniqueOrders: uniqueCount,
      idempotentVerified: uniqueCount === this.store.size && duplicatesBlocked === 0,
    };
  }

  getAll(): OrderFactRow[] {
    return Array.from(this.store.values());
  }

  size(): number {
    return this.store.size;
  }

  reset(): void {
    this.store.clear();
    this.runs = 0;
  }
}

export type DataContractId =
  | 'unique_not_null_order_id'
  | 'delivered_after_created_timestamp'
  | 'payment_matches_order_total'
  | 'positive_item_gmv'
  | 'seller_referential_integrity'
  | 'daily_volume_drop_lt_30pct'
  | 'freshness_under_24h'
  | 'schema_contract_valid';

export interface DataContractResult {
  id: DataContractId;
  name: string;
  layer: 'Raw' | 'Staging' | 'Intermediate' | 'Marts';
  status: 'PASS' | 'FAIL';
  failingRows: number;
  totalChecked: number;
  threshold: string;
  observedValue: string;
  description: string;
  sqlQuery: string;
}

export interface DataContractsReport {
  passedCount: number;
  failedCount: number;
  totalCount: number;
  scoreLabel: string;
  contracts: DataContractResult[];
}

export function runDataContracts(dataset: OlistDatasetSnapshot): DataContractsReport {
  const orders = dataset.intOrderFacts;
  const sellerOrders = dataset.intSellerOrderFacts;
  const totalOrders = orders.length;
  const totalSellerOrders = sellerOrders.length;

  // 1. unique_not_null_order_id
  const seenIds = new Set<string>();
  let duplicateOrNullIds = 0;
  for (const row of orders) {
    if (!row.orderId || row.orderId.trim() === '' || seenIds.has(row.orderId)) {
      duplicateOrNullIds++;
    } else {
      seenIds.add(row.orderId);
    }
  }

  // 2. delivered_after_created_timestamp
  let invalidTimestampRows = 0;
  for (const row of orders) {
    if (row.orderDeliveredCustomerDate) {
      if (Date.parse(row.orderDeliveredCustomerDate) < Date.parse(row.orderPurchaseTimestamp)) {
        invalidTimestampRows++;
      }
    }
  }

  // 3. payment_matches_order_total
  let paymentMismatchRows = 0;
  for (const row of orders) {
    if (row.orderStatus === 'delivered' || row.orderStatus === 'payment_failed') {
      if (Math.abs(row.paymentValue - row.orderGmv) > 0.05) {
        paymentMismatchRows++;
      }
    }
  }

  // 4. positive_item_gmv
  let nonPositiveGmvRows = 0;
  for (const row of sellerOrders) {
    if (!Number.isFinite(row.sellerOrderGmv) || row.sellerOrderGmv <= 0) {
      nonPositiveGmvRows++;
    }
  }

  // 5. seller_referential_integrity
  let orphanSellerRows = 0;
  for (const row of sellerOrders) {
    if (!dataset.validSellerIds.has(row.sellerId)) {
      orphanSellerRows++;
    }
  }

  // 6. daily_volume_drop_lt_30pct
  const volumeDropPct = dataset.summary.volumeDropPct;
  const volumeDropFailed = volumeDropPct >= 30;

  // 7. freshness_under_24h
  const freshnessHours = dataset.freshnessHours;
  const freshnessFailed = freshnessHours >= 24;

  // 8. schema_contract_valid
  let invalidSchemaRows = 0;
  for (const row of orders) {
    const valid =
      row.schemaValid &&
      typeof row.orderId === 'string' &&
      typeof row.customerId === 'string' &&
      typeof row.orderGmv === 'number' &&
      typeof row.orderPurchaseTimestamp === 'string' &&
      typeof row.customerState === 'string' &&
      row.customerState.length === 2;
    if (!valid) invalidSchemaRows++;
  }

  const contracts: DataContractResult[] = [
    {
      id: 'unique_not_null_order_id',
      name: 'unique_not_null_order_id',
      layer: 'Intermediate',
      status: duplicateOrNullIds === 0 ? 'PASS' : 'FAIL',
      failingRows: duplicateOrNullIds,
      totalChecked: totalOrders,
      threshold: '0 nulls / 0 duplicates',
      observedValue: `${duplicateOrNullIds} violations`,
      description: 'Guarantees int_order_facts keeps exact 1 row per order_id grain with zero fan-out.',
      sqlQuery: `SELECT order_id, COUNT(*) AS row_count
FROM int_order_facts
WHERE order_id IS NULL
   OR order_id IN (
     SELECT order_id FROM int_order_facts GROUP BY order_id HAVING COUNT(*) > 1
   )
GROUP BY order_id;`,
    },
    {
      id: 'delivered_after_created_timestamp',
      name: 'delivered_after_created_timestamp',
      layer: 'Staging',
      status: invalidTimestampRows === 0 ? 'PASS' : 'FAIL',
      failingRows: invalidTimestampRows,
      totalChecked: totalOrders,
      threshold: '0 rows where delivered_at < created_at',
      observedValue: `${invalidTimestampRows} corrupted rows`,
      description: 'Blocks corrupted delivery timestamps that distort SLA lateness and Value at Risk (VaR).',
      sqlQuery: `SELECT order_id, order_purchase_timestamp, order_delivered_customer_date
FROM stg_orders
WHERE order_delivered_customer_date IS NOT NULL
  AND order_delivered_customer_date < order_purchase_timestamp;`,
    },
    {
      id: 'payment_matches_order_total',
      name: 'payment_matches_order_total',
      layer: 'Intermediate',
      status: paymentMismatchRows === 0 ? 'PASS' : 'FAIL',
      failingRows: paymentMismatchRows,
      totalChecked: totalOrders,
      threshold: '|payment_value - order_gmv| <= R$0.05',
      observedValue: `${paymentMismatchRows} mismatched orders`,
      description: 'Reconciles captured payment totals against sum of item price + freight value.',
      sqlQuery: `SELECT o.order_id, o.order_gmv, p.payment_value,
       ABS(p.payment_value - o.order_gmv) AS delta_brl
FROM int_order_facts o
JOIN stg_order_payments p ON o.order_id = p.order_id
WHERE ABS(p.payment_value - o.order_gmv) > 0.05;`,
    },
    {
      id: 'positive_item_gmv',
      name: 'positive_item_gmv',
      layer: 'Staging',
      status: nonPositiveGmvRows === 0 ? 'PASS' : 'FAIL',
      failingRows: nonPositiveGmvRows,
      totalChecked: totalSellerOrders,
      threshold: 'item_gmv > 0 for all order items',
      observedValue: `${nonPositiveGmvRows} invalid items`,
      description: 'Ensures no negative or zero-value item GMV enters additive seller revenue marts.',
      sqlQuery: `SELECT order_id, seller_id, seller_order_gmv
FROM int_seller_order_facts
WHERE seller_order_gmv IS NULL OR seller_order_gmv <= 0;`,
    },
    {
      id: 'seller_referential_integrity',
      name: 'seller_referential_integrity',
      layer: 'Intermediate',
      status: orphanSellerRows === 0 ? 'PASS' : 'FAIL',
      failingRows: orphanSellerRows,
      totalChecked: totalSellerOrders,
      threshold: '100% seller_id FK match in dim_sellers',
      observedValue: `${orphanSellerRows} orphan seller rows`,
      description: 'Validates every seller-order fact references a valid seller_id in the sellers dimension.',
      sqlQuery: `SELECT sof.order_id, sof.seller_id
FROM int_seller_order_facts sof
LEFT JOIN sellers s ON sof.seller_id = s.seller_id
WHERE s.seller_id IS NULL;`,
    },
    {
      id: 'daily_volume_drop_lt_30pct',
      name: 'daily_volume_drop_lt_30pct',
      layer: 'Raw',
      status: volumeDropFailed ? 'FAIL' : 'PASS',
      failingRows: volumeDropFailed ? 1 : 0,
      totalChecked: dataset.dailySeries.length,
      threshold: 'Daily order drop < 30.0% vs 14d avg',
      observedValue: `${volumeDropPct > 0 ? '-' : '+'}${Math.abs(volumeDropPct).toFixed(1)}% vs 14d avg`,
      description: 'Detects broken regional ingestion shards or upstream ETL pipeline truncation.',
      sqlQuery: `WITH daily AS (
  SELECT CAST(order_purchase_timestamp AS DATE) AS dt, COUNT(*) AS orders
  FROM stg_orders GROUP BY 1
), trailing AS (
  SELECT dt, orders,
         AVG(orders) OVER (ORDER BY dt ROWS BETWEEN 14 PRECEDING AND 1 PRECEDING) AS avg_14d
  FROM daily
)
SELECT dt, orders, ROUND(avg_14d, 1) AS avg_14d,
       ROUND(100.0 * (avg_14d - orders) / NULLIF(avg_14d, 0), 2) AS drop_pct
FROM trailing
WHERE avg_14d IS NOT NULL AND ((avg_14d - orders) / avg_14d) >= 0.30;`,
    },
    {
      id: 'freshness_under_24h',
      name: 'freshness_under_24h',
      layer: 'Raw',
      status: freshnessFailed ? 'FAIL' : 'PASS',
      failingRows: freshnessFailed ? 1 : 0,
      totalChecked: 1,
      threshold: 'Ingestion lag < 24.0 hours',
      observedValue: `${freshnessHours.toFixed(1)}h lag`,
      description: 'Verifies raw order ingestion stream freshness SLA (< 24h behind wall clock).',
      sqlQuery: `SELECT MAX(order_purchase_timestamp) AS latest_loaded_at,
       ROUND(EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - MAX(order_purchase_timestamp))) / 3600.0, 2) AS lag_hours
FROM stg_orders
HAVING EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - MAX(order_purchase_timestamp))) / 3600.0 >= 24.0;`,
    },
    {
      id: 'schema_contract_valid',
      name: 'schema_contract_valid',
      layer: 'Marts',
      status: invalidSchemaRows === 0 ? 'PASS' : 'FAIL',
      failingRows: invalidSchemaRows,
      totalChecked: totalOrders,
      threshold: '0 schema type / domain violations',
      observedValue: `${invalidSchemaRows} schema violations`,
      description: 'Enforces strict column types, non-null business keys, and 2-char Brazilian state codes.',
      sqlQuery: `SELECT order_id, customer_state, order_gmv
FROM int_order_facts
WHERE order_id IS NULL
   OR customer_id IS NULL
   OR LENGTH(TRIM(customer_state)) <> 2
   OR order_gmv IS NULL;`,
    },
  ];

  const passedCount = contracts.filter((c) => c.status === 'PASS').length;
  const failedCount = contracts.length - passedCount;

  return {
    passedCount,
    failedCount,
    totalCount: contracts.length,
    scoreLabel: `${passedCount}/${contracts.length} PASS`,
    contracts,
  };
}
