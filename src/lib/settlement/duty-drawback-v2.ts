import { convMidMicrosV1 } from '@/lib/fx/tariff-fx-v1';
import type { DocketHeaderState, LotPayloadRecord } from '@/types/bond-core';
import type { CcyIsoCode, FxQuoteEntry } from '@/types/bond-ledger-v2';

export type DrawbackClaimReasonV2 =
  | 'RE_EXPORT_UNUSED'
  | 'THERMAL_SPOILAGE_DESTROY'
  | 'CUSTOMS_RECLASSIFICATION'
  | 'SHORT_LANDED_CARGO';

export type DrawbackClaimStatusV2 = 'ELIGIBLE' | 'PARTIAL_ELIGIBLE' | 'REJECTED';

export interface DrawbackClaimRequestV2 {
  claimId: string;
  docketId: string;
  lotRefId: string;
  claimedUnits: number;
  reason: DrawbackClaimReasonV2;
  docketCcy: CcyIsoCode;
  payoutCcy: CcyIsoCode;
  importEpochMs: number;
  claimEpochMs: number;
  priorClaimedUnits: number;
  destructionCertVerified: boolean;
  reExportManifestRef?: string;
  quotes?: FxQuoteEntry[];
}

export interface DrawbackEvalResultV2 {
  claimId: string;
  docketId: string;
  lotRefId: string;
  status: DrawbackClaimStatusV2;
  rejectionCode?:
    | 'INVALID_UNITS'
    | 'CLAIM_WINDOW_EXPIRED'
    | 'MISSING_DESTRUCTION_CERT'
    | 'MISSING_REEXPORT_REF'
    | 'EXCEEDS_ALLOCATED_UNITS'
    | 'DOCKET_VOIDED';
  eligibleUnits: number;
  recoveryRateBps: number;
  grossDutyShareDocketMicros: number;
  adminFeeDocketMicros: number;
  netRefundDocketMicros: number;
  netRefundPayoutMicros: number;
  payoutCcy: CcyIsoCode;
}

export interface BatchDrawbackSummaryV2 {
  reportingCcy: CcyIsoCode;
  totalClaims: number;
  eligibleCount: number;
  partialCount: number;
  rejectedCount: number;
  totalPayoutReportingMicros: number;
  results: DrawbackEvalResultV2[];
}

const REASON_BASE_RECOVERY_BPS: Record<DrawbackClaimReasonV2, number> = {
  RE_EXPORT_UNUSED: 9800,
  THERMAL_SPOILAGE_DESTROY: 8500,
  CUSTOMS_RECLASSIFICATION: 10_000,
  SHORT_LANDED_CARGO: 10_000,
};

const MAX_CLAIM_WINDOW_DAYS: Record<DrawbackClaimReasonV2, number> = {
  RE_EXPORT_UNUSED: 365,
  THERMAL_SPOILAGE_DESTROY: 90,
  CUSTOMS_RECLASSIFICATION: 180,
  SHORT_LANDED_CARGO: 60,
};

export function calcAgeDecayBpsV2(elapsedDays: number, reason: DrawbackClaimReasonV2): number {
  if (reason === 'SHORT_LANDED_CARGO' || reason === 'CUSTOMS_RECLASSIFICATION') {
    return 0;
  }
  if (elapsedDays <= 30) {
    return 0;
  }
  if (elapsedDays <= 90) {
    return 300;
  }
  if (elapsedDays <= 180) {
    return 750;
  }
  return 1500;
}

