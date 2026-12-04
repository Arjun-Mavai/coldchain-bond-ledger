import { isBayThermalHealthyV2 } from '@/lib/engine/v2/bay-rebalance-v2';
import type { LotPayloadRecord } from '@/types/bond-core';
import type { ThermalExcursionEvent, WarehouseBayState } from '@/types/bond-ledger-v2';

export type QuarantineActionTag = 'HOLD_BAY' | 'ADJACENT_MONITOR' | 'CLEAR';

export interface QuarantineDirectiveV2 {
  bayId: string;
  action: QuarantineActionTag;
  triggerReasons: string[];
  criticalEventCount: number;
  breachEventCount: number;
  affectedUnits: number;
  estimatedExposureMicros: number;
}

export interface QuarantineReleaseRequestV2 {
  bayId: string;
  supervisorId: string;
  qaSignoffToken: string;
  calibrationVerified: boolean;
  cleanRoomSwabPassed: boolean;
  releaseEpochMs: number;
}

export interface QuarantineReleaseOutcomeV2 {
  released: boolean;
  errorCode?:
    | 'BAY_NOT_LOCKED'
    | 'THERMAL_STILL_UNHEALTHY'
    | 'MISSING_SUPERVISOR'
    | 'INVALID_QA_TOKEN'
    | 'CALIBRATION_REQUIRED'
    | 'SWAB_FAILED';
  nextBay: WarehouseBayState;
}

export function evaluateQuarantineDirectivesV2(params: {
  bays: WarehouseBayState[];
  excursions: ThermalExcursionEvent[];
  lotsByBay: Record<string, LotPayloadRecord[]>;
  adjacencyMap?: Record<string, string[]>;
}): QuarantineDirectiveV2[] {
  const { bays, excursions, lotsByBay, adjacencyMap = {} } = params;
  const heldBayIds = new Set<string>();
  const prelim = new Map<string, QuarantineDirectiveV2>();

  for (const bay of bays) {
    const bayExcursions = excursions.filter((e) => e.bayId === bay.bayId);
    const criticalEventCount = bayExcursions.filter((e) => e.severityLevel === 'CRITICAL').length;
    const breachEventCount = bayExcursions.filter((e) => e.severityLevel === 'BREACH').length;
    const triggerReasons: string[] = [];

    if (!isBayThermalHealthyV2(bay)) {
      triggerReasons.push('LIVE_TEMP_OUT_OF_BAND');
    }
    if (criticalEventCount > 0) {
      triggerReasons.push('CRITICAL_EXCURSION_RECORDED');
    }
    if (breachEventCount >= 2) {
      triggerReasons.push('REPEATED_BREACH_THRESHOLD');
    }
    if (bay.lockedForAudit) {
      triggerReasons.push('AUDIT_LOCK_PRESENT');
    }

    const bayLots = lotsByBay[bay.bayId] ?? [];
    const estimatedExposureMicros = bayLots.reduce((acc, l) => acc + l.declaredValueMicros, 0);
    const shouldHold = triggerReasons.length > 0;

    if (shouldHold) {
      heldBayIds.add(bay.bayId);
    }

    prelim.set(bay.bayId, {
      bayId: bay.bayId,
      action: shouldHold ? 'HOLD_BAY' : 'CLEAR',
      triggerReasons,
      criticalEventCount,
      breachEventCount,
      affectedUnits: bay.occupiedUnits,
      estimatedExposureMicros,
    });
  }

  for (const heldId of heldBayIds) {
    const neighbors = adjacencyMap[heldId] ?? [];
    for (const neighborId of neighbors) {
      const directive = prelim.get(neighborId);
      if (directive && directive.action === 'CLEAR') {
        directive.action = 'ADJACENT_MONITOR';
        directive.triggerReasons.push(`ADJACENT_TO_HELD:${heldId}`);
      }
    }
  }

  return Array.from(prelim.values());
}

export function applyQuarantineLockV2(
  bay: WarehouseBayState,
  directive: QuarantineDirectiveV2,
): WarehouseBayState {
  if (directive.action !== 'HOLD_BAY') {
    return bay;
  }
  return {
    ...bay,
    lockedForAudit: true,
  };
}

export function processQuarantineReleaseV2(
  bay: WarehouseBayState,
  req: QuarantineReleaseRequestV2,
): QuarantineReleaseOutcomeV2 {
  if (!bay.lockedForAudit) {
    return { released: false, errorCode: 'BAY_NOT_LOCKED', nextBay: bay };
  }
  if (!req.supervisorId || req.supervisorId.trim().length < 3) {
    return { released: false, errorCode: 'MISSING_SUPERVISOR', nextBay: bay };
  }
  if (!req.qaSignoffToken || !req.qaSignoffToken.startsWith('QA-')) {
    return { released: false, errorCode: 'INVALID_QA_TOKEN', nextBay: bay };
  }
  if (!req.calibrationVerified) {
    return { released: false, errorCode: 'CALIBRATION_REQUIRED', nextBay: bay };
  }
  if (!req.cleanRoomSwabPassed) {
    return { released: false, errorCode: 'SWAB_FAILED', nextBay: bay };
  }
  if (!isBayThermalHealthyV2(bay)) {
    return { released: false, errorCode: 'THERMAL_STILL_UNHEALTHY', nextBay: bay };
  }

  return {
    released: true,
    nextBay: {
      ...bay,
      lockedForAudit: false,
      lastSensorEpochMs: req.releaseEpochMs,
    },
  };
}