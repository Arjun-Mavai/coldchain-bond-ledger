import type { LotPayloadRecord } from '@/types/bond-core';
import type {
  BayThermalClass,
  ThermalExcursionEvent,
  WarehouseBayState,
} from '@/types/bond-ledger-v2';

export interface SensorReadingSample {
  sampleId: string;
  bayId: string;
  tempCelsiusTenths: number;
  humidityPctTenths: number;
  tsEpochMs: number;
}

export interface ThermalEnvelopeSpec {
  thermalClass: BayThermalClass;
  warnDeltaTenths: number;
  breachDeltaTenths: number;
  criticalDeltaTenths: number;
  maxConsecutiveWarnMins: number;
  maxConsecutiveBreachMins: number;
}

export interface TelemetryWindowReportV2 {
  bayId: string;
  lotRefId: string;
  sampleCount: number;
  minTempTenths: number;
  maxTempTenths: number;
  meanTempTenths: number;
  mktProxyTenths: number;
  excursions: ThermalExcursionEvent[];
  quarantineRecommended: boolean;
  sensorGapDetected: boolean;
  maxGapMinutes: number;
}

const ENVELOPE_SPECS: Record<BayThermalClass, ThermalEnvelopeSpec> = {
  ULTRA_NEG80: {
    thermalClass: 'ULTRA_NEG80',
    warnDeltaTenths: 30,
    breachDeltaTenths: 60,
    criticalDeltaTenths: 100,
    maxConsecutiveWarnMins: 20,
    maxConsecutiveBreachMins: 10,
  },
  DEEP_NEG20: {
    thermalClass: 'DEEP_NEG20',
    warnDeltaTenths: 25,
    breachDeltaTenths: 50,
    criticalDeltaTenths: 90,
    maxConsecutiveWarnMins: 30,
    maxConsecutiveBreachMins: 15,
  },
  CHILL_2_8: {
    thermalClass: 'CHILL_2_8',
    warnDeltaTenths: 15,
    breachDeltaTenths: 30,
    criticalDeltaTenths: 50,
    maxConsecutiveWarnMins: 45,
    maxConsecutiveBreachMins: 20,
  },
  AMBIENT_BOND: {
    thermalClass: 'AMBIENT_BOND',
    warnDeltaTenths: 40,
    breachDeltaTenths: 80,
    criticalDeltaTenths: 140,
    maxConsecutiveWarnMins: 90,
    maxConsecutiveBreachMins: 45,
  },
};

export function getThermalEnvelopeV2(thermalClass: BayThermalClass): ThermalEnvelopeSpec {
  return ENVELOPE_SPECS[thermalClass];
}

export function calcDeviationTenthsV2(tempTenths: number, bay: WarehouseBayState): number {
  if (tempTenths > bay.maxAllowedTempTenths) {
    return tempTenths - bay.maxAllowedTempTenths;
  }
  if (tempTenths < bay.minAllowedTempTenths) {
    return bay.minAllowedTempTenths - tempTenths;
  }
  return 0;
}

export function calcMktProxyTenthsV2(samples: SensorReadingSample[]): number {
  if (samples.length === 0) {
    return 0;
  }
  let weightedSum = 0;
  let weightTotal = 0;
  for (const s of samples) {
    const tempC = s.tempCelsiusTenths / 10;
    const weight = Math.exp((tempC + 80) / 40);
    weightedSum += tempC * weight;
    weightTotal += weight;
  }
  if (weightTotal === 0) {
    return 0;
  }
  return Math.round((weightedSum / weightTotal) * 10);
}

export function classifyExcursionSeverityV2(
  peakDeviationTenths: number,
  durationMinutes: number,
  spec: ThermalEnvelopeSpec,
): 'WARN' | 'BREACH' | 'CRITICAL' | null {
  if (peakDeviationTenths <= 0) {
    return null;
  }
  if (
    peakDeviationTenths >= spec.criticalDeltaTenths ||
    (peakDeviationTenths >= spec.breachDeltaTenths &&
      durationMinutes >= spec.maxConsecutiveBreachMins)
  ) {
    return 'CRITICAL';
  }
  if (
    peakDeviationTenths >= spec.breachDeltaTenths ||
    (peakDeviationTenths >= spec.warnDeltaTenths && durationMinutes >= spec.maxConsecutiveWarnMins)
  ) {
    return 'BREACH';
  }
  if (peakDeviationTenths >= spec.warnDeltaTenths) {
    return 'WARN';
  }
  return null;
}