export function evalDutyDrawbackV2(params: {
  req: DrawbackClaimRequestV2;
  docket: DocketHeaderState;
  lot: LotPayloadRecord;
}): DrawbackEvalResultV2 {
  const { req, docket, lot } = params;

  const makeRejected = (
    rejectionCode: NonNullable<DrawbackEvalResultV2['rejectionCode']>,
  ): DrawbackEvalResultV2 => ({
    claimId: req.claimId,
    docketId: req.docketId,
    lotRefId: req.lotRefId,
    status: 'REJECTED',
    rejectionCode,
    eligibleUnits: 0,
    recoveryRateBps: 0,
    grossDutyShareDocketMicros: 0,
    adminFeeDocketMicros: 0,
    netRefundDocketMicros: 0,
    netRefundPayoutMicros: 0,
    payoutCcy: req.payoutCcy,
  });

  if (docket.phaseState === 'VOIDED') {
    return makeRejected('DOCKET_VOIDED');
  }
  if (!Number.isSafeInteger(req.claimedUnits) || req.claimedUnits <= 0) {
    return makeRejected('INVALID_UNITS');
  }

  const elapsedDays = Math.max(0, Math.floor((req.claimEpochMs - req.importEpochMs) / 86_400_000));
  if (elapsedDays > MAX_CLAIM_WINDOW_DAYS[req.reason]) {
    return makeRejected('CLAIM_WINDOW_EXPIRED');
  }

  if (req.reason === 'THERMAL_SPOILAGE_DESTROY' && !req.destructionCertVerified) {
    return makeRejected('MISSING_DESTRUCTION_CERT');
  }
  if (
    req.reason === 'RE_EXPORT_UNUSED' &&
    (!req.reExportManifestRef || req.reExportManifestRef.trim().length === 0)
  ) {
    return makeRejected('MISSING_REEXPORT_REF');
  }

  const lotAllocations = docket.allocations.filter((a) => a.lotRefId === lot.lotRefId);
  const totalLotAllocatedUnits =
    lotAllocations.length > 0
      ? lotAllocations.reduce((acc, a) => acc + a.allocatedUnits, 0)
      : docket.accumulatedUnits;

  const remainingClaimableUnits = Math.max(0, totalLotAllocatedUnits - req.priorClaimedUnits);
  if (remainingClaimableUnits === 0) {
    return makeRejected('EXCEEDS_ALLOCATED_UNITS');
  }

  const eligibleUnits = Math.min(req.claimedUnits, remainingClaimableUnits);
  const status: DrawbackClaimStatusV2 =
    eligibleUnits < req.claimedUnits ? 'PARTIAL_ELIGIBLE' : 'ELIGIBLE';

  const baseBps = REASON_BASE_RECOVERY_BPS[req.reason];
  const decayBps = calcAgeDecayBpsV2(elapsedDays, req.reason);
  const breachHaircutBps =
    req.reason === 'RE_EXPORT_UNUSED' ? Math.min(2000, lot.thermalBreachCount * 500) : 0;
  const recoveryRateBps = Math.max(0, baseBps - decayBps - breachHaircutBps);

  const totalLotDutyMicros =
    lotAllocations.length > 0
      ? lotAllocations.reduce((acc, a) => acc + a.dutyAccruedMicros, 0)
      : docket.accumulatedDutyMicros;

  const grossDutyShareDocketMicros =
    totalLotAllocatedUnits > 0
      ? Number(
          (BigInt(totalLotDutyMicros) * BigInt(eligibleUnits)) / BigInt(totalLotAllocatedUnits),
        )
      : 0;

  const recoveredBeforeFee = Number(
    (BigInt(grossDutyShareDocketMicros) * BigInt(recoveryRateBps)) / 10_000n,
  );
  const adminFeeDocketMicros =
    req.reason === 'CUSTOMS_RECLASSIFICATION'
      ? 0
      : Number((BigInt(recoveredBeforeFee) * 150n) / 10_000n);

  const netRefundDocketMicros = Math.max(0, recoveredBeforeFee - adminFeeDocketMicros);
  const netRefundPayoutMicros = convMidMicrosV1(
    netRefundDocketMicros,
    req.docketCcy,
    req.payoutCcy,
    req.quotes,
  );

  return {
    claimId: req.claimId,
    docketId: req.docketId,
    lotRefId: req.lotRefId,
    status,
    eligibleUnits,
    recoveryRateBps,
    grossDutyShareDocketMicros,
    adminFeeDocketMicros,
    netRefundDocketMicros,
    netRefundPayoutMicros,
    payoutCcy: req.payoutCcy,
  };
}

export function runBatchDrawbackV2(params: {
  requests: DrawbackClaimRequestV2[];
  docketsById: Record<string, DocketHeaderState>;
  lotsById: Record<string, LotPayloadRecord>;
  reportingCcy?: CcyIsoCode;
  quotes?: FxQuoteEntry[];
}): BatchDrawbackSummaryV2 {
  const reportingCcy = params.reportingCcy ?? 'USD';
  const results: DrawbackEvalResultV2[] = [];
  let eligibleCount = 0;
  let partialCount = 0;
  let rejectedCount = 0;
  let totalPayoutReportingMicros = 0;

  for (const req of params.requests) {
    const docket = params.docketsById[req.docketId];
    const lot = params.lotsById[req.lotRefId];
    if (!docket || !lot) {
      rejectedCount += 1;
      results.push({
        claimId: req.claimId,
        docketId: req.docketId,
        lotRefId: req.lotRefId,
        status: 'REJECTED',
        rejectionCode: 'DOCKET_VOIDED',
        eligibleUnits: 0,
        recoveryRateBps: 0,
        grossDutyShareDocketMicros: 0,
        adminFeeDocketMicros: 0,
        netRefundDocketMicros: 0,
        netRefundPayoutMicros: 0,
        payoutCcy: req.payoutCcy,
      });
      continue;
    }

    const res = evalDutyDrawbackV2({ req, docket, lot });
    results.push(res);

    if (res.status === 'ELIGIBLE') eligibleCount += 1;
    else if (res.status === 'PARTIAL_ELIGIBLE') partialCount += 1;
    else rejectedCount += 1;

    totalPayoutReportingMicros += convMidMicrosV1(
      res.netRefundPayoutMicros,
      res.payoutCcy,
      reportingCcy,
      params.quotes,
    );
  }

  return {
    reportingCcy,
    totalClaims: results.length,
    eligibleCount,
    partialCount,
    rejectedCount,
    totalPayoutReportingMicros,
    results,
  };
}