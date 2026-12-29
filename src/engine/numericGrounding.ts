// Numeric Grounding Verifier — Hard zero-hallucination guardrail
// Extracts all numeric values, currency amounts (R$, PLN), and percentages from AI output
// and verifies each against SQL/mart-sourced allowedMetrics within a 0.5% rounding tolerance.

export interface GroundedNumberEntry {
  rawToken: string;
  parsedValue: number;
  matchedMetricKey: string | null;
  matchedMetricValue: number | null;
  status: 'VERIFIED' | 'REJECTED';
}

export interface NumericGroundingAudit {
  passed: boolean;
  hallucinationRate: number;
  totalNumbersChecked: number;
  verifiedNumbers: GroundedNumberEntry[];
  ungroundedNumbers: GroundedNumberEntry[];
}

interface AllowedNumberEntry {
  key: string;
  value: number;
}

function parseFormattedNumber(rawNumber: string, suffix?: string): number | null {
  const cleaned = rawNumber.replace(/,/g, '').trim();
  if (!cleaned || cleaned === '-' || cleaned === '.') return null;
  const base = Number(cleaned);
  if (!Number.isFinite(base)) return null;

  const mult = suffix ? suffix.toUpperCase() : '';
  if (mult === 'K') return base * 1_000;
  if (mult === 'M') return base * 1_000_000;
  if (mult === 'B') return base * 1_000_000_000;
  return base;
}

function stripNonMetricTokens(text: string): string {
  // Remove ISO dates (e.g. 2026-06-15), ISO timestamps, and structured IDs (e.g. INC-DQ-TS-2026-06-15, seller_low_001, olist_ord_000123)
  return text
    .replace(/\b\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)?\b/g, ' ')
    .replace(/\b(?:INC|CASE|ORD|ALERT|SLA)-[A-Z0-9-]+\b/gi, ' ')
    .replace(/\b[a-zA-Z]+_[a-zA-Z0-9_]*\d+[a-zA-Z0-9_]*\b/g, ' ');
}

function extractNumbersFromString(text: string): Array<{ rawToken: string; parsedValue: number }> {
  const sanitized = stripNonMetricTokens(text);
  // Matches currency-prefixed amounts (R$177K, R$ 15.42M, R$177000, PLN 45,200.50), percentages (-35.2%, 93.15%),
  // and standalone signed/unsigned numbers (comma-grouped or contiguous multi-digit) with optional K/M/B suffix.
  const tokenRegex =
    /(?:(?:R\$|PLN|USD|\$)\s*|-?(?<!\w))(?:-?)(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[KMBkmb](?![a-zA-Z])|%)?/g;

  const matches: Array<{ rawToken: string; parsedValue: number }> = [];
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(sanitized)) !== null) {
    const rawToken = match[0].trim();
    if (!rawToken) continue;

    // Extract numeric core and optional K/M/B suffix
    const numMatch = rawToken.match(/(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)([KMBkmb])?%?/);
    if (!numMatch) continue;

    const parsed = parseFormattedNumber(numMatch[1], numMatch[2]);
    if (parsed === null) continue;

    matches.push({ rawToken, parsedValue: parsed });
  }

  return matches;
}

function buildAllowedNumbers(
  allowedMetrics: Record<string, number | string>
): AllowedNumberEntry[] {
  const entries: AllowedNumberEntry[] = [];

  for (const [key, val] of Object.entries(allowedMetrics)) {
    if (typeof val === 'number' && Number.isFinite(val)) {
      entries.push({ key, value: val });
      // Also allow absolute value when discussing magnitude (e.g. "-35.2% drop" vs "35.2% drop")
      if (val < 0) {
        entries.push({ key, value: Math.abs(val) });
      }
      // If metric is a ratio in (0, 1] with rate/share/pct in key, also allow percentage representation
      if (
        val > 0 &&
        val <= 1 &&
        /(rate|share|ratio|pct)/i.test(key) &&
        !/pct/i.test(key)
      ) {
        entries.push({ key, value: val * 100 });
      }
    } else if (typeof val === 'string') {
      const extracted = extractNumbersFromString(val);
      for (const item of extracted) {
        entries.push({ key, value: item.parsedValue });
      }
    }
  }

  return entries;
}

function isWithinTolerance(candidate: number, reference: number, toleranceRatio = 0.005): boolean {
  if (reference === 0) {
    return Math.abs(candidate) <= 0.005;
  }
  const relError = Math.abs(candidate - reference) / Math.abs(reference);
  return relError <= toleranceRatio;
}

export function verifyNumericGrounding(
  aiText: string,
  allowedMetrics: Record<string, number | string>,
  toleranceRatio = 0.005
): NumericGroundingAudit {
  const allowedList = buildAllowedNumbers(allowedMetrics);
  const extracted = extractNumbersFromString(aiText);

  const verifiedNumbers: GroundedNumberEntry[] = [];
  const ungroundedNumbers: GroundedNumberEntry[] = [];

  for (const token of extracted) {
    let matched: AllowedNumberEntry | null = null;
    for (const allowed of allowedList) {
      if (isWithinTolerance(token.parsedValue, allowed.value, toleranceRatio)) {
        matched = allowed;
        break;
      }
    }

    if (matched) {
      verifiedNumbers.push({
        rawToken: token.rawToken,
        parsedValue: token.parsedValue,
        matchedMetricKey: matched.key,
        matchedMetricValue: matched.value,
        status: 'VERIFIED',
      });
    } else {
      ungroundedNumbers.push({
        rawToken: token.rawToken,
        parsedValue: token.parsedValue,
        matchedMetricKey: null,
        matchedMetricValue: null,
        status: 'REJECTED',
      });
    }
  }

  const totalNumbersChecked = extracted.length;
  const hallucinationRate =
    totalNumbersChecked > 0
      ? Math.round((ungroundedNumbers.length / totalNumbersChecked) * 10000) / 100
      : 0;

  return {
    passed: ungroundedNumbers.length === 0,
    hallucinationRate,
    totalNumbersChecked,
    verifiedNumbers,
    ungroundedNumbers,
  };
}
