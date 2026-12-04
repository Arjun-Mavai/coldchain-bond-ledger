import { convMidMicrosV1 } from '@/lib/fx/tariff-fx-v1';
import type { FacilityTierCode } from '@/types/bond-core';
import type { BayThermalClass, CcyIsoCode, FxQuoteEntry, WarehouseBayState } from '@/types/bond-ledger-v2';

export interface TransitLaneSpecV2 {
  laneId: string;
  originPort: string;
  destFacility: FacilityTierCode;
  supportedClasses: BayThermalClass[];
  transitHours: number;
  baseFreightPerUnitMicros: number;
  reeferSurchargePerHourMicros: number;
  laneCcy: CcyIsoCode;
  maxUnitsPerDispatch: number;
  customsEscortRequired: boolean;
  reliabilityBps: number;
}

export interface RoutePlanRequestV2 {
  requestId: string;
  originPort: string;
  requiredThermalClass: BayThermalClass;
  units: number;
  maxTransitHours: number;
  targetCcy: CcyIsoCode;
  prioritizeCost: boolean;
  quotes?: FxQuoteEntry[];
}

export interface RouteCandidateScoreV2 {
  laneId: string;
  destFacility: FacilityTierCode;
  assignedBayId: string;
  transitHours: number;
  totalCostLaneMicros: number;
  totalCostTargetMicros: number;
  escortFeeTargetMicros: number;
  reliabilityBps: number;
  compositeScore: number;
  warnings: string[];
}

export interface RoutePlanOutcomeV2 {
  requestId: string;
  feasible: boolean;
  rejectionReason?: 'NO_MATCHING_LANE' | 'NO_HEALTHY_BAY' | 'CAPACITY_SHORTFALL' | 'TRANSIT_SLA_BREACH';
  recommended?: RouteCandidateScoreV2;
  alternatives: RouteCandidateScoreV2[];
}

const DEFAULT_LANES_V2: TransitLaneSpecV2[] = [
  {
    laneId: 'LN_INNSA_FRZA_EXP',
    originPort: 'INNSA',
    destFacility: 'FRZ_A',
    supportedClasses: ['ULTRA_NEG80', 'DEEP_NEG20'],
    transitHours: 6,
    baseFreightPerUnitMicros: 320_000,
    reeferSurchargePerHourMicros: 45_000,
    laneCcy: 'INR',
    maxUnitsPerDispatch: 400,
    customsEscortRequired: true,
    reliabilityBps: 9850,
  },
  {
    laneId: 'LN_INNSA_CHLB_STD',
    originPort: 'INNSA',
    destFacility: 'CHILLED_B',
    supportedClasses: ['CHILL_2_8'],
    transitHours: 10,
    baseFreightPerUnitMicros: 190_000,
    reeferSurchargePerHourMicros: 22_000,
    laneCcy: 'INR',
    maxUnitsPerDispatch: 750,
    customsEscortRequired: false,
    reliabilityBps: 9600,
  },
  {
    laneId: 'LN_INNSA_BNDC_BLK',
    originPort: 'INNSA',
    destFacility: 'BOND_C',
    supportedClasses: ['AMBIENT_BOND'],
    transitHours: 14,
    baseFreightPerUnitMicros: 110_000,
    reeferSurchargePerHourMicros: 0,
    laneCcy: 'INR',
    maxUnitsPerDispatch: 1200,
    customsEscortRequired: false,
    reliabilityBps: 9400,
  },
  {
    laneId: 'LN_SGSIN_FRZA_AIR',
    originPort: 'SGSIN',
    destFacility: 'FRZ_A',
    supportedClasses: ['ULTRA_NEG80', 'DEEP_NEG20'],
    transitHours: 8,
    baseFreightPerUnitMicros: 540_000,
    reeferSurchargePerHourMicros: 80_000,
    laneCcy: 'SGD',
    maxUnitsPerDispatch: 300,
    customsEscortRequired: true,
    reliabilityBps: 9920,
  },
  {
    laneId: 'LN_NLRTM_CHLB_COR',
    originPort: 'NLRTM',
    destFacility: 'CHILLED_B',
    supportedClasses: ['CHILL_2_8', 'AMBIENT_BOND'],
    transitHours: 18,
    baseFreightPerUnitMicros: 410_000,
    reeferSurchargePerHourMicros: 35_000,
    laneCcy: 'EUR',
    maxUnitsPerDispatch: 600,
    customsEscortRequired: true,
    reliabilityBps: 9750,
  },
];

export function listDefaultLanesV2(): TransitLaneSpecV2[] {
  return [...DEFAULT_LANES_V2];
}

