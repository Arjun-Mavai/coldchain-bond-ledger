import { describe, expect, it } from 'vitest';
import {
  bondTrancheCal,
  holdbackGate9,
  manifestRollup,
  thermoDriftIdx,
} from '@/lib/engine/docket-sweep-v2';
import type { AllocationAttemptInput, DocketHeaderState, LotPayloadRecord } from '@/types/bond-core';

function buildBaseDocket(overrides?: Partial<DocketHeaderState>): DocketHeaderState {
  return {
    docketId: 'DCK-1001',
    importerRef: 'IMP-ALPHA',
    originPortCode: 'INNSA',
    destFacilityCode: 'FRZ_A',
    phaseState: 'OPEN',
    modeTag: 'EXACT_BOND',
    maxDutyCeilingMicros: 50_000_000,
    maxUnitCap: 1000,
    accumulatedUnits: 0,
    accumulatedDutyMicros: 0,
    accumulatedFeeMicros: 0,
    allocations: [],
    ledgerRows: [],
    ...overrides,
  };
}

function buildLot(overrides?: Partial<LotPayloadRecord>): LotPayloadRecord {
  return {
    lotRefId: 'LOT-900',
    skuCode: 'VAX-BIO-09',
    facilityCode: 'FRZ_A',
    unitWeightGrams: 500,
    declaredValueMicros: 2_000_000,
    dutyRateBps: 1500,
    thermalBreachCount: 0,
    createdEpochMs: 1_733_200_000_000,
    ...overrides,
  };
}

function buildAttempt(
  docket: DocketHeaderState,
  lot: LotPayloadRecord,
  overrides?: Partial<AllocationAttemptInput>,
): AllocationAttemptInput {
  return {
    allocId: 'ALC-001',
    docketId: docket.docketId,
    lot,
    requestedUnits: 10,
    dwellHours: 4,
    nowEpochMs: 1_733_203_600_000,
    ...overrides,
  };
}

describe('docket-sweep-v2 engine', () => {
  it('computes bond tranche duty and thermal dwell fee accurately', () => {
    const duty = bondTrancheCal(2_000_000, 10, 10, 1500);
    const fee = thermoDriftIdx('FRZ_A', 10, 4);
    expect(duty).toBe(300_000);
    expect(fee).toBe(4_824_000);
  });

  it('accepts a valid allocation and appends ledger row', () => {
    const docket = buildBaseDocket();
    const lot = buildLot();
    const attempt = buildAttempt(docket, lot);
    const res = manifestRollup(docket, attempt);
    expect(res.accepted).toBe(true);
    expect(res.docket.accumulatedUnits).toBe(10);
    expect(res.docket.ledgerRows).toHaveLength(1);
    expect(res.docket.allocations).toHaveLength(1);
  });

  it('rejects duplicate allocId and non-open dockets', () => {
    const docket = buildBaseDocket();
    const lot = buildLot();
    const first = manifestRollup(docket, buildAttempt(docket, lot, { allocId: 'DUP-1' }));
    const second = manifestRollup(first.docket, buildAttempt(first.docket, lot, { allocId: 'DUP-1' }));
    expect(second.accepted).toBe(false);
    expect(second.rejectionCode).toBe('DUPLICATE_ALLOC_ID');

    const heldDocket = buildBaseDocket({ phaseState: 'HELD' });
    const gate = holdbackGate9(heldDocket, buildAttempt(heldDocket, lot));
    expect(gate).toBe('DOCKET_NOT_OPEN');
  });

  it('locks out lots with three or more thermal breaches', () => {
    const docket = buildBaseDocket();
    const lot = buildLot({ thermalBreachCount: 3 });
    const res = manifestRollup(docket, buildAttempt(docket, lot));
    expect(res.accepted).toBe(false);
    expect(res.rejectionCode).toBe('THERMAL_BREACH_LOCK');
  });
});