export function analyzeTelemetryWindowV2(params: {
  bay: WarehouseBayState;
  lot: LotPayloadRecord;
  samples: SensorReadingSample[];
  maxAllowedGapMinutes?: number;
}): TelemetryWindowReportV2 {
  const { bay, lot } = params;
  const maxAllowedGapMinutes = params.maxAllowedGapMinutes ?? 30;
  const sorted = [...params.samples]
    .filter((s) => s.bayId === bay.bayId)
    .sort((a, b) => a.tsEpochMs - b.tsEpochMs);

  if (sorted.length === 0) {
    return {
      bayId: bay.bayId,
      lotRefId: lot.lotRefId,
      sampleCount: 0,
      minTempTenths: bay.tempCelsiusTenths,
      maxTempTenths: bay.tempCelsiusTenths,
      meanTempTenths: bay.tempCelsiusTenths,
      mktProxyTenths: bay.tempCelsiusTenths,
      excursions: [],
      quarantineRecommended: lot.thermalBreachCount >= 3,
      sensorGapDetected: false,
      maxGapMinutes: 0,
    };
  }

  const spec = getThermalEnvelopeV2(bay.thermalClass);
  let minTempTenths = sorted[0].tempCelsiusTenths;
  let maxTempTenths = sorted[0].tempCelsiusTenths;
  let sumTempTenths = 0;
  let maxGapMinutes = 0;

  const excursions: ThermalExcursionEvent[] = [];
  let activeStartMs: number | null = null;
  let activePeakTemp = 0;
  let activePeakDev = 0;
  let excursionSeq = 0;

  const flushExcursion = (endMs: number) => {
    if (activeStartMs === null) {
      return;
    }
    const durationMinutes = Math.max(1, Math.round((endMs - activeStartMs) / 60_000));
    const severity = classifyExcursionSeverityV2(activePeakDev, durationMinutes, spec);
    if (severity) {
      excursionSeq += 1;
      excursions.push({
        eventId: `EXC-${bay.bayId}-${lot.lotRefId}-${excursionSeq}`,
        bayId: bay.bayId,
        lotRefId: lot.lotRefId,
        peakTempTenths: activePeakTemp,
        durationMinutes,
        severityLevel: severity,
        detectedEpochMs: activeStartMs,
      });
    }
    activeStartMs = null;
    activePeakTemp = 0;
    activePeakDev = 0;
  };

  for (let i = 0; i < sorted.length; i += 1) {
    const sample = sorted[i];
    if (sample.tempCelsiusTenths < minTempTenths) {
      minTempTenths = sample.tempCelsiusTenths;
    }
    if (sample.tempCelsiusTenths > maxTempTenths) {
      maxTempTenths = sample.tempCelsiusTenths;
    }
    sumTempTenths += sample.tempCelsiusTenths;

    if (i > 0) {
      const gapMins = Math.round((sample.tsEpochMs - sorted[i - 1].tsEpochMs) / 60_000);
      if (gapMins > maxGapMinutes) {
        maxGapMinutes = gapMins;
      }
    }

    const dev = calcDeviationTenthsV2(sample.tempCelsiusTenths, bay);
    if (dev > 0) {
      if (activeStartMs === null) {
        activeStartMs = sample.tsEpochMs;
        activePeakTemp = sample.tempCelsiusTenths;
        activePeakDev = dev;
      } else if (dev > activePeakDev) {
        activePeakDev = dev;
        activePeakTemp = sample.tempCelsiusTenths;
      }
    } else {
      flushExcursion(sample.tsEpochMs);
    }
  }

  flushExcursion(sorted[sorted.length - 1].tsEpochMs);

  const meanTempTenths = Math.round(sumTempTenths / sorted.length);
  const mktProxyTenths = calcMktProxyTenthsV2(sorted);
  const criticalOrBreachCount = excursions.filter(
    (e) => e.severityLevel === 'CRITICAL' || e.severityLevel === 'BREACH',
  ).length;
  const hasCritical = excursions.some((e) => e.severityLevel === 'CRITICAL');
  const quarantineRecommended =
    hasCritical || lot.thermalBreachCount + criticalOrBreachCount >= 3;

  return {
    bayId: bay.bayId,
    lotRefId: lot.lotRefId,
    sampleCount: sorted.length,
    minTempTenths,
    maxTempTenths,
    meanTempTenths,
    mktProxyTenths,
    excursions,
    quarantineRecommended,
    sensorGapDetected: maxGapMinutes > maxAllowedGapMinutes,
    maxGapMinutes,
  };
}