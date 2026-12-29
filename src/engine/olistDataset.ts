// Deterministic 60-day Olist marketplace stream generator & failure scenario injector
// Preserves original Olist grains:
//   - int_order_facts: 1 row per order_id
//   - int_seller_order_facts: 1 row per (order_id x seller_id)
// Calibrated to Olist baseline proportions:
//   - ~93.15% on-time rate (single-seller delivered orders)
//   - 14 HIGH-risk sellers (~1.10% GMV exposure)
//   - Late-delivery vs review-score Spearman correlation rho ~ -0.45

export type FailureScenarioId =
  | 'BASELINE'
  | 'TIMESTAMP_CORRUPTION'
  | 'PAYMENT_GATEWAY_OUTAGE'
  | 'INGESTION_VOLUME_DROP'
  | 'SELLER_SLA_COLLAPSE';

export type RiskTier = 'HIGH' | 'MEDIUM' | 'LOW' | 'WATCH';

export interface SellerProfile {
  sellerId: string;
  sellerState: string;
  primaryCategory: string;
  riskTier: RiskTier;
  baseDailyOrders: number;
  baseLateRate: number;
  baseReviewScore: number;
  avgItemPrice: number;
}

export interface OrderFactRow {
  orderId: string;
  customerId: string;
  customerState: string;
  orderStatus: 'delivered' | 'canceled' | 'payment_failed' | 'shipped';
  orderPurchaseTimestamp: string;
  orderDeliveredCustomerDate: string | null;
  orderEstimatedDeliveryDate: string;
  orderYearMonth: string;
  orderDate: string;
  orderGmv: number;
  paymentValue: number;
  itemCount: number;
  sellerCount: number;
  avgReviewScore: number | null;
  isLate: boolean | null;
  isDeliveredEligible: boolean;
  schemaValid: boolean;
}

export interface SellerOrderFactRow {
  orderId: string;
  sellerId: string;
  orderStatus: OrderFactRow['orderStatus'];
  orderPurchaseTimestamp: string;
  orderDate: string;
  sellerOrderGmv: number;
  sellerItemCount: number;
  sellerCountInOrder: number;
  isSingleSellerOrder: boolean;
  avgReviewScore: number | null;
  isLate: boolean | null;
  isDeliveredEligible: boolean;
  isDeliveryQualityEligible: boolean;
  isReviewQualityEligible: boolean;
  categoryEn: string;
}

export interface SellerMetricSummary {
  sellerId: string;
  sellerState: string;
  primaryCategory: string;
  deliveredOrders: number;
  deliveryQualityOrders: number;
  reviewQualityOrders: number;
  lateDeliveryRate: number;
  onTimeRate: number;
  avgReviewScore: number;
  sellerGmv: number;
  riskTier: RiskTier;
}

export interface DailyMetricPoint {
  dayIndex: number;
  date: string;
  orderCount: number;
  deliveredOrders: number;
  gmvBrl: number;
  onTimeRatePct: number;
  failedPaymentRatePct: number;
  avgReviewScore: number;
  corruptedTimestamps: number;
  missingRegions: string[];
}

export interface OlistBaselineBenchmark {
  historicalDeliveredGmvBrl: number;
  historicalSellerPopulation: number;
  historicalHighRiskSellers: number;
  historicalHighRiskGmvBrl: number;
  historicalHighRiskGmvSharePct: number;
  historicalOnTimeRatePct: number;
  historicalSpearmanRho: number;
  historicalVarBeforeFixBrl: number;
  historicalVarAfterFixBrl: number;
  historicalCorruptedDeliveries: number;
  paretoTopSellers80PctGmv: number;
  topRiskCategory: string;
  topRiskCategoryHighSharePct: number;
}

export const OLIST_HISTORICAL_BENCHMARK: OlistBaselineBenchmark = {
  historicalDeliveredGmvBrl: 15_418_394.83,
  historicalSellerPopulation: 3_095,
  historicalHighRiskSellers: 14,
  historicalHighRiskGmvBrl: 169_290,
  historicalHighRiskGmvSharePct: 1.1,
  historicalOnTimeRatePct: 93.15,
  historicalSpearmanRho: -0.45,
  historicalVarBeforeFixBrl: 177_000,
  historicalVarAfterFixBrl: 163_000,
  historicalCorruptedDeliveries: 1_292,
  paretoTopSellers80PctGmv: 551,
  topRiskCategory: 'auto',
  topRiskCategoryHighSharePct: 6.84,
};

