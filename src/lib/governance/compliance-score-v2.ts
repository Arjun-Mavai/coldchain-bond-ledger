import type { DocketHeaderState } from '@/types/bond-core';
import type { ThermalExcursionEvent, WarehouseBayState } from '@/types/bond-ledger-v2';

export type RiskBandTag = 'LOW' | 'MODERATE' | 'ELEVATED' | 'CRITICAL';

export interface ImporterComplianceCard {
  importerRef: string;
  docketCount: number;
  openDocketCount: number;
  avgBondUtilizationPct: number;
  avgUnitUtilizationPct: number;
  excursionPenaltyPoints: number;
  scoreOutOf100: number;
  riskBand: RiskBandTag;
  flags: string[];
}

export interface FacilityComplianceSummary {
  generatedEpochMs: number;
  importers: ImporterComplianceCard[];
  lockedBayIds: string[];
  criticalImporterRefs: string[];
}

export function classifyRiskBandV2(scoreOutOf100: number): RiskBandTag {
  if (scoreOutOf100 >= 85) {
    return 'LOW';
  }
  if (scoreOutOf100 >= 65) {
    return 'MODERATE';
  }
  if (scoreOutOf100 >= 40) {
    return 'ELEVATED';
  }
  return 'CRITICAL';
}

export function buildComplianceReportV2(params: {
  dockets: DocketHeaderState[];
  bays: WarehouseBayState[];
  excursions: ThermalExcursionEvent[];
  nowEpochMs: number;
}): FacilityComplianceSummary {
  const byImporter = new Map<string, DocketHeaderState[]>();
  for (const d of params.dockets) {
    const list = byImporter.get(d.importerRef) ?? [];
    list.push(d);
    byImporter.set(d.importerRef, list);
  }

  const importers: ImporterComplianceCard[] = [];
  const criticalImporterRefs: string[] = [];

  for (const [importerRef, dockets] of byImporter.entries()) {
    let openDocketCount = 0;
    let sumBondPct = 0;
    let sumUnitPct = 0;
    let excursionPenaltyPoints = 0;
    const flags: string[] = [];

    for (const d of dockets) {
      if (d.phaseState === 'OPEN' || d.phaseState === 'HELD') {
        openDocketCount += 1;
      }
      const usedDuty = d.accumulatedDutyMicros + d.accumulatedFeeMicros;
      const bondPct =
        d.maxDutyCeilingMicros > 0
          ? Math.min(200, (usedDuty / d.maxDutyCeilingMicros) * 100)
          : 0;
      const unitPct =
        d.maxUnitCap > 0 ? Math.min(200, (d.accumulatedUnits / d.maxUnitCap) * 100) : 0;

      sumBondPct += bondPct;
      sumUnitPct += unitPct;

      if (bondPct > 90) {
        flags.push(`HIGH_BOND_UTIL:${d.docketId}`);
      }
      if (d.phaseState === 'HELD') {
        flags.push(`DOCKET_HELD:${d.docketId}`);
      }
    }

    for (const exc of params.excursions) {
      if (exc.severityLevel === 'CRITICAL') {
        excursionPenaltyPoints += 20;
      } else if (exc.severityLevel === 'BREACH') {
        excursionPenaltyPoints += 10;
      } else {
        excursionPenaltyPoints += 3;
      }
    }

    const avgBondUtilizationPct =
      dockets.length > 0 ? Math.round((sumBondPct / dockets.length) * 100) / 100 : 0;
    const avgUnitUtilizationPct =
      dockets.length > 0 ? Math.round((sumUnitPct / dockets.length) * 100) / 100 : 0;

    let score = 100;
    if (avgBondUtilizationPct > 85) {
      score -= Math.round((avgBondUtilizationPct - 85) * 1.2);
    }
    if (avgUnitUtilizationPct > 90) {
      score -= Math.round((avgUnitUtilizationPct - 90) * 1.5);
    }
    score -= Math.min(50, excursionPenaltyPoints);
    const scoreOutOf100 = Math.max(0, Math.min(100, score));
    const riskBand = classifyRiskBandV2(scoreOutOf100);

    if (riskBand === 'CRITICAL') {
      criticalImporterRefs.push(importerRef);
    }

    importers.push({
      importerRef,
      docketCount: dockets.length,
      openDocketCount,
      avgBondUtilizationPct,
      avgUnitUtilizationPct,
      excursionPenaltyPoints,
      scoreOutOf100,
      riskBand,
      flags,
    });
  }

  const lockedBayIds = params.bays.filter((b) => b.lockedForAudit).map((b) => b.bayId);

  return {
    generatedEpochMs: params.nowEpochMs,
    importers,
    lockedBayIds,
    criticalImporterRefs,
  };
}