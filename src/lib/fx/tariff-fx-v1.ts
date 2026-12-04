import type { CcyIsoCode, FxQuoteEntry } from '@/types/bond-ledger-v2';

const USD_PER_UNIT_SCALED: Record<CcyIsoCode, number> = {
  USD: 1_000_000,
  EUR: 1_085_000,
  INR: 11_900,
  JPY: 6_520,
  SGD: 742_000,
};

const MINOR_UNIT_MICROS: Record<CcyIsoCode, number> = {
  USD: 1,
  EUR: 1,
  INR: 1,
  JPY: 1_000_000,
  SGD: 1,
};

export function ccyMinorUnitV1(ccy: CcyIsoCode): number {
  return MINOR_UNIT_MICROS[ccy];
}

export function crossRateScaledV1(
  fromCcy: CcyIsoCode,
  toCcy: CcyIsoCode,
  customQuotes?: FxQuoteEntry[],
): number {
  if (fromCcy === toCcy) {
    return 1_000_000;
  }
  if (customQuotes && customQuotes.length > 0) {
    const direct = customQuotes.find((q) => q.baseCcy === fromCcy && q.quoteCcy === toCcy);
    if (direct && direct.midRateScaled > 0) {
      return direct.midRateScaled;
    }
    const inverse = customQuotes.find((q) => q.baseCcy === toCcy && q.quoteCcy === fromCcy);
    if (inverse && inverse.midRateScaled > 0) {
      return Math.round((1_000_000 * 1_000_000) / inverse.midRateScaled);
    }
  }
  const fromUsd = USD_PER_UNIT_SCALED[fromCcy];
  const toUsd = USD_PER_UNIT_SCALED[toCcy];
  return Math.round((fromUsd * 1_000_000) / toUsd);
}

export function roundToMinorV1(amountMicros: number, ccy: CcyIsoCode): number {
  const unit = ccyMinorUnitV1(ccy);
  if (unit <= 1) {
    return Math.round(amountMicros);
  }
  return Math.round(amountMicros / unit) * unit;
}

export function convMidMicrosV1(
  amountMicros: number,
  fromCcy: CcyIsoCode,
  toCcy: CcyIsoCode,
  customQuotes?: FxQuoteEntry[],
): number {
  if (amountMicros === 0 || fromCcy === toCcy) {
    return roundToMinorV1(amountMicros, toCcy);
  }
  const rate = crossRateScaledV1(fromCcy, toCcy, customQuotes);
  const sign = amountMicros < 0 ? -1n : 1n;
  const absAmt = BigInt(Math.abs(Math.trunc(amountMicros)));
  const raw = (absAmt * BigInt(rate) + 500_000n) / 1_000_000n;
  const signedVal = Number(sign * raw);
  return roundToMinorV1(signedVal, toCcy);
}

export function convWithSpreadV1(
  amountMicros: number,
  fromCcy: CcyIsoCode,
  toCcy: CcyIsoCode,
  spreadBps: number,
  customQuotes?: FxQuoteEntry[],
): number {
  const mid = convMidMicrosV1(amountMicros, fromCcy, toCcy, customQuotes);
  if (spreadBps === 0 || fromCcy === toCcy) {
    return mid;
  }
  const adjusted = (BigInt(mid) * BigInt(10_000 + spreadBps)) / 10_000n;
  return roundToMinorV1(Number(adjusted), toCcy);
}