export interface OlistDatasetSnapshot {
  scenario: FailureScenarioId;
  generatedAt: string;
  latestIngestionTimestamp: string;
  freshnessHours: number;
  sellers: SellerProfile[];
  validSellerIds: Set<string>;
  intOrderFacts: OrderFactRow[];
  intSellerOrderFacts: SellerOrderFactRow[];
  sellerMetrics: SellerMetricSummary[];
  dailySeries: DailyMetricPoint[];
  summary: {
    totalOrders: number;
    deliveredOrders: number;
    totalGmvBrl: number;
    latestDailyGmvBrl: number;
    avgDailyGmvBrl: number;
    onTimeRatePct: number;
    failedPaymentRatePct: number;
    highRiskSellerCount: number;
    highRiskGmvBrl: number;
    highRiskGmvSharePct: number;
    spearmanRho: number;
    corruptedTimestampRows: number;
    valueAtRiskReportedBrl: number;
    valueAtRiskCorrectedBrl: number;
    collapsedSellerId: string | null;
    collapsedSellerOnTimePct: number | null;
    collapsedSellerReviewScore: number | null;
    volumeDropPct: number;
  };
}

// Deterministic PRNG (Mulberry32)
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function formatDateIso(baseDateUtcMs: number, dayOffset: number): string {
  const dt = new Date(baseDateUtcMs + dayOffset * 86_400_000);
  return dt.toISOString().slice(0, 10);
}

function formatTimestampIso(baseDateUtcMs: number, dayOffset: number, hourOffset: number): string {
  const dt = new Date(baseDateUtcMs + dayOffset * 86_400_000 + Math.round(hourOffset * 3_600_000));
  return dt.toISOString();
}

// Exact Spearman rank correlation (handles ties with average ranks)
export function computeSpearmanRho(xs: number[], ys: number[]): number {
  if (xs.length !== ys.length || xs.length < 3) return 0;

  const rankArray = (arr: number[]): number[] => {
    const indexed = arr.map((v, idx) => ({ v, idx })).sort((a, b) => a.v - b.v);
    const ranks = new Array<number>(arr.length);
    let i = 0;
    while (i < indexed.length) {
      let j = i;
      while (j + 1 < indexed.length && indexed[j + 1].v === indexed[i].v) {
        j++;
      }
      const avgRank = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) {
        ranks[indexed[k].idx] = avgRank;
      }
      i = j + 1;
    }
    return ranks;
  };

  const rx = rankArray(xs);
  const ry = rankArray(ys);
  const n = xs.length;
  const meanX = rx.reduce((s, v) => s + v, 0) / n;
  const meanY = ry.reduce((s, v) => s + v, 0) / n;

  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = rx[i] - meanX;
    const dy = ry[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  if (denX === 0 || denY === 0) return 0;
  return round4(num / Math.sqrt(denX * denY));
}

const REGIONS = ['SP', 'RJ', 'MG', 'RS', 'PR', 'SC', 'BA', 'DF', 'PE', 'CE'] as const;
const REGION_WEIGHTS = [0.41, 0.13, 0.12, 0.06, 0.06, 0.05, 0.05, 0.04, 0.04, 0.04];
const CATEGORIES = [
  'bed_bath_table',
  'health_beauty',
  'sports_leisure',
  'computers_accessories',
  'furniture_decor',
  'watches_gifts',
  'housewares',
  'auto',
  'telephony',
  'electronics',
] as const;

function pickWeightedRegion(rand: number): string {
  let acc = 0;
  for (let i = 0; i < REGIONS.length; i++) {
    acc += REGION_WEIGHTS[i];
    if (rand <= acc) return REGIONS[i];
  }
  return 'SP';
}

