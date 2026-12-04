import { describe, expect, it } from 'vitest';
import { calcDemurrageV1, getPortScheduleV1 } from '@/lib/demurrage/demurrage-slab-v1';
import {
  applyTrancheAllocV1,
  computeProRataUnitsV1,
  transitionDocketPhaseV1,
} from '@/lib/engine/v1/tranche-alloc-v1';
import type { DocketHeaderState, LotPayloadRecord } from '@/types/bond-core';

function makeDocket(overrides?: Partial<DocketHeaderState>): DocketHeaderState {
  return {
    docketId: 'DCK_V1_01',
    importerRef: 'IMP_TEST',
    originPortCode: 'INNSA',
    destFacilityCode: 'FRZ_A',
    phaseState: 'OPEN',
    modeTag: 'PRO_RATA',
    maxDutyCeilingMicros: 120_000_000,
    maxUnitCap: 500,
    accumulatedUnits: 0,
    accumulatedDutyMicros: 0,
    accumulatedFeeMicros: 0,
    allocations: [],
    ledgerRows: [],
    ...overrides,
  };
}

function makeLot(): LotPayloadRecord {
  return {
    lotRefId: 'LOT_V1_100',
    skuCode: 'PLASMA-50',
    facilityCode: 'FRZ_A',
    unitWeightGrams: 350,
    declaredValueMicros: 10_000_000,
    dutyRateBps: 1000,
    thermalBreachCount: 0,
    createdEpochMs: 1_764_547_200_000,
  };
}

describe('demurrage-slab-v1 and tranche-alloc-v1', () => {
  it('applies grace window, port holidays, and thermal breach penalties', () => {
    const arrival = Date.UTC(2026, 11, 20, 0, 0, 0);
    const clearance = Date.UTC(2026, 11, 30, 0, 0, 0);
    const res = calcDemurrageV1({
      docketId: 'DCK_V1_01',
      portCode: 'INNSA',
      facilityCode: 'FRZ_A',
      unitCount: 10,
      arrivalEpochMs: arrival,
      clearanceEpochMs: clearance,
      thermalBreachCount: 2,
      targetCcy: 'USD',
    });

    expect(res.totalCalendarDays).toBe(10);
    expect(res.exemptDays).toBe(4);
    expect(res.billableDays).toBe(6);
    expect(res.thermalPenaltyBaseMicros).toBeGreaterThan(0);
    expect(res.totalTargetMicros).toBeGreaterThan(0);
    expect(getPortScheduleV1('UNKNOWN').portCode).toBe('INNSA');
  });

  it('computes pro-rata tranche allocations and phase transitions', () => {
    expect(computeProRataUnitsV1(100, 3, 4)).toBe(75);
    const docket = makeDocket();
    const res = applyTrancheAllocV1(docket, {
      allocId: 'TR-1',
      lot: makeLot(),
      requestedUnits: 20,
      dwellHours: 6,
      proRataNumerator: 1,
      proRataDenominator: 2,
      nowEpochMs: 1_764_547_200_000,
    });

    expect(res.ok).toBe(true);
    expect(res.docket.accumulatedUnits).toBe(10);

    const held = transitionDocketPhaseV1(res.docket, 'HELD', 'CUSTOMS_INSPECTION', 1_764_550_000_000);
    expect(held.ok).toBe(true);
    expect(held.nextPhase).toBe('HELD');

    const badJump = transitionDocketPhaseV1(held.docket, 'SETTLED', 'SKIP', 1_764_551_000_000);
    expect(badJump.ok).toBe(false);
    expect(badJump.code).toBe('INVALID_TRANSITION');
  });
});