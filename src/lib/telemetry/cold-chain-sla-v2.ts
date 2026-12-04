import { convMidMicrosV1 } from '@/lib/fx/tariff-fx-v1';
import type { CcyIsoCode, FxQuoteEntry, ThermalExcursionEvent } from '@/types/bond-ledger-v2';

export interface CarrierDispatchRecordV2 {
  dispatchId: string;
  carrierCode: string;
  laneId: string;
  docketId: string;
  plannedHours: number;
  actualHours: number;
  freightFeeMicros: number;
  freightCcy: CcyIsoCode;
  excursions: ThermalExcursionEvent[];
}

export interface DispatchSlaEvalV2 {
  dispatchId: string;
  carrierCode: string;
  delayHours: number;
  onTime: boolean;
  thermalCompliant: boolean;
  delayPenaltyMicros: number;
  thermalPenaltyMicros: number;
  totalRebateTargetMicros: number;
  slaGrade: 'A' | 'B' | 'C' | 'F';
}

export interface CarrierScorecardV2 {
  carrierCode: string;
  dispatchCount: number;
  onTimeRateBps: number;
  thermalComplianceRateBps: number;
  totalRebateTargetMicros: number;
  overallGrade: 'A' | 'B' | 'C' | 'F';
  dispatches: DispatchSlaEvalV2[];
}

export function evaluateDispatchSlaV2(
  record: CarrierDispatchRecordV2,
  targetCcy: CcyIsoCode,
  quotes?: FxQuoteEntry[],
): DispatchSlaEvalV2 {
  const delayHours = Math.max(0, record.actualHours - record.plannedHours);
  const onTime = delayHours === 0;

  let criticalCount = 0;
  let breachCount = 0;
  let warnCount = 0;
  for (const exc of record.excursions) {
    if (exc.severityLevel === 'CRITICAL') criticalCount += 1;
    else if (exc.severityLevel === 'BREACH') breachCount += 1;
    else warnCount += 1;
  }

  const thermalCompliant = criticalCount === 0 && breachCount === 0;
  const freightTargetMicros = convMidMicrosV1(
    record.freightFeeMicros,
    record.freightCcy,
    targetCcy,
    quotes,
  );

  const delayBps = Math.min(3000, delayHours * 250);
  const delayPenaltyMicros = Number((BigInt(freightTargetMicros) * BigInt(delayBps)) / 10_000n);

  const thermalBps = Math.min(6000, criticalCount * 3500 + breachCount * 1500 + warnCount * 300);
  const thermalPenaltyMicros = Number((BigInt(freightTargetMicros) * BigInt(thermalBps)) / 10_000n);

  const totalRebateTargetMicros = Math.min(
    freightTargetMicros,
    delayPenaltyMicros + thermalPenaltyMicros,
  );

  let slaGrade: DispatchSlaEvalV2['slaGrade'] = 'A';
  if (criticalCount > 0 || delayHours >= 12) {
    slaGrade = 'F';
  } else if (breachCount > 0 || delayHours >= 4) {
    slaGrade = 'C';
  } else if (warnCount > 0 || delayHours > 0) {
    slaGrade = 'B';
  }

  return {
    dispatchId: record.dispatchId,
    carrierCode: record.carrierCode,
    delayHours,
    onTime,
    thermalCompliant,
    delayPenaltyMicros,
    thermalPenaltyMicros,
    totalRebateTargetMicros,
    slaGrade,
  };
}

export function buildCarrierScorecardsV2(
  records: CarrierDispatchRecordV2[],
  targetCcy: CcyIsoCode = 'USD',
  quotes?: FxQuoteEntry[],
): CarrierScorecardV2[] {
  const grouped = new Map<string, CarrierDispatchRecordV2[]>();
  for (const rec of records) {
    const list = grouped.get(rec.carrierCode) ?? [];
    list.push(rec);
    grouped.set(rec.carrierCode, list);
  }

  const cards: CarrierScorecardV2[] = [];
  for (const [carrierCode, carrierRecords] of Array.from(grouped.entries()).sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    const dispatches = carrierRecords.map((r) => evaluateDispatchSlaV2(r, targetCcy, quotes));
    let onTimeCount = 0;
    let thermalOkCount = 0;
    let totalRebateTargetMicros = 0;

    for (const d of dispatches) {
      if (d.onTime) onTimeCount += 1;
      if (d.thermalCompliant) thermalOkCount += 1;
      totalRebateTargetMicros += d.totalRebateTargetMicros;
    }

    const onTimeRateBps =
      dispatches.length > 0 ? Math.round((onTimeCount / dispatches.length) * 10_000) : 10_000;
    const thermalComplianceRateBps =
      dispatches.length > 0 ? Math.round((thermalOkCount / dispatches.length) * 10_000) : 10_000;

    let overallGrade: CarrierScorecardV2['overallGrade'] = 'A';
    if (thermalComplianceRateBps < 7500 || onTimeRateBps < 6000) {
      overallGrade = 'F';
    } else if (thermalComplianceRateBps < 9000 || onTimeRateBps < 8000) {
      overallGrade = 'C';
    } else if (thermalComplianceRateBps < 9800 || onTimeRateBps < 9500) {
      overallGrade = 'B';
    }

    cards.push({
      carrierCode,
      dispatchCount: dispatches.length,
      onTimeRateBps,
      thermalComplianceRateBps,
      totalRebateTargetMicros,
      overallGrade,
      dispatches,
    });
  }

  return cards;
}