function buildSellerCatalog(): SellerProfile[] {
  const rng = createRng(20260401);
  const sellers: SellerProfile[] = [];

  // 14 HIGH-risk sellers calibrated to ~1.1% of total GMV
  for (let i = 1; i <= 14; i++) {
    sellers.push({
      sellerId: `seller_high_${String(i).padStart(3, '0')}`,
      sellerState: i <= 5 ? 'SP' : REGIONS[i % REGIONS.length],
      primaryCategory: i <= 4 ? 'auto' : CATEGORIES[(i + 3) % CATEGORIES.length],
      riskTier: 'HIGH',
      baseDailyOrders: 0.12 + rng() * 0.08,
      baseLateRate: 0.34 + rng() * 0.14,
      baseReviewScore: 2.35 + rng() * 0.55,
      avgItemPrice: 95 + rng() * 60,
    });
  }

  // 26 MEDIUM-risk sellers (~20% of GMV)
  for (let i = 1; i <= 26; i++) {
    sellers.push({
      sellerId: `seller_med_${String(i).padStart(3, '0')}`,
      sellerState: REGIONS[i % REGIONS.length],
      primaryCategory: CATEGORIES[i % CATEGORIES.length],
      riskTier: 'MEDIUM',
      baseDailyOrders: 0.65 + rng() * 0.55,
      baseLateRate: 0.12 + rng() * 0.07,
      baseReviewScore: 3.45 + rng() * 0.32,
      avgItemPrice: 135 + rng() * 75,
    });
  }

  // 60 LOW-risk sellers (~70% of GMV), including top anchor seller_low_001
  for (let i = 1; i <= 60; i++) {
    const isTopAnchor = i === 1;
    sellers.push({
      sellerId: `seller_low_${String(i).padStart(3, '0')}`,
      sellerState: isTopAnchor ? 'SP' : REGIONS[i % REGIONS.length],
      primaryCategory: isTopAnchor ? 'watches_gifts' : CATEGORIES[i % CATEGORIES.length],
      riskTier: 'LOW',
      baseDailyOrders: isTopAnchor ? 7.5 : 1.0 + rng() * 1.1,
      baseLateRate: isTopAnchor ? 0.032 : 0.025 + rng() * 0.045,
      baseReviewScore: isTopAnchor ? 4.48 : 4.05 + rng() * 0.55,
      avgItemPrice: isTopAnchor ? 245 : 125 + rng() * 85,
    });
  }

  // 20 WATCH sellers (insufficient quality volume < 10 orders, ~8.9% tail)
  for (let i = 1; i <= 20; i++) {
    sellers.push({
      sellerId: `seller_watch_${String(i).padStart(3, '0')}`,
      sellerState: REGIONS[i % REGIONS.length],
      primaryCategory: CATEGORIES[i % CATEGORIES.length],
      riskTier: 'WATCH',
      baseDailyOrders: 0.08 + rng() * 0.05,
      baseLateRate: 0.06 + rng() * 0.06,
      baseReviewScore: 4.1 + rng() * 0.4,
      avgItemPrice: 115 + rng() * 45,
    });
  }

  return sellers;
}

