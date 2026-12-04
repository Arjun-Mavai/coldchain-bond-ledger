import { convMidMicrosV1 } from '@/lib/fx/tariff-fx-v1';
import type { FacilityTierCode } from '@/types/bond-core';
import type { CcyIsoCode, FxQuoteEntry } from '@/types/bond-ledger-v2';

export interface DemurrageSlabTier {
  fromDay: number;
  toDay: number;
  ratePerUnitDayMicros: number;
}

export interface PortTariffScheduleV1 {
  portCode: string;
  baseCcy: CcyIsoCode;
  freeGraceDays: number;
  exemptWeekends: boolean;
  holidayIsoDates: string[];
  facilityMultiplierBps: Record<FacilityTierCode, number>;
  slabs: DemurrageSlabTier[];
}

export interface DemurrageCalcInputV1 {
  docketId: string;
  portCode: string;
  facilityCode: FacilityTierCode;
  unitCount: number;
  arrivalEpochMs: number;
  clearanceEpochMs: number;
  thermalBreachCount: number;
  targetCcy: CcyIsoCode;
  quotes?: FxQuoteEntry[];
}

export interface DemurrageDayBreakdown {
  isoDate: string;
  dayIndex: number;
  exemptReason?: 'GRACE_WINDOW' | 'WEEKEND' | 'PORT_HOLIDAY';
  slabRateMicros: number;
  dayChargeBaseMicros: number;
}

export interface DemurrageCalcResultV1 {
  docketId: string;
  portCode: string;
  totalCalendarDays: number;
  billableDays: number;
  exemptDays: number;
  baseCcy: CcyIsoCode;
  targetCcy: CcyIsoCode;
  rawBaseMicros: number;
  thermalPenaltyBaseMicros: number;
  totalBaseMicros: number;
  totalTargetMicros: number;
  breakdown: DemurrageDayBreakdown[];
}

const DEFAULT_SCHEDULES: Record<string, PortTariffScheduleV1> = {
  INNSA: {
    portCode: 'INNSA',
    baseCcy: 'INR',
    freeGraceDays: 3,
    exemptWeekends: false,
    holidayIsoDates: ['2026-01-26', '2026-08-15', '2026-10-02', '2026-12-25'],
    facilityMultiplierBps: {
      FRZ_A: 14500,
      CHILLED_B: 12000,
      BOND_C: 10000,
      TRANSIT_D: 9000,
    },
    slabs: [
      { fromDay: 1, toDay: 5, ratePerUnitDayMicros: 450_000 },
      { fromDay: 6, toDay: 12, ratePerUnitDayMicros: 780_000 },
      { fromDay: 13, toDay: 30, ratePerUnitDayMicros: 1_250_000 },
      { fromDay: 31, toDay: 9999, ratePerUnitDayMicros: 2_100_000 },
    ],
  },
  INBLR: {
    portCode: 'INBLR',
    baseCcy: 'INR',
    freeGraceDays: 2,
    exemptWeekends: true,
    holidayIsoDates: ['2026-01-26', '2026-08-15', '2026-11-01'],
    facilityMultiplierBps: {
      FRZ_A: 15000,
      CHILLED_B: 12500,
      BOND_C: 10000,
      TRANSIT_D: 8500,
    },
    slabs: [
      { fromDay: 1, toDay: 4, ratePerUnitDayMicros: 520_000 },
      { fromDay: 5, toDay: 10, ratePerUnitDayMicros: 890_000 },
      { fromDay: 11, toDay: 9999, ratePerUnitDayMicros: 1_600_000 },
    ],
  },
  SGSIN: {
    portCode: 'SGSIN',
    baseCcy: 'SGD',
    freeGraceDays: 4,
    exemptWeekends: true,
    holidayIsoDates: ['2026-01-01', '2026-08-09', '2026-12-25'],
    facilityMultiplierBps: {
      FRZ_A: 16000,
      CHILLED_B: 13000,
      BOND_C: 10500,
      TRANSIT_D: 9500,
    },
    slabs: [
      { fromDay: 1, toDay: 7, ratePerUnitDayMicros: 320_000 },
      { fromDay: 8, toDay: 20, ratePerUnitDayMicros: 640_000 },
      { fromDay: 21, toDay: 9999, ratePerUnitDayMicros: 1_150_000 },
    ],
  },
  NLRTM: {
    portCode: 'NLRTM',
    baseCcy: 'EUR',
    freeGraceDays: 3,
    exemptWeekends: true,
    holidayIsoDates: ['2026-01-01', '2026-04-27', '2026-12-25'],
    facilityMultiplierBps: {
      FRZ_A: 15500,
      CHILLED_B: 12800,
      BOND_C: 10000,
      TRANSIT_D: 9200,
    },
    slabs: [
      { fromDay: 1, toDay: 6, ratePerUnitDayMicros: 280_000 },
      { fromDay: 7, toDay: 15, ratePerUnitDayMicros: 560_000 },
      { fromDay: 16, toDay: 9999, ratePerUnitDayMicros: 980_000 },
    ],
  },
};

