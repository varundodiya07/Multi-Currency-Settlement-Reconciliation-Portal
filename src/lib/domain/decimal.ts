import Decimal from "decimal.js";

Decimal.set({
  precision: 34,
  rounding: Decimal.ROUND_HALF_UP,
});

export const INITIAL_CURRENCY_SCALES: Record<string, number> = {
  INR: 2,
  TRY: 2,
  EUR: 2,
  PHP: 2,
  BDT: 2,
  USDT: 6,
};

export function toDecimal(value: string | number | Decimal): Decimal {
  if (value instanceof Decimal) return value;
  const cleaned = typeof value === "string" ? value.trim() : String(value);
  if (!cleaned) {
    throw new Error("Numeric value is empty");
  }
  return new Decimal(cleaned);
}

export function roundHalfUp(value: string | number | Decimal, scale: number): string {
  return toDecimal(value).toDecimalPlaces(scale, Decimal.ROUND_HALF_UP).toFixed(scale);
}

export function formatMoney(
  value: string | number | null | undefined,
  scale: number,
  currencyCode?: string
): string {
  if (value === null || value === undefined || value === "") {
    return currencyCode ? `0.${"0".repeat(scale)} ${currencyCode}` : `0.${"0".repeat(scale)}`;
  }
  const dec = toDecimal(value).toDecimalPlaces(scale, Decimal.ROUND_HALF_UP);
  const fixed = dec.toFixed(scale);
  const [intPart = "0", fracPart] = fixed.split(".");
  const isNeg = intPart.startsWith("-");
  const digits = isNeg ? intPart.slice(1) : intPart;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const formatted = `${isNeg ? "-" : ""}${grouped}${fracPart !== undefined ? `.${fracPart}` : ""}`;
  return currencyCode ? `${formatted} ${currencyCode}` : formatted;
}

export function formatPercent(value: string | number | null | undefined, scale = 2): string {
  if (value === null || value === undefined || value === "") return "0.00%";
  return `${roundHalfUp(value, scale)}%`;
}

export function formatFxRate(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const dec = toDecimal(value).toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
  const str = dec.toFixed(8);
  // Keep at least 2 decimals, trim trailing zeros beyond 2
  const trimmed = str.replace(/(\.\d{2,}?)0+$/, "$1");
  return trimmed;
}

export interface TransactionCalcInput {
  grossAmount: string;
  currencyScale: number;
  merchantPct: string;
  merchantFlatFee: string;
  traderPct: string;
  traderFlatFee: string;
  appliedFxRate: string;
  rollingReservePct?: string;
}

export interface TransactionCalcResult {
  grossAmount: string;
  merchantFee: string;
  traderCost: string;
  localNetProfit: string;
  netMerchantSettlement: string;
  indicativeReserveAmount: string;
  usdtGross: string;
  usdtNetProfit: string;
  effectiveSpreadPct: string;
}

export function calculateTransactionMetrics(input: TransactionCalcInput): TransactionCalcResult {
  const gross = toDecimal(input.grossAmount);
  if (gross.lte(0)) {
    throw new Error("Gross amount must be positive");
  }
  const fx = toDecimal(input.appliedFxRate);
  if (fx.lte(0)) {
    throw new Error("Applied FX rate must be positive");
  }

  const mPct = toDecimal(input.merchantPct);
  const mFlat = toDecimal(input.merchantFlatFee || "0");
  const tPct = toDecimal(input.traderPct);
  const tFlat = toDecimal(input.traderFlatFee || "0");
  const reservePct = toDecimal(input.rollingReservePct || "0");

  if (mPct.lt(0) || mPct.gt(100) || tPct.lt(0) || tPct.gt(100)) {
    throw new Error("Percentages must be between 0 and 100");
  }
  if (mFlat.lt(0) || tFlat.lt(0)) {
    throw new Error("Flat fees must be nonnegative");
  }

  const scale = input.currencyScale;
  const grossRounded = gross.toDecimalPlaces(scale, Decimal.ROUND_HALF_UP);
  const merchantFee = grossRounded
    .mul(mPct)
    .div(100)
    .plus(mFlat.toDecimalPlaces(scale, Decimal.ROUND_HALF_UP))
    .toDecimalPlaces(scale, Decimal.ROUND_HALF_UP);

  const traderCost = grossRounded
    .mul(tPct)
    .div(100)
    .plus(tFlat.toDecimalPlaces(scale, Decimal.ROUND_HALF_UP))
    .toDecimalPlaces(scale, Decimal.ROUND_HALF_UP);

  const localNetProfit = merchantFee.minus(traderCost).toDecimalPlaces(scale, Decimal.ROUND_HALF_UP);
  const netMerchantSettlement = grossRounded.minus(merchantFee).toDecimalPlaces(scale, Decimal.ROUND_HALF_UP);
  const indicativeReserveAmount = grossRounded
    .mul(reservePct)
    .div(100)
    .toDecimalPlaces(scale, Decimal.ROUND_HALF_UP);

  const usdtGross = grossRounded.div(fx).toDecimalPlaces(6, Decimal.ROUND_HALF_UP);
  const usdtNetProfit = localNetProfit.div(fx).toDecimalPlaces(6, Decimal.ROUND_HALF_UP);
  const effectiveSpreadPct = localNetProfit
    .mul(100)
    .div(grossRounded)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  return {
    grossAmount: grossRounded.toFixed(scale),
    merchantFee: merchantFee.toFixed(scale),
    traderCost: traderCost.toFixed(scale),
    localNetProfit: localNetProfit.toFixed(scale),
    netMerchantSettlement: netMerchantSettlement.toFixed(scale),
    indicativeReserveAmount: indicativeReserveAmount.toFixed(scale),
    usdtGross: usdtGross.toFixed(6),
    usdtNetProfit: usdtNetProfit.toFixed(6),
    effectiveSpreadPct: effectiveSpreadPct.toFixed(2),
  };
}

