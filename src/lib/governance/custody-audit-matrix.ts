import { bayFreeCapacityV2, isBayThermalHealthyV2 } from '@/lib/engine/v2/bay-rebalance-v2';
import { rollupBondNotesV2 } from '@/lib/reconcile/v2/bond-reconcile-v2';
import type { DocketHeaderState } from '@/types/bond-core';
import type {
  CcyIsoCode,
  CustomsBondNote,
  ThermalExcursionEvent,
  WarehouseBayState,
} from '@/types/bond-ledger-v2';

export interface BayAuditFinding {
  bayId: string;
  facilityCode: string;
  utilizationPct: number;
  freeUnits: number;
  thermalHealthy: boolean;
  lockedForAudit: boolean;
  alerts: string[];
}

export interface CustodySnapshotBundle {
  version: '2.0.0';
  generatedEpochMs: number;
  periodKey: string;
  reportingCcy: CcyIsoCode;
  docketCount: number;
  openDocketCount: number;
  totalOccupiedUnits: number;
  totalBayCapacityUnits: number;
  totalActiveBondNotesMicros: number;
  criticalExcursionCount: number;
  bayFindings: BayAuditFinding[];
}

export function evaluateBayAuditMatrix(bays: WarehouseBayState[]): BayAuditFinding[] {
  const findings: BayAuditFinding[] = [];
  for (const bay of bays) {
    const freeUnits = bayFreeCapacityV2(bay);
    const utilizationPct =
      bay.maxPalletUnits > 0
        ? Math.round(((bay.occupiedUnits + bay.reservedUnits) / bay.maxPalletUnits) * 10_000) / 100
        : 0;
    const thermalHealthy = isBayThermalHealthyV2(bay);
    const alerts: string[] = [];

    if (!thermalHealthy) {
      alerts.push('THERMAL_OUT_OF_BAND');
    }
    if (bay.occupiedUnits + bay.reservedUnits > bay.maxPalletUnits) {
      alerts.push('BAY_OVERALLOCATED');
    }
    if (utilizationPct >= 90) {
      alerts.push('BAY_HIGH_UTILIZATION');
    }
    if (bay.lockedForAudit) {
      alerts.push('BAY_AUDIT_LOCK_ACTIVE');
    }

    findings.push({
      bayId: bay.bayId,
      facilityCode: bay.facilityCode,
      utilizationPct,
      freeUnits,
      thermalHealthy,
      lockedForAudit: bay.lockedForAudit,
      alerts,
    });
  }
  return findings;
}

export function buildCustodySnapshotV2(params: {
  dockets: DocketHeaderState[];
  bays: WarehouseBayState[];
  bondNotes: CustomsBondNote[];
  excursions: ThermalExcursionEvent[];
  periodKey: string;
  reportingCcy?: CcyIsoCode;
  nowEpochMs: number;
}): CustodySnapshotBundle {
  const reportingCcy = params.reportingCcy ?? 'USD';
  const bayFindings = evaluateBayAuditMatrix(params.bays);

  let openDocketCount = 0;
  let totalActiveBondNotesMicros = 0;
  for (const docket of params.dockets) {
    if (docket.phaseState === 'OPEN' || docket.phaseState === 'HELD') {
      openDocketCount += 1;
    }
    const noteStats = rollupBondNotesV2(docket.docketId, params.bondNotes, reportingCcy);
    totalActiveBondNotesMicros += noteStats.convertedTotalMicros;
  }

  let totalOccupiedUnits = 0;
  let totalBayCapacityUnits = 0;
  for (const bay of params.bays) {
    totalOccupiedUnits += bay.occupiedUnits;
    totalBayCapacityUnits += bay.maxPalletUnits;
  }

  const criticalExcursionCount = params.excursions.filter(
    (e) => e.severityLevel === 'CRITICAL',
  ).length;

  return {
    version: '2.0.0',
    generatedEpochMs: params.nowEpochMs,
    periodKey: params.periodKey,
    reportingCcy,
    docketCount: params.dockets.length,
    openDocketCount,
    totalOccupiedUnits,
    totalBayCapacityUnits,
    totalActiveBondNotesMicros,
    criticalExcursionCount,
    bayFindings,
  };
}