export function getPortScheduleV1(portCode: string): PortTariffScheduleV1 {
  return DEFAULT_SCHEDULES[portCode] ?? DEFAULT_SCHEDULES.INNSA;
}

export function toUtcIsoDateV1(epochMs: number): string {
  const d = new Date(epochMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isUtcWeekendV1(epochMs: number): boolean {
  const dow = new Date(epochMs).getUTCDay();
  return dow === 0 || dow === 6;
}

export function lookupSlabRateV1(slabs: DemurrageSlabTier[], billableDayNum: number): number {
  for (const slab of slabs) {
    if (billableDayNum >= slab.fromDay && billableDayNum <= slab.toDay) {
      return slab.ratePerUnitDayMicros;
    }
  }
  return slabs.length > 0 ? slabs[slabs.length - 1].ratePerUnitDayMicros : 0;
}

export function calcDemurrageV1(
  input: DemurrageCalcInputV1,
  customSchedule?: PortTariffScheduleV1,
): DemurrageCalcResultV1 {
  const schedule = customSchedule ?? getPortScheduleV1(input.portCode);
  const msPerDay = 86_400_000;
  const spanMs = Math.max(0, input.clearanceEpochMs - input.arrivalEpochMs);
  const totalCalendarDays = spanMs === 0 ? 0 : Math.ceil(spanMs / msPerDay);

  const holidaySet = new Set(schedule.holidayIsoDates);
  const multiplierBps = BigInt(schedule.facilityMultiplierBps[input.facilityCode] ?? 10_000);
  const unitsBig = BigInt(Math.max(0, input.unitCount));

  const breakdown: DemurrageDayBreakdown[] = [];
  let billableDays = 0;
  let exemptDays = 0;
  let rawBaseMicros = 0;

  for (let i = 0; i < totalCalendarDays; i += 1) {
    const dayEpochMs = input.arrivalEpochMs + i * msPerDay;
    const isoDate = toUtcIsoDateV1(dayEpochMs);
    const dayIndex = i + 1;

    if (dayIndex <= schedule.freeGraceDays) {
      exemptDays += 1;
      breakdown.push({
        isoDate,
        dayIndex,
        exemptReason: 'GRACE_WINDOW',
        slabRateMicros: 0,
        dayChargeBaseMicros: 0,
      });
      continue;
    }

    if (holidaySet.has(isoDate)) {
      exemptDays += 1;
      breakdown.push({
        isoDate,
        dayIndex,
        exemptReason: 'PORT_HOLIDAY',
        slabRateMicros: 0,
        dayChargeBaseMicros: 0,
      });
      continue;
    }

    if (schedule.exemptWeekends && isUtcWeekendV1(dayEpochMs)) {
      exemptDays += 1;
      breakdown.push({
        isoDate,
        dayIndex,
        exemptReason: 'WEEKEND',
        slabRateMicros: 0,
        dayChargeBaseMicros: 0,
      });
      continue;
    }

    billableDays += 1;
    const slabRateMicros = lookupSlabRateV1(schedule.slabs, billableDays);
    const dayChargeBig = (BigInt(slabRateMicros) * unitsBig * multiplierBps) / 10_000n;
    const dayChargeBaseMicros = Number(dayChargeBig);
    rawBaseMicros += dayChargeBaseMicros;

    breakdown.push({
      isoDate,
      dayIndex,
      slabRateMicros,
      dayChargeBaseMicros,
    });
  }

  const penaltyBps = Math.min(5000, Math.max(0, input.thermalBreachCount) * 750);
  const thermalPenaltyBaseMicros = Number((BigInt(rawBaseMicros) * BigInt(penaltyBps)) / 10_000n);
  const totalBaseMicros = rawBaseMicros + thermalPenaltyBaseMicros;
  const totalTargetMicros = convMidMicrosV1(
    totalBaseMicros,
    schedule.baseCcy,
    input.targetCcy,
    input.quotes,
  );

  return {
    docketId: input.docketId,
    portCode: schedule.portCode,
    totalCalendarDays,
    billableDays,
    exemptDays,
    baseCcy: schedule.baseCcy,
    targetCcy: input.targetCcy,
    rawBaseMicros,
    thermalPenaltyBaseMicros,
    totalBaseMicros,
    totalTargetMicros,
    breakdown,
  };
}