export interface TransferCalcInput {
  fromCurrency: string;
  toCurrency: string;
  fromScale: number;
  toScale: number;
  amountSent: string;
  conversionFee: string;
  exchangeRate: string;
  quoteMode?: "same_currency" | "src_per_dst" | "dst_per_src";
}

export interface TransferCalcResult {
  amountSent: string;
  conversionFee: string;
  netSent: string;
  exchangeRate: string;
  quoteMode: "same_currency" | "src_per_dst" | "dst_per_src";
  rateUnitLabel: string;
  amountReceived: string;
}

export function calculateTransferPreview(input: TransferCalcInput): TransferCalcResult {
  const sent = toDecimal(input.amountSent).toDecimalPlaces(input.fromScale, Decimal.ROUND_HALF_UP);
  const fee = toDecimal(input.conversionFee || "0").toDecimalPlaces(input.fromScale, Decimal.ROUND_HALF_UP);
  if (sent.lte(0)) throw new Error("Amount sent must be positive");
  if (fee.lt(0) || sent.lte(fee)) throw new Error("Conversion fee must be >= 0 and less than amount sent");

  const netSent = sent.minus(fee);

  if (input.fromCurrency === input.toCurrency) {
    const received = netSent.toDecimalPlaces(input.toScale, Decimal.ROUND_HALF_UP);
    return {
      amountSent: sent.toFixed(input.fromScale),
      conversionFee: fee.toFixed(input.fromScale),
      netSent: netSent.toFixed(input.fromScale),
      exchangeRate: "1.00000000",
      quoteMode: "same_currency",
      rateUnitLabel: `1 ${input.fromCurrency} = 1 ${input.toCurrency}`,
      amountReceived: received.toFixed(input.toScale),
    };
  }

  const rate = toDecimal(input.exchangeRate);
  if (rate.lte(0)) throw new Error("Exchange rate must be positive");

  const mode = input.quoteMode ?? (input.toCurrency === "USDT" ? "src_per_dst" : "dst_per_src");
  const received =
    mode === "src_per_dst"
      ? netSent.div(rate).toDecimalPlaces(input.toScale, Decimal.ROUND_HALF_UP)
      : netSent.mul(rate).toDecimalPlaces(input.toScale, Decimal.ROUND_HALF_UP);

  if (received.lte(0)) throw new Error("Received amount must be positive");

  const rateUnitLabel =
    mode === "src_per_dst"
      ? `1 ${input.toCurrency} = ${rate.toFixed()} ${input.fromCurrency}`
      : `1 ${input.fromCurrency} = ${rate.toFixed()} ${input.toCurrency}`;

  return {
    amountSent: sent.toFixed(input.fromScale),
    conversionFee: fee.toFixed(input.fromScale),
    netSent: netSent.toFixed(input.fromScale),
    exchangeRate: rate.toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toFixed(8),
    quoteMode: mode,
    rateUnitLabel,
    amountReceived: received.toFixed(input.toScale),
  };
}

export function sumDecimals(values: Array<string | number>, scale: number): string {
  let acc = new Decimal(0);
  for (const val of values) {
    if (val !== "" && val !== null && val !== undefined) {
      acc = acc.plus(toDecimal(val));
    }
  }
  return acc.toDecimalPlaces(scale, Decimal.ROUND_HALF_UP).toFixed(scale);
}
