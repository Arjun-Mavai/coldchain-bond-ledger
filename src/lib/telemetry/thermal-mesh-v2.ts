import type { WarehouseBayState } from '@/types/bond-ledger-v2';

export interface ZoneSummaryV2 {
  zoneId: string;
  bayIds: string[];
  totalCapacity: number;
  totalOccupied: number;
  totalReserved: number;
  avgTempTenths: number;
  worstMarginTenths: number;
  anyLocked: boolean;
  healthState: 'NOMINAL' | 'WATCH' | 'DEGRADED';
}

export interface MeshTopologyReportV2 {
  generatedEpochMs: number;
  zones: ZoneSummaryV2[];
  isolatedBayIds: string[];
  totalMeshFreeUnits: number;
}

export function computeThermalMarginTenthsV2(bay: WarehouseBayState): number {
  const highMargin = bay.maxAllowedTempTenths - bay.tempCelsiusTenths;
  const lowMargin = bay.tempCelsiusTenths - bay.minAllowedTempTenths;
  return Math.min(highMargin, lowMargin);
}

export function buildThermalMeshReportV2(params: {
  bays: WarehouseBayState[];
  adjacency: Record<string, string[]>;
  nowEpochMs: number;
}): MeshTopologyReportV2 {
  const { bays, adjacency, nowEpochMs } = params;
  const zoneMap = new Map<string, WarehouseBayState[]>();

  for (const bay of bays) {
    const zoneKey = `${bay.facilityCode}_${bay.thermalClass}`;
    const list = zoneMap.get(zoneKey) ?? [];
    list.push(bay);
    zoneMap.set(zoneKey, list);
  }

  const zones: ZoneSummaryV2[] = [];
  let totalMeshFreeUnits = 0;

  for (const [zoneId, group] of Array.from(zoneMap.entries()).sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    let totalCapacity = 0;
    let totalOccupied = 0;
    let totalReserved = 0;
    let sumTemp = 0;
    let worstMarginTenths = Number.POSITIVE_INFINITY;
    let anyLocked = false;

    for (const bay of group) {
      totalCapacity += bay.maxPalletUnits;
      totalOccupied += bay.occupiedUnits;
      totalReserved += bay.reservedUnits;
      sumTemp += bay.tempCelsiusTenths;
      const margin = computeThermalMarginTenthsV2(bay);
      if (margin < worstMarginTenths) {
        worstMarginTenths = margin;
      }
      if (bay.lockedForAudit) {
        anyLocked = true;
      }
      const free = Math.max(0, bay.maxPalletUnits - bay.occupiedUnits - bay.reservedUnits);
      totalMeshFreeUnits += free;
    }

    const avgTempTenths = group.length > 0 ? Math.round(sumTemp / group.length) : 0;
    const safeMargin = Number.isFinite(worstMarginTenths) ? worstMarginTenths : 0;

    let healthState: ZoneSummaryV2['healthState'] = 'NOMINAL';
    if (safeMargin < 0 || anyLocked) {
      healthState = 'DEGRADED';
    } else if (safeMargin <= 15) {
      healthState = 'WATCH';
    }

    zones.push({
      zoneId,
      bayIds: group.map((b) => b.bayId),
      totalCapacity,
      totalOccupied,
      totalReserved,
      avgTempTenths,
      worstMarginTenths: safeMargin,
      anyLocked,
      healthState,
    });
  }

  const isolatedBayIds: string[] = [];
  for (const bay of bays) {
    const links = adjacency[bay.bayId] ?? [];
    if (links.length === 0) {
      isolatedBayIds.push(bay.bayId);
    }
  }

  return {
    generatedEpochMs: nowEpochMs,
    zones,
    isolatedBayIds,
    totalMeshFreeUnits,
  };
}