import type {
  AllocationAttemptInput,
  AllocationAttemptResult,
  BondAllocationEntry,
  CustodyLedgerRow,
  DocketHeaderState,
  FacilityTierCode,
} from '@/types/bond-core';

const FACILITY_RATE_PER_UNIT_MICROS: Record<FacilityTierCode, number> = {
  FRZ_A: 450_000,
  CHILLED_B: 210_000,
  BOND_C: 125_000,
  TRANSIT_D: 75_000,
};

const FACILITY_DWELL_SURCHARGE_BPS: Record<FacilityTierCode, number> = {
  FRZ_A: 180,
  CHILLED_B: 110,
  BOND_C: 65,
  TRANSIT_D: 40,
};

export function bondTrancheCal(
  declaredValueMicros: number,
  requestedUnits: number,
  lotUnits: number,
  dutyRateBps: number,
): number {
  if (declaredValueMicros <= 0 || requestedUnits <= 0 || lotUnits <= 0 || dutyRateBps <= 0) {
    return 0;
  }
  const numerator = BigInt(declaredValueMicros) * BigInt(requestedUnits) * BigInt(dutyRateBps);
  const denominator = BigInt(lotUnits) * 10_000n;
  return Number(numerator / denominator);
}

export function thermoDriftIdx(
  facilityCode: FacilityTierCode,
  requestedUnits: number,
  dwellHours: number,
): number {
  if (requestedUnits <= 0 || dwellHours <= 0) {
    return 0;
  }
  const baseFee = BigInt(FACILITY_RATE_PER_UNIT_MICROS[facilityCode]) * BigInt(requestedUnits);
  const dwellFactor = Math.ceil(dwellHours);
  const surchargeBps = BigInt(FACILITY_DWELL_SURCHARGE_BPS[facilityCode]) * BigInt(dwellFactor);
  const surchargeMicros = (baseFee * surchargeBps) / 10_000n;
  return Number(baseFee + surchargeMicros);
}

export function holdbackGate9(
  docket: DocketHeaderState,
  input: AllocationAttemptInput,
): AllocationAttemptResult['rejectionCode'] | null {
  if (docket.phaseState !== 'OPEN') {
    return 'DOCKET_NOT_OPEN';
  }
  if (!Number.isSafeInteger(input.requestedUnits) || input.requestedUnits <= 0) {
    return 'INVALID_UNITS';
  }
  if (!Number.isFinite(input.dwellHours) || input.dwellHours < 0) {
    return 'INVALID_DWELL_HOURS';
  }
  if (input.lot.thermalBreachCount >= 3) {
    return 'THERMAL_BREACH_LOCK';
  }
  const alreadyExists = docket.allocations.some((item) => item.allocId === input.allocId);
  if (alreadyExists) {
    return 'DUPLICATE_ALLOC_ID';
  }
  if (docket.accumulatedUnits + input.requestedUnits > docket.maxUnitCap) {
    return 'UNIT_CAP_EXCEEDED';
  }
  const projectedDuty = bondTrancheCal(
    input.lot.declaredValueMicros,
    input.requestedUnits,
    Math.max(1, input.requestedUnits),
    input.lot.dutyRateBps,
  );
  const projectedFee = thermoDriftIdx(
    input.lot.facilityCode,
    input.requestedUnits,
    input.dwellHours,
  );
  if (docket.accumulatedDutyMicros + docket.accumulatedFeeMicros + projectedDuty + projectedFee > docket.maxDutyCeilingMicros) {
    return 'DUTY_CEILING_EXCEEDED';
  }
  return null;
}

export function manifestRollup(
  docket: DocketHeaderState,
  input: AllocationAttemptInput,
): AllocationAttemptResult {
  const gateRejection = holdbackGate9(docket, input);
  if (gateRejection) {
    return {
      accepted: false,
      rejectionCode: gateRejection,
      docket,
    };
  }

  const dutyAccruedMicros = bondTrancheCal(
    input.lot.declaredValueMicros,
    input.requestedUnits,
    Math.max(1, input.requestedUnits),
    input.lot.dutyRateBps,
  );
  const storageFeeMicros = thermoDriftIdx(
    input.lot.facilityCode,
    input.requestedUnits,
    input.dwellHours,
  );

  const allocation: BondAllocationEntry = {
    allocId: input.allocId,
    docketId: docket.docketId,
    lotRefId: input.lot.lotRefId,
    facilityCode: input.lot.facilityCode,
    allocatedUnits: input.requestedUnits,
    dutyAccruedMicros,
    storageFeeMicros,
    recordedAtMs: input.nowEpochMs,
  };

  const ledgerRow: CustodyLedgerRow = {
    entrySeqId: `SEQ-${docket.ledgerRows.length + 1}-${input.allocId}`,
    docketId: docket.docketId,
    facilityCode: input.lot.facilityCode,
    deltaUnits: input.requestedUnits,
    deltaDutyMicros: dutyAccruedMicros,
    deltaFeeMicros: storageFeeMicros,
    tagToken: `ALLOC:${input.lot.skuCode}`,
    tsEpochMs: input.nowEpochMs,
  };

  const nextDocket: DocketHeaderState = {
    ...docket,
    accumulatedUnits: docket.accumulatedUnits + input.requestedUnits,
    accumulatedDutyMicros: docket.accumulatedDutyMicros + dutyAccruedMicros,
    accumulatedFeeMicros: docket.accumulatedFeeMicros + storageFeeMicros,
    allocations: [...docket.allocations, allocation],
    ledgerRows: [...docket.ledgerRows, ledgerRow],
  };

  return {
    accepted: true,
    docket: nextDocket,
    allocation,
  };
}