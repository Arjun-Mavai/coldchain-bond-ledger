import { bondTrancheCal, thermoDriftIdx } from '@/lib/engine/docket-sweep-v2';
import type {
  BondAllocationEntry,
  CustodyLedgerRow,
  DocketHeaderState,
  DocketPhaseState,
  LotPayloadRecord,
} from '@/types/bond-core';

export interface TrancheSplitInputV1 {
  allocId: string;
  lot: LotPayloadRecord;
  requestedUnits: number;
  dwellHours: number;
  proRataNumerator: number;
  proRataDenominator: number;
  nowEpochMs: number;
}

export interface TrancheSplitResultV1 {
  ok: boolean;
  code?:
    | 'PHASE_LOCKED'
    | 'INVALID_RATIO'
    | 'ZERO_EFFECTIVE_UNITS'
    | 'CAP_OVERFLOW'
    | 'CEILING_OVERFLOW'
    | 'DUP_ALLOC';
  docket: DocketHeaderState;
  allocation?: BondAllocationEntry;
}

export interface HoldbackTransitionResultV1 {
  ok: boolean;
  code?: 'INVALID_TRANSITION' | 'EMPTY_REASON' | 'ALREADY_SETTLED';
  previousPhase: DocketPhaseState;
  nextPhase: DocketPhaseState;
  docket: DocketHeaderState;
}

const ALLOWED_PHASE_TRANSITIONS: Record<DocketPhaseState, DocketPhaseState[]> = {
  OPEN: ['HELD', 'CLEARED', 'VOIDED'],
  HELD: ['OPEN', 'VOIDED'],
  CLEARED: ['SETTLED', 'HELD'],
  SETTLED: [],
  VOIDED: [],
};

export function computeProRataUnitsV1(
  requestedUnits: number,
  numerator: number,
  denominator: number,
): number {
  if (requestedUnits <= 0 || numerator <= 0 || denominator <= 0) {
    return 0;
  }
  return Math.floor((requestedUnits * numerator) / denominator);
}

export function applyTrancheAllocV1(
  docket: DocketHeaderState,
  input: TrancheSplitInputV1,
): TrancheSplitResultV1 {
  if (docket.phaseState !== 'OPEN') {
    return { ok: false, code: 'PHASE_LOCKED', docket };
  }
  if (input.proRataNumerator <= 0 || input.proRataDenominator <= 0) {
    return { ok: false, code: 'INVALID_RATIO', docket };
  }
  if (docket.allocations.some((a) => a.allocId === input.allocId)) {
    return { ok: false, code: 'DUP_ALLOC', docket };
  }

  const effectiveUnits =
    docket.modeTag === 'PRO_RATA'
      ? computeProRataUnitsV1(
          input.requestedUnits,
          input.proRataNumerator,
          input.proRataDenominator,
        )
      : input.requestedUnits;

  if (effectiveUnits <= 0) {
    return { ok: false, code: 'ZERO_EFFECTIVE_UNITS', docket };
  }
  if (docket.accumulatedUnits + effectiveUnits > docket.maxUnitCap) {
    return { ok: false, code: 'CAP_OVERFLOW', docket };
  }

  const dutyMicros = bondTrancheCal(
    input.lot.declaredValueMicros,
    effectiveUnits,
    Math.max(1, input.requestedUnits),
    input.lot.dutyRateBps,
  );
  const feeMicros = thermoDriftIdx(input.lot.facilityCode, effectiveUnits, input.dwellHours);

  if (
    docket.accumulatedDutyMicros + docket.accumulatedFeeMicros + dutyMicros + feeMicros >
    docket.maxDutyCeilingMicros
  ) {
    return { ok: false, code: 'CEILING_OVERFLOW', docket };
  }

  const allocation: BondAllocationEntry = {
    allocId: input.allocId,
    docketId: docket.docketId,
    lotRefId: input.lot.lotRefId,
    facilityCode: input.lot.facilityCode,
    allocatedUnits: effectiveUnits,
    dutyAccruedMicros: dutyMicros,
    storageFeeMicros: feeMicros,
    recordedAtMs: input.nowEpochMs,
  };

  const ledgerRow: CustodyLedgerRow = {
    entrySeqId: `V1-${docket.ledgerRows.length + 1}-${input.allocId}`,
    docketId: docket.docketId,
    facilityCode: input.lot.facilityCode,
    deltaUnits: effectiveUnits,
    deltaDutyMicros: dutyMicros,
    deltaFeeMicros: feeMicros,
    tagToken: `V1_TRANCHE:${input.lot.skuCode}`,
    tsEpochMs: input.nowEpochMs,
  };

  const nextDocket: DocketHeaderState = {
    ...docket,
    accumulatedUnits: docket.accumulatedUnits + effectiveUnits,
    accumulatedDutyMicros: docket.accumulatedDutyMicros + dutyMicros,
    accumulatedFeeMicros: docket.accumulatedFeeMicros + feeMicros,
    allocations: [...docket.allocations, allocation],
    ledgerRows: [...docket.ledgerRows, ledgerRow],
  };

  return {
    ok: true,
    docket: nextDocket,
    allocation,
  };
}

export function transitionDocketPhaseV1(
  docket: DocketHeaderState,
  targetPhase: DocketPhaseState,
  reasonCode: string,
  nowEpochMs: number,
): HoldbackTransitionResultV1 {
  if (!reasonCode || reasonCode.trim().length === 0) {
    return {
      ok: false,
      code: 'EMPTY_REASON',
      previousPhase: docket.phaseState,
      nextPhase: docket.phaseState,
      docket,
    };
  }
  if (docket.phaseState === 'SETTLED') {
    return {
      ok: false,
      code: 'ALREADY_SETTLED',
      previousPhase: docket.phaseState,
      nextPhase: docket.phaseState,
      docket,
    };
  }

  const allowed = ALLOWED_PHASE_TRANSITIONS[docket.phaseState];
  if (!allowed.includes(targetPhase)) {
    return {
      ok: false,
      code: 'INVALID_TRANSITION',
      previousPhase: docket.phaseState,
      nextPhase: docket.phaseState,
      docket,
    };
  }

  const auditRow: CustodyLedgerRow = {
    entrySeqId: `PHASE-${docket.ledgerRows.length + 1}-${targetPhase}`,
    docketId: docket.docketId,
    facilityCode: docket.destFacilityCode,
    deltaUnits: 0,
    deltaDutyMicros: 0,
    deltaFeeMicros: 0,
    tagToken: `PHASE:${docket.phaseState}->${targetPhase}:${reasonCode.trim()}`,
    tsEpochMs: nowEpochMs,
  };

  const nextDocket: DocketHeaderState = {
    ...docket,
    phaseState: targetPhase,
    ledgerRows: [...docket.ledgerRows, auditRow],
  };

  return {
    ok: true,
    previousPhase: docket.phaseState,
    nextPhase: targetPhase,
    docket: nextDocket,
  };
}