export function findEligibleBayForLaneV2(
  bays: WarehouseBayState[],
  facilityCode: FacilityTierCode,
  thermalClass: BayThermalClass,
  units: number,
): WarehouseBayState | null {
  const candidates = bays.filter((b) => {
    if (b.facilityCode !== facilityCode) return false;
    if (b.thermalClass !== thermalClass) return false;
    if (b.lockedForAudit) return false;
    const healthy =
      b.tempCelsiusTenths >= b.minAllowedTempTenths &&
      b.tempCelsiusTenths <= b.maxAllowedTempTenths;
    if (!healthy) return false;
    const free = b.maxPalletUnits - b.occupiedUnits - b.reservedUnits;
    return free >= units;
  });

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => {
    const freeA = a.maxPalletUnits - a.occupiedUnits - a.reservedUnits;
    const freeB = b.maxPalletUnits - b.occupiedUnits - b.reservedUnits;
    return freeB - freeA;
  });

  return candidates[0];
}

export function routeLegEvalV2(
  req: RoutePlanRequestV2,
  bays: WarehouseBayState[],
  lanes?: TransitLaneSpecV2[],
): RoutePlanOutcomeV2 {
  const activeLanes = lanes && lanes.length > 0 ? lanes : DEFAULT_LANES_V2;
  const portLanes = activeLanes.filter(
    (l) => l.originPort === req.originPort && l.supportedClasses.includes(req.requiredThermalClass),
  );

  if (portLanes.length === 0) {
    return {
      requestId: req.requestId,
      feasible: false,
      rejectionReason: 'NO_MATCHING_LANE',
      alternatives: [],
    };
  }

  const slaLanes = portLanes.filter((l) => l.transitHours <= req.maxTransitHours);
  if (slaLanes.length === 0) {
    return {
      requestId: req.requestId,
      feasible: false,
      rejectionReason: 'TRANSIT_SLA_BREACH',
      alternatives: [],
    };
  }

  const capLanes = slaLanes.filter((l) => l.maxUnitsPerDispatch >= req.units);
  if (capLanes.length === 0) {
    return {
      requestId: req.requestId,
      feasible: false,
      rejectionReason: 'CAPACITY_SHORTFALL',
      alternatives: [],
    };
  }

  const scored: RouteCandidateScoreV2[] = [];
  for (const lane of capLanes) {
    const bay = findEligibleBayForLaneV2(
      bays,
      lane.destFacility,
      req.requiredThermalClass,
      req.units,
    );
    if (!bay) {
      continue;
    }

    const freightMicros = lane.baseFreightPerUnitMicros * req.units;
    const reeferMicros = lane.reeferSurchargePerHourMicros * lane.transitHours;
    const escortLaneMicros = lane.customsEscortRequired ? 1_250_000 : 0;
    const totalCostLaneMicros = freightMicros + reeferMicros + escortLaneMicros;

    const totalCostTargetMicros = convMidMicrosV1(
      totalCostLaneMicros,
      lane.laneCcy,
      req.targetCcy,
      req.quotes,
    );
    const escortFeeTargetMicros = convMidMicrosV1(
      escortLaneMicros,
      lane.laneCcy,
      req.targetCcy,
      req.quotes,
    );

    const warnings: string[] = [];
    if (lane.reliabilityBps < 9500) {
      warnings.push('LOW_LANE_RELIABILITY');
    }
    if (lane.customsEscortRequired) {
      warnings.push('ESCORT_DISPATCH_NEEDED');
    }

    const costPenalty = Math.round(totalCostTargetMicros / 100_000);
    const speedPenalty = lane.transitHours * 15;
    const reliabilityBonus = Math.round(lane.reliabilityBps / 10);
    const compositeScore = req.prioritizeCost
      ? reliabilityBonus - costPenalty * 2 - speedPenalty
      : reliabilityBonus * 2 - costPenalty - speedPenalty * 2;

    scored.push({
      laneId: lane.laneId,
      destFacility: lane.destFacility,
      assignedBayId: bay.bayId,
      transitHours: lane.transitHours,
      totalCostLaneMicros,
      totalCostTargetMicros,
      escortFeeTargetMicros,
      reliabilityBps: lane.reliabilityBps,
      compositeScore,
      warnings,
    });
  }

  if (scored.length === 0) {
    return {
      requestId: req.requestId,
      feasible: false,
      rejectionReason: 'NO_HEALTHY_BAY',
      alternatives: [],
    };
  }

  scored.sort((a, b) => b.compositeScore - a.compositeScore);
  return {
    requestId: req.requestId,
    feasible: true,
    recommended: scored[0],
    alternatives: scored.slice(1),
  };
}