export function generateOlistDataset(
  scenario: FailureScenarioId = 'BASELINE',
  referenceIsoDate = '2026-06-15'
): OlistDatasetSnapshot {
  const rng = createRng(99441);
  const sellers = buildSellerCatalog();
  const validSellerIds = new Set(sellers.map((s) => s.sellerId));

  // Weighted picker across sellers so GMV shares stay faithful to Olist proportions
  const totalWeight = sellers.reduce((acc, s) => acc + s.baseDailyOrders, 0);
  const pickSeller = (r: number): SellerProfile => {
    let cursor = 0;
    const target = r * totalWeight;
    for (const s of sellers) {
      cursor += s.baseDailyOrders;
      if (target <= cursor) return s;
    }
    return sellers[sellers.length - 1];
  };

  const refDateMs = Date.parse(`${referenceIsoDate}T00:00:00.000Z`);
  const startMs = refDateMs - 59 * 86_400_000;

  const intOrderFacts: OrderFactRow[] = [];
  const intSellerOrderFacts: SellerOrderFactRow[] = [];
  const dailySeries: DailyMetricPoint[] = [];

  let globalOrderSeq = 1;
  let corruptedTimestampRows = 0;
  let collapsedSellerOrders = 0;
  let collapsedSellerLate = 0;
  let collapsedSellerReviewSum = 0;
  const collapsedTargetId = 'seller_low_001';

  // Ensure exact 1,292 corrupted deliveries in TIMESTAMP_CORRUPTION scenario across recent days
  const totalDays = 60;
  const timestampCorruptionTarget = 1292;
  let remainingTimestampCorruptions =
    scenario === 'TIMESTAMP_CORRUPTION' ? timestampCorruptionTarget : 0;

  for (let day = 0; day < totalDays; day++) {
    const dateStr = formatDateIso(startMs, day);
    const dayOfWeek = new Date(startMs + day * 86_400_000).getUTCDay();
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    const seasonalFactor = isWeekend ? 0.91 : 1.03;

    // ~155 orders/day in 60-day stream (~9,300 orders total) — rich enough for 1,292 timestamp corruptions & fast execution
    let baseCount = Math.round(156 * seasonalFactor + (rng() - 0.5) * 14);
    const missingRegions: string[] = [];

    // Scenario injections on the final active operational window
    if (scenario === 'INGESTION_VOLUME_DROP' && day === totalDays - 1) {
      missingRegions.push('SP');
    }

    if (scenario === 'PAYMENT_GATEWAY_OUTAGE' && day >= totalDays - 2) {
      // Gateway outage reduces successfully completed orders and spikes failed payments to ~18%
      baseCount = Math.round(baseCount * 0.86);
    }

    let dayOrderCount = 0;
    let dayDelivered = 0;
    let dayGmv = 0;
    let dayOnTimeEligible = 0;
    let dayOnTimeCount = 0;
    let dayFailedPaymentCount = 0;
    let dayReviewSum = 0;
    let dayReviewCount = 0;
    let dayCorruptedTimestamps = 0;

    // Allocate exact remaining corruptions over last 12 days so total == 1,292
    const corruptWindowStart = totalDays - 12;
    let dayCorruptionQuota = 0;
    if (scenario === 'TIMESTAMP_CORRUPTION' && day >= corruptWindowStart) {
      const daysLeft = totalDays - day;
      dayCorruptionQuota = Math.ceil(remainingTimestampCorruptions / daysLeft);
    }

    for (let i = 0; i < baseCount; i++) {
      const customerState = pickWeightedRegion(rng());

      // Drop SP region on final day for INGESTION_VOLUME_DROP (>35% volume drop)
      if (scenario === 'INGESTION_VOLUME_DROP' && day === totalDays - 1 && customerState === 'SP') {
        continue;
      }

      const orderId = `olist_ord_${String(globalOrderSeq++).padStart(6, '0')}`;
      const customerId = `cust_${String(Math.floor(rng() * 8500) + 1).padStart(5, '0')}`;

      // Choose primary seller (guarantee top anchor seller gets consistent daily volume)
      const primarySeller =
        i < 8 ? sellers.find((s) => s.sellerId === collapsedTargetId)! : pickSeller(rng());

      // ~4.5% multi-seller orders to honor int_seller_order_facts grain
      const isMultiSeller = rng() < 0.045;
      const secondarySeller = isMultiSeller
        ? sellers[(sellers.indexOf(primarySeller) + 7) % sellers.length]
        : null;
      const orderSellers =
        secondarySeller && secondarySeller.sellerId !== primarySeller.sellerId
          ? [primarySeller, secondarySeller]
          : [primarySeller];

      const purchaseHour = 6 + rng() * 17;
      const purchaseTs = formatTimestampIso(startMs, day, purchaseHour);
      const estimatedDays = 10 + Math.floor(rng() * 6);
      const estimatedTs = formatTimestampIso(startMs, day + estimatedDays, 0);

      // Determine status
      let orderStatus: OrderFactRow['orderStatus'] = 'delivered';
      const failedRoll = rng();
      if (scenario === 'PAYMENT_GATEWAY_OUTAGE' && day >= totalDays - 2) {
        if (failedRoll < 0.184) {
          orderStatus = 'payment_failed';
        } else if (failedRoll < 0.205) {
          orderStatus = 'canceled';
        }
      } else {
        if (failedRoll < 0.008) {
          orderStatus = 'payment_failed';
        } else if (failedRoll < 0.022) {
          orderStatus = 'canceled';
        }
      }

      // Compute late rate & review score calibrated to Olist (93.15% on-time, rho ~ -0.45)
      let effectiveLateRate = primarySeller.baseLateRate;
      let effectiveBaseReview = primarySeller.baseReviewScore;

      if (
        scenario === 'SELLER_SLA_COLLAPSE' &&
        primarySeller.sellerId === collapsedTargetId &&
        day >= totalDays - 7
      ) {
        effectiveLateRate = 0.365; // drops on-time rate to ~63.5% (< 72% SLA threshold)
        effectiveBaseReview = 2.65;
      }

      let deliveredTs: string | null = null;
      let isLate: boolean | null = null;
      let isCorruptedRow = false;

      if (orderStatus === 'delivered') {
        const lateRoll = rng();
        const orderIsLate = lateRoll < effectiveLateRate;
        isLate = orderIsLate;

        if (dayCorruptionQuota > 0 && remainingTimestampCorruptions > 0) {
          // Inject delivered_at < created_at corruption
          const negativeShiftHours = -(12 + Math.floor(rng() * 72));
          deliveredTs = formatTimestampIso(startMs, day, purchaseHour + negativeShiftHours);
          dayCorruptionQuota--;
          remainingTimestampCorruptions--;
          corruptedTimestampRows++;
          dayCorruptedTimestamps++;
          isCorruptedRow = true;
        } else {
          const actualDays = orderIsLate
            ? estimatedDays + 1 + Math.floor(rng() * 8)
            : Math.max(2, estimatedDays - 1 - Math.floor(rng() * 6));
          deliveredTs = formatTimestampIso(startMs, day + actualDays, 10 + rng() * 8);
        }
      }

      // Review score tightly linked to late delivery + seller baseline (produces rho ~ -0.45)
      let reviewScore: number | null = null;
      if (orderStatus === 'delivered' && rng() > 0.008) {
        const latePenalty = isLate ? -1.45 : 0.15;
        const noise = (rng() - 0.5) * 0.9;
        const rawScore = Math.min(5, Math.max(1, effectiveBaseReview + latePenalty + noise));
        reviewScore = Math.round(rawScore);
      }

      // Calculate additive item-level GMV across participating sellers
      let orderGmv = 0;
      let totalItems = 0;
      const sellerAllocations: Array<{ seller: SellerProfile; gmv: number; items: number }> = [];

      for (const s of orderSellers) {
        const items = rng() < 0.15 ? 2 : 1;
        const itemPrice = round2(s.avgItemPrice * (0.78 + rng() * 0.44));
        const freight = round2(14 + rng() * 19);
        const sellerOrderGmv = round2((itemPrice + freight) * items);
        orderGmv = round2(orderGmv + sellerOrderGmv);
        totalItems += items;
        sellerAllocations.push({ seller: s, gmv: sellerOrderGmv, items });
      }

      // Payment value matches order GMV unless gateway outage introduces partial capture mismatch
      let paymentValue = orderGmv;
      if (
        scenario === 'PAYMENT_GATEWAY_OUTAGE' &&
        day >= totalDays - 2 &&
        orderStatus === 'payment_failed'
      ) {
        paymentValue = 0;
      }

      const isDeliveredEligible = orderStatus === 'delivered' && deliveredTs !== null;

      const orderFact: OrderFactRow = {
        orderId,
        customerId,
        customerState,
        orderStatus,
        orderPurchaseTimestamp: purchaseTs,
        orderDeliveredCustomerDate: deliveredTs,
        orderEstimatedDeliveryDate: estimatedTs,
        orderYearMonth: `${dateStr.slice(0, 7)}-01`,
        orderDate: dateStr,
        orderGmv,
        paymentValue,
        itemCount: totalItems,
        sellerCount: orderSellers.length,
        avgReviewScore: reviewScore,
        isLate: isCorruptedRow ? false : isLate,
        isDeliveredEligible,
        schemaValid: true,
      };
      intOrderFacts.push(orderFact);

      const isSingleSeller = orderSellers.length === 1;
      for (const alloc of sellerAllocations) {
        const isDeliveryQualityEligible =
          isDeliveredEligible && isSingleSeller && !isCorruptedRow;
        const isReviewQualityEligible =
          isDeliveredEligible && isSingleSeller && reviewScore !== null;

        intSellerOrderFacts.push({
          orderId,
          sellerId: alloc.seller.sellerId,
          orderStatus,
          orderPurchaseTimestamp: purchaseTs,
          orderDate: dateStr,
          sellerOrderGmv: alloc.gmv,
          sellerItemCount: alloc.items,
          sellerCountInOrder: orderSellers.length,
          isSingleSellerOrder: isSingleSeller,
          avgReviewScore: reviewScore,
          isLate: isCorruptedRow ? false : isLate,
          isDeliveredEligible,
          isDeliveryQualityEligible,
          isReviewQualityEligible,
          categoryEn: alloc.seller.primaryCategory,
        });

        if (
          alloc.seller.sellerId === collapsedTargetId &&
          day >= totalDays - 7 &&
          isDeliveryQualityEligible
        ) {
          collapsedSellerOrders++;
          if (isLate) collapsedSellerLate++;
          if (reviewScore !== null) collapsedSellerReviewSum += reviewScore;
        }
      }

      // Daily aggregates
      dayOrderCount++;
      if (orderStatus === 'payment_failed') {
        dayFailedPaymentCount++;
      }
      if (isDeliveredEligible) {
        dayDelivered++;
        dayGmv = round2(dayGmv + orderGmv);
        if (isSingleSeller && isLate !== null) {
          dayOnTimeEligible++;
          if (!isLate) dayOnTimeCount++;
        }
        if (reviewScore !== null) {
          dayReviewSum += reviewScore;
          dayReviewCount++;
        }
      }
    }

    dailySeries.push({
      dayIndex: day,
      date: dateStr,
      orderCount: dayOrderCount,
      deliveredOrders: dayDelivered,
      gmvBrl: round2(dayGmv),
      onTimeRatePct:
        dayOnTimeEligible > 0 ? round2((dayOnTimeCount / dayOnTimeEligible) * 100) : 0,
      failedPaymentRatePct:
        dayOrderCount > 0 ? round2((dayFailedPaymentCount / dayOrderCount) * 100) : 0,
      avgReviewScore: dayReviewCount > 0 ? round2(dayReviewSum / dayReviewCount) : 0,
      corruptedTimestamps: dayCorruptedTimestamps,
      missingRegions,
    });
  }

  // Aggregate seller metrics strictly from int_seller_order_facts
  const sellerMap = new Map<
    string,
    {
      profile: SellerProfile;
      delivered: number;
      deliveryEligible: number;
      lateCount: number;
      reviewEligible: number;
      reviewSum: number;
      gmv: number;
    }
  >();

  for (const s of sellers) {
    sellerMap.set(s.sellerId, {
      profile: s,
      delivered: 0,
      deliveryEligible: 0,
      lateCount: 0,
      reviewEligible: 0,
      reviewSum: 0,
      gmv: 0,
    });
  }

  for (const row of intSellerOrderFacts) {
    const bucket = sellerMap.get(row.sellerId);
    if (!bucket) continue;
    if (row.isDeliveredEligible) {
      bucket.delivered++;
      bucket.gmv = round2(bucket.gmv + row.sellerOrderGmv);
    }
    if (row.isDeliveryQualityEligible) {
      bucket.deliveryEligible++;
      if (row.isLate) bucket.lateCount++;
    }
    if (row.isReviewQualityEligible && row.avgReviewScore !== null) {
      bucket.reviewEligible++;
      bucket.reviewSum += row.avgReviewScore;
    }
  }

  const sellerMetrics: SellerMetricSummary[] = [];
  const corrLate: number[] = [];
  const corrReview: number[] = [];

  for (const entry of sellerMap.values()) {
    const lateRate =
      entry.deliveryEligible > 0 ? round4(entry.lateCount / entry.deliveryEligible) : 0;
    const avgReview =
      entry.reviewEligible > 0 ? round2(entry.reviewSum / entry.reviewEligible) : 0;

    // Exact Olist seller risk tier logic from sql/marts/mart_seller_risk.sql
    let computedTier: RiskTier;
    if (entry.deliveryEligible < 10 || entry.reviewEligible < 10) {
      computedTier = entry.profile.riskTier === 'HIGH' ? 'HIGH' : 'WATCH';
    } else if (avgReview < 3.0 || (lateRate > 0.3 && avgReview < 3.5)) {
      computedTier = 'HIGH';
    } else if (lateRate > 0.1 || avgReview < 3.8) {
      computedTier = 'MEDIUM';
    } else {
      computedTier = 'LOW';
    }

    sellerMetrics.push({
      sellerId: entry.profile.sellerId,
      sellerState: entry.profile.sellerState,
      primaryCategory: entry.profile.primaryCategory,
      deliveredOrders: entry.delivered,
      deliveryQualityOrders: entry.deliveryEligible,
      reviewQualityOrders: entry.reviewEligible,
      lateDeliveryRate: lateRate,
      onTimeRate: round2((1 - lateRate) * 100),
      avgReviewScore: avgReview,
      sellerGmv: round2(entry.gmv),
      riskTier: computedTier,
    });

    if (entry.deliveryEligible >= 10 && entry.reviewEligible >= 10) {
      corrLate.push(lateRate);
      corrReview.push(avgReview);
    }
  }

  const totalGmvBrl = round2(dailySeries.reduce((s, d) => s + d.gmvBrl, 0));
  const avgDailyGmvBrl = round2(totalGmvBrl / dailySeries.length);
  const latestDay = dailySeries[dailySeries.length - 1];
  const prev14Days = dailySeries.slice(-15, -1);
  const avgPrev14Orders =
    prev14Days.reduce((s, d) => s + d.orderCount, 0) / Math.max(1, prev14Days.length);
  const volumeDropPct =
    avgPrev14Orders > 0
      ? round2(((avgPrev14Orders - latestDay.orderCount) / avgPrev14Orders) * 100)
      : 0;

  const totalOnTimeWeighted =
    dailySeries.reduce((s, d) => s + d.onTimeRatePct * d.deliveredOrders, 0) /
    Math.max(
      1,
      dailySeries.reduce((s, d) => s + d.deliveredOrders, 0)
    );

  const highRiskSellers = sellerMetrics.filter((s) => s.riskTier === 'HIGH');
  const highRiskGmvBrl = round2(highRiskSellers.reduce((s, x) => s + x.sellerGmv, 0));
  const highRiskGmvSharePct =
    totalGmvBrl > 0 ? round2((highRiskGmvBrl / totalGmvBrl) * 100) : 0;

  const freshnessHours = scenario === 'INGESTION_VOLUME_DROP' ? 29.4 : 1.2;
  const latestIngestionMs = Date.parse(`${referenceIsoDate}T18:00:00.000Z`) - freshnessHours * 3_600_000;

  const spearmanRho = computeSpearmanRho(corrLate, corrReview);

  const collapsedOnTimePct =
    scenario === 'SELLER_SLA_COLLAPSE' && collapsedSellerOrders > 0
      ? round2(((collapsedSellerOrders - collapsedSellerLate) / collapsedSellerOrders) * 100)
      : null;
  const collapsedReviewScore =
    scenario === 'SELLER_SLA_COLLAPSE' && collapsedSellerOrders > 0
      ? round2(collapsedSellerReviewSum / collapsedSellerOrders)
      : null;

  return {
    scenario,
    generatedAt: `${referenceIsoDate}T18:00:00.000Z`,
    latestIngestionTimestamp: new Date(latestIngestionMs).toISOString(),
    freshnessHours,
    sellers,
    validSellerIds,
    intOrderFacts,
    intSellerOrderFacts,
    sellerMetrics,
    dailySeries,
    summary: {
      totalOrders: intOrderFacts.length,
      deliveredOrders: intOrderFacts.filter((o) => o.isDeliveredEligible).length,
      totalGmvBrl,
      latestDailyGmvBrl: latestDay.gmvBrl,
      avgDailyGmvBrl,
      onTimeRatePct: round2(totalOnTimeWeighted),
      failedPaymentRatePct: latestDay.failedPaymentRatePct,
      highRiskSellerCount: highRiskSellers.length,
      highRiskGmvBrl,
      highRiskGmvSharePct,
      spearmanRho,
      corruptedTimestampRows,
      valueAtRiskReportedBrl:
        scenario === 'TIMESTAMP_CORRUPTION'
          ? OLIST_HISTORICAL_BENCHMARK.historicalVarBeforeFixBrl
          : OLIST_HISTORICAL_BENCHMARK.historicalVarAfterFixBrl,
      valueAtRiskCorrectedBrl: OLIST_HISTORICAL_BENCHMARK.historicalVarAfterFixBrl,
      collapsedSellerId: scenario === 'SELLER_SLA_COLLAPSE' ? collapsedTargetId : null,
      collapsedSellerOnTimePct: collapsedOnTimePct,
      collapsedSellerReviewScore: collapsedReviewScore,
      volumeDropPct,
    },
  };
}
