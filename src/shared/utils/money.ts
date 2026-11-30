/**
 * Exact integer-paise (`bigint`) monetary engine.
 * Strictly avoids IEEE-754 floating-point arithmetic across all totals,
 * discounts, GST calculations, 15%/25% advances, balances, and Razorpay amounts.
 */

export type Paise = bigint;

const PAISE_PER_INR = 100n;
const BASIS_POINTS_SCALE = 10000n;

/** Parse a decimal INR string or safe numeric string into integer paise. */
export function parseInrToPaise(input: string | number | bigint): Paise {
  if (typeof input === "bigint") {
    return input;
  }
  const raw = typeof input === "number" ? input.toFixed(2) : input.trim();
  if (!/^-?\d+(\.\d{1,4})?$/.test(raw)) {
    throw new Error(`Invalid monetary value: ${raw}`);
  }
  const negative = raw.startsWith("-");
  const unsigned = negative ? raw.slice(1) : raw;
  const [wholePart = "0", fracPart = ""] = unsigned.split(".");
  const paddedFrac = (fracPart + "0000").slice(0, 4);
  let paise = BigInt(wholePart) * PAISE_PER_INR + BigInt(paddedFrac.slice(0, 2));
  const subPaise = BigInt(paddedFrac.slice(2, 4));
  if (subPaise >= 50n) {
    paise += 1n;
  }
  return negative ? -paise : paise;
}

/** Convert integer paise back to an exact fixed-2-decimal INR string (e.g. "1250.50"). */
export function paiseToDecimalString(paise: Paise): string {
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  const whole = abs / PAISE_PER_INR;
  const frac = (abs % PAISE_PER_INR).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${frac}`;
}

/** Convert integer paise to numeric value for mssql Decimal input only at DB boundary. */
export function paiseToSqlNumber(paise: Paise): number {
  return Number(paiseToDecimalString(paise));
}

/** Convert integer paise to safe integer for Razorpay API (`amount` in paise). */
export function paiseToRazorpayInt(paise: Paise): number {
  if (paise <= 0n) {
    throw new Error("Razorpay amount must be positive");
  }
  if (paise > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Amount exceeds JavaScript safe integer range");
  }
  return Number(paise);
}

/** Parse percentage (e.g. 15, "15.00", "12.5") into integer basis points (15.00% -> 1500n). */
export function percentToBasisPoints(percent: string | number): bigint {
  const raw = typeof percent === "number" ? percent.toFixed(2) : percent.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
    throw new Error(`Invalid percentage: ${raw}`);
  }
  const [whole = "0", frac = ""] = raw.split(".");
  const padded = (frac + "00").slice(0, 2);
  return BigInt(whole) * 100n + BigInt(padded);
}

/** Half-up percentage calculation in integer paise (`(amount * bps + 5000) / 10000`). */
export function applyBasisPoints(amountPaise: Paise, basisPoints: bigint): Paise {
  if (amountPaise < 0n || basisPoints < 0n) {
    throw new Error("Percentage calculation inputs must be non-negative");
  }
  return (amountPaise * basisPoints + 5000n) / BASIS_POINTS_SCALE;
}

/** Multiply unit price (paise) by decimal quantity (scaled x1000 for 3-decimal fabric meters). */
export function computeLineGrossPaise(
  unitPricePaise: Paise,
  quantityDecimal: string | number,
): Paise {
  const raw =
    typeof quantityDecimal === "number" ? quantityDecimal.toFixed(3) : quantityDecimal.trim();
  if (!/^\d+(\.\d{1,3})?$/.test(raw)) {
    throw new Error(`Invalid quantity: ${raw}`);
  }
  const [whole = "0", frac = ""] = raw.split(".");
  const milliQty = BigInt(whole) * 1000n + BigInt((frac + "000").slice(0, 3));
  return (unitPricePaise * milliQty + 500n) / 1000n;
}

export interface TaxBreakdown {
  taxableValuePaise: Paise;
  taxPaise: Paise;
  totalPaise: Paise;
}

/** Compute GST breakdown where display price is GST-inclusive (`Total = Taxable + Tax`). */
export function computeInclusiveGst(
  grossTotalPaise: Paise,
  taxPercent: string | number,
): TaxBreakdown {
  const bps = percentToBasisPoints(taxPercent);
  if (bps === 0n) {
    return { taxableValuePaise: grossTotalPaise, taxPaise: 0n, totalPaise: grossTotalPaise };
  }
  const divisor = BASIS_POINTS_SCALE + bps;
  const taxableValuePaise = (grossTotalPaise * BASIS_POINTS_SCALE + divisor / 2n) / divisor;
  const taxPaise = grossTotalPaise - taxableValuePaise;
  return { taxableValuePaise, taxPaise, totalPaise: grossTotalPaise };
}

/** Compute GST breakdown where display price is GST-exclusive. */
export function computeExclusiveGst(
  netTotalPaise: Paise,
  taxPercent: string | number,
): TaxBreakdown {
  const bps = percentToBasisPoints(taxPercent);
  const taxPaise = applyBasisPoints(netTotalPaise, bps);
  return {
    taxableValuePaise: netTotalPaise,
    taxPaise,
    totalPaise: netTotalPaise + taxPaise,
  };
}

/** Compute advance and remaining balance without floating-point drift. */
export function computeAdvanceAndBalance(
  totalPaise: Paise,
  advancePercent: string | number,
): { advancePaise: Paise; remainingPaise: Paise } {
  const bps = percentToBasisPoints(advancePercent);
  const advancePaise = applyBasisPoints(totalPaise, bps);
  const clampedAdvance = advancePaise > totalPaise ? totalPaise : advancePaise;
  return {
    advancePaise: clampedAdvance,
    remainingPaise: totalPaise - clampedAdvance,
  };
}

/** Format integer paise in Indian numbering system (`₹68,500` or `₹68,500.50`). */
export function formatInr(paise: Paise, locale: "en" | "hi" = "en"): string {
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  const whole = abs / PAISE_PER_INR;
  const remainder = Number(abs % PAISE_PER_INR);

  const wholeFormatted = new Intl.NumberFormat(locale === "hi" ? "hi-IN" : "en-IN").format(whole);
  const fractionStr = remainder === 0 ? "" : `.${remainder.toString().padStart(2, "0")}`;
  return `${negative ? "-" : ""}₹${wholeFormatted}${fractionStr}`;
}
