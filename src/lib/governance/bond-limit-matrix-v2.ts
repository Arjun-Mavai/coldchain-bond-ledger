import { convMidMicrosV1 } from '@/lib/fx/tariff-fx-v1';
import type { DocketHeaderState } from '@/types/bond-core';
import type { CcyIsoCode, FxQuoteEntry } from '@/types/bond-ledger-v2';

export type CollateralInstrumentType = 'BANK_GUARANTEE' | 'CASH_DEPOSIT' | 'SURETY_BOND' | 'LC_STANDBY';

export interface CollateralInstrumentV2 {
  instrumentId: string;
  importerRef: string;
  instrumentType: CollateralInstrumentType;
  ccy: CcyIsoCode;
  faceValueMicros: number;
  issuedEpochMs: number;
  expiresEpochMs: number;
  issuerRating: 'AAA' | 'AA' | 'A' | 'BBB' | 'UNRATED';
  revoked: boolean;
}

export interface ImporterExposureResultV2 {
  importerRef: string;
  reportingCcy: CcyIsoCode;
  activeInstrumentCount: number;
  expiredInstrumentCount: number;
  grossCollateralMicros: number;
  haircutAdjustedCollateralMicros: number;
  openDocketExposureMicros: number;
  availableHeadroomMicros: number;
  deficitMicros: number;
  coverageRatioBps: number;
  status: 'COVERED' | 'TIGHT' | 'DEFICIT' | 'NO_COLLATERAL';
  alerts: string[];
}

export interface PortfolioExposureRollupV2 {
  asOfEpochMs: number;
  reportingCcy: CcyIsoCode;
  importerCount: number;
  deficitImporterCount: number;
  totalHaircutCollateralMicros: number;
  totalExposureMicros: number;
  totalDeficitMicros: number;
  importers: ImporterExposureResultV2[];
}

const INSTRUMENT_HAIRCUT_BPS: Record<CollateralInstrumentType, number> = {
  CASH_DEPOSIT: 0,
  BANK_GUARANTEE: 500,
  LC_STANDBY: 800,
  SURETY_BOND: 1500,
};

const RATING_HAIRCUT_BPS: Record<CollateralInstrumentV2['issuerRating'], number> = {
  AAA: 0,
  AA: 200,
  A: 450,
  BBB: 900,
  UNRATED: 2500,
};

export function effectiveCollateralValueV2(
  inst: CollateralInstrumentV2,
  asOfEpochMs: number,
  targetCcy: CcyIsoCode,
  quotes?: FxQuoteEntry[],
): { eligible: boolean; reason?: string; grossTargetMicros: number; netTargetMicros: number } {
  if (inst.revoked) {
    return { eligible: false, reason: 'REVOKED', grossTargetMicros: 0, netTargetMicros: 0 };
  }
  if (inst.expiresEpochMs <= asOfEpochMs) {
    return { eligible: false, reason: 'EXPIRED', grossTargetMicros: 0, netTargetMicros: 0 };
  }
  if (inst.faceValueMicros <= 0) {
    return { eligible: false, reason: 'ZERO_VALUE', grossTargetMicros: 0, netTargetMicros: 0 };
  }

  const grossTargetMicros = convMidMicrosV1(inst.faceValueMicros, inst.ccy, targetCcy, quotes);
  const typeCut = INSTRUMENT_HAIRCUT_BPS[inst.instrumentType];
  const ratingCut = RATING_HAIRCUT_BPS[inst.issuerRating];
  const daysToExpiry = Math.floor((inst.expiresEpochMs - asOfEpochMs) / 86_400_000);
  const expiryCut = daysToExpiry <= 15 ? 1000 : daysToExpiry <= 30 ? 400 : 0;

  const totalHaircutBps = Math.min(8000, typeCut + ratingCut + expiryCut);
  const keepBps = 10_000 - totalHaircutBps;
  const netTargetMicros = Number((BigInt(grossTargetMicros) * BigInt(keepBps)) / 10_000n);

  return {
    eligible: true,
    grossTargetMicros,
    netTargetMicros,
  };
}

