import { convMidMicrosV1 } from '@/lib/fx/tariff-fx-v1';
import type { CcyIsoCode, FxQuoteEntry } from '@/types/bond-ledger-v2';

export interface ManifestLineItemV2 {
  lineId: string;
  skuCode: string;
  hsCode: string;
  units: number;
  declaredValueMicros: number;
  ccy: CcyIsoCode;
}

export interface ManifestRevisionV2 {
  revisionId: string;
  docketId: string;
  versionNum: number;
  submittedEpochMs: number;
  lines: ManifestLineItemV2[];
}

export interface ManifestLineDeltaV2 {
  lineId: string;
  changeKind: 'ADDED' | 'REMOVED' | 'MODIFIED' | 'UNCHANGED';
  unitDelta: number;
  valueDeltaTargetMicros: number;
  hsCodeChanged: boolean;
}

export interface ManifestDiffReportV2 {
  docketId: string;
  fromVersion: number;
  toVersion: number;
  targetCcy: CcyIsoCode;
  addedCount: number;
  removedCount: number;
  modifiedCount: number;
  netUnitDelta: number;
  netValueDeltaTargetMicros: number;
  amendmentFeeTargetMicros: number;
  requiresReinspection: boolean;
  deltas: ManifestLineDeltaV2[];
}

export function diffManifestRevisionsV2(params: {
  previous: ManifestRevisionV2;
  next: ManifestRevisionV2;
  targetCcy: CcyIsoCode;
  quotes?: FxQuoteEntry[];
}): ManifestDiffReportV2 {
  const { previous, next, targetCcy, quotes } = params;
  const prevMap = new Map<string, ManifestLineItemV2>();
  for (const line of previous.lines) {
    prevMap.set(line.lineId, line);
  }
  const nextMap = new Map<string, ManifestLineItemV2>();
  for (const line of next.lines) {
    nextMap.set(line.lineId, line);
  }

  const allLineIds = Array.from(new Set([...prevMap.keys(), ...nextMap.keys()])).sort();
  const deltas: ManifestLineDeltaV2[] = [];
  let addedCount = 0;
  let removedCount = 0;
  let modifiedCount = 0;
  let netUnitDelta = 0;
  let netValueDeltaTargetMicros = 0;
  let hsCodeChangedAny = false;

  for (const lineId of allLineIds) {
    const prevLine = prevMap.get(lineId);
    const nextLine = nextMap.get(lineId);

    if (!prevLine && nextLine) {
      addedCount += 1;
      const valNext = convMidMicrosV1(nextLine.declaredValueMicros, nextLine.ccy, targetCcy, quotes);
      netUnitDelta += nextLine.units;
      netValueDeltaTargetMicros += valNext;
      deltas.push({
        lineId,
        changeKind: 'ADDED',
        unitDelta: nextLine.units,
        valueDeltaTargetMicros: valNext,
        hsCodeChanged: false,
      });
      continue;
    }

    if (prevLine && !nextLine) {
      removedCount += 1;
      const valPrev = convMidMicrosV1(prevLine.declaredValueMicros, prevLine.ccy, targetCcy, quotes);
      netUnitDelta -= prevLine.units;
      netValueDeltaTargetMicros -= valPrev;
      deltas.push({
        lineId,
        changeKind: 'REMOVED',
        unitDelta: -prevLine.units,
        valueDeltaTargetMicros: -valPrev,
        hsCodeChanged: false,
      });
      continue;
    }

    if (prevLine && nextLine) {
      const valPrev = convMidMicrosV1(prevLine.declaredValueMicros, prevLine.ccy, targetCcy, quotes);
      const valNext = convMidMicrosV1(nextLine.declaredValueMicros, nextLine.ccy, targetCcy, quotes);
      const unitDelta = nextLine.units - prevLine.units;
      const valueDelta = valNext - valPrev;
      const hsCodeChanged = prevLine.hsCode !== nextLine.hsCode;

      if (hsCodeChanged) {
        hsCodeChangedAny = true;
      }

      const isModified = unitDelta !== 0 || valueDelta !== 0 || hsCodeChanged || prevLine.skuCode !== nextLine.skuCode;
      if (isModified) {
        modifiedCount += 1;
      }
      netUnitDelta += unitDelta;
      netValueDeltaTargetMicros += valueDelta;

      deltas.push({
        lineId,
        changeKind: isModified ? 'MODIFIED' : 'UNCHANGED',
        unitDelta,
        valueDeltaTargetMicros: valueDelta,
        hsCodeChanged,
      });
    }
  }

  const changedLines = addedCount + removedCount + modifiedCount;
  const baseAmendmentUsd = changedLines === 0 ? 0 : 250_000 + changedLines * 75_000;
  const amendmentFeeTargetMicros = convMidMicrosV1(baseAmendmentUsd, 'USD', targetCcy, quotes);
  const requiresReinspection =
    hsCodeChangedAny || Math.abs(netUnitDelta) >= 50 || removedCount >= 2;

  return {
    docketId: next.docketId,
    fromVersion: previous.versionNum,
    toVersion: next.versionNum,
    targetCcy,
    addedCount,
    removedCount,
    modifiedCount,
    netUnitDelta,
    netValueDeltaTargetMicros,
    amendmentFeeTargetMicros,
    requiresReinspection,
    deltas,
  };
}