export function evaluateImporterExposureV2(params: {
  importerRef: string;
  dockets: DocketHeaderState[];
  docketCcyMap: Record<string, CcyIsoCode>;
  instruments: CollateralInstrumentV2[];
  asOfEpochMs: number;
  reportingCcy: CcyIsoCode;
  quotes?: FxQuoteEntry[];
}): ImporterExposureResultV2 {
  const { importerRef, dockets, docketCcyMap, instruments, asOfEpochMs, reportingCcy, quotes } =
    params;

  let activeInstrumentCount = 0;
  let expiredInstrumentCount = 0;
  let grossCollateralMicros = 0;
  let haircutAdjustedCollateralMicros = 0;
  const alerts: string[] = [];

  for (const inst of instruments) {
    if (inst.importerRef !== importerRef) {
      continue;
    }
    const evaluated = effectiveCollateralValueV2(inst, asOfEpochMs, reportingCcy, quotes);
    if (!evaluated.eligible) {
      if (evaluated.reason === 'EXPIRED') {
        expiredInstrumentCount += 1;
        alerts.push(`EXPIRED_INSTRUMENT:${inst.instrumentId}`);
      } else if (evaluated.reason === 'REVOKED') {
        alerts.push(`REVOKED_INSTRUMENT:${inst.instrumentId}`);
      }
      continue;
    }
    activeInstrumentCount += 1;
    grossCollateralMicros += evaluated.grossTargetMicros;
    haircutAdjustedCollateralMicros += evaluated.netTargetMicros;

    const daysLeft = Math.floor((inst.expiresEpochMs - asOfEpochMs) / 86_400_000);
    if (daysLeft <= 15) {
      alerts.push(`EXPIRING_SOON:${inst.instrumentId}`);
    }
  }

  let openDocketExposureMicros = 0;
  for (const docket of dockets) {
    if (docket.importerRef !== importerRef) {
      continue;
    }
    if (docket.phaseState === 'SETTLED' || docket.phaseState === 'VOIDED') {
      continue;
    }
    const ccy = docketCcyMap[docket.docketId] ?? 'USD';
    const rawExposure = docket.accumulatedDutyMicros + docket.accumulatedFeeMicros;
    openDocketExposureMicros += convMidMicrosV1(rawExposure, ccy, reportingCcy, quotes);
  }

  const availableHeadroomMicros = Math.max(
    0,
    haircutAdjustedCollateralMicros - openDocketExposureMicros,
  );
  const deficitMicros = Math.max(0, openDocketExposureMicros - haircutAdjustedCollateralMicros);

  const coverageRatioBps =
    openDocketExposureMicros === 0
      ? 10_000
      : Math.min(
          99_999,
          Number((BigInt(haircutAdjustedCollateralMicros) * 10_000n) / BigInt(openDocketExposureMicros)),
        );

  let status: ImporterExposureResultV2['status'] = 'COVERED';
  if (activeInstrumentCount === 0 && openDocketExposureMicros > 0) {
    status = 'NO_COLLATERAL';
    alerts.push('NO_ACTIVE_COLLATERAL');
  } else if (deficitMicros > 0) {
    status = 'DEFICIT';
    alerts.push('COLLATERAL_DEFICIT');
  } else if (coverageRatioBps < 11_500) {
    status = 'TIGHT';
    alerts.push('TIGHT_COLLATERAL_HEADROOM');
  }

  return {
    importerRef,
    reportingCcy,
    activeInstrumentCount,
    expiredInstrumentCount,
    grossCollateralMicros,
    haircutAdjustedCollateralMicros,
    openDocketExposureMicros,
    availableHeadroomMicros,
    deficitMicros,
    coverageRatioBps,
    status,
    alerts,
  };
}

export function runPortfolioExposureRollupV2(params: {
  dockets: DocketHeaderState[];
  docketCcyMap: Record<string, CcyIsoCode>;
  instruments: CollateralInstrumentV2[];
  asOfEpochMs: number;
  reportingCcy?: CcyIsoCode;
  quotes?: FxQuoteEntry[];
}): PortfolioExposureRollupV2 {
  const reportingCcy = params.reportingCcy ?? 'USD';
  const importerSet = new Set<string>();
  for (const d of params.dockets) {
    importerSet.add(d.importerRef);
  }
  for (const inst of params.instruments) {
    importerSet.add(inst.importerRef);
  }

  const importers: ImporterExposureResultV2[] = [];
  let deficitImporterCount = 0;
  let totalHaircutCollateralMicros = 0;
  let totalExposureMicros = 0;
  let totalDeficitMicros = 0;

  for (const importerRef of Array.from(importerSet).sort()) {
    const res = evaluateImporterExposureV2({
      importerRef,
      dockets: params.dockets,
      docketCcyMap: params.docketCcyMap,
      instruments: params.instruments,
      asOfEpochMs: params.asOfEpochMs,
      reportingCcy,
      quotes: params.quotes,
    });
    importers.push(res);
    if (res.status === 'DEFICIT' || res.status === 'NO_COLLATERAL') {
      deficitImporterCount += 1;
    }
    totalHaircutCollateralMicros += res.haircutAdjustedCollateralMicros;
    totalExposureMicros += res.openDocketExposureMicros;
    totalDeficitMicros += res.deficitMicros;
  }

  return {
    asOfEpochMs: params.asOfEpochMs,
    reportingCcy,
    importerCount: importers.length,
    deficitImporterCount,
    totalHaircutCollateralMicros,
    totalExposureMicros,
    totalDeficitMicros,
    importers,
  };
}