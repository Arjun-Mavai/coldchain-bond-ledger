import { describe, expect, it } from 'vitest';
import { diffManifestRevisionsV2 } from '@/lib/customs/manifest-diff-v2';
import {
  effectiveCollateralValueV2,
  runPortfolioExposureRollupV2,
  type CollateralInstrumentV2,
} from '@/lib/governance/bond-limit-matrix-v2';
import { resetVaultStoreV2 } from '@/lib/store/mem-vault-v2';
import {
  buildCarrierScorecardsV2,
  evaluateDispatchSlaV2,
  type CarrierDispatchRecordV2,
} from '@/lib/telemetry/cold-chain-sla-v2';

describe('bond-limit-matrix-v2, cold-chain-sla-v2, and manifest-diff-v2', () => {
  const asOfMs = Date.UTC(2026, 11, 3, 12, 0, 0);

  it('applies collateral haircuts, expiry checks, and computes portfolio deficits', () => {
    const vault = resetVaultStoreV2();
    const instruments: CollateralInstrumentV2[] = [
      {
        instrumentId: 'BG-01',
        importerRef: 'IMP_PHARMA_WEST',
        instrumentType: 'BANK_GUARANTEE',
        ccy: 'USD',
        faceValueMicros: 40_000_000,
        issuedEpochMs: asOfMs - 60 * 86_400_000,
        expiresEpochMs: asOfMs + 90 * 86_400_000,
        issuerRating: 'AA',
        revoked: false,
      },
      {
        instrumentId: 'SB-OLD',
        importerRef: 'IMP_BIO_SOUTH',
        instrumentType: 'SURETY_BOND',
        ccy: 'USD',
        faceValueMicros: 50_000_000,
        issuedEpochMs: asOfMs - 200 * 86_400_000,
        expiresEpochMs: asOfMs - 1 * 86_400_000,
        issuerRating: 'BBB',
        revoked: false,
      },
    ];

    const expiredCheck = effectiveCollateralValueV2(instruments[1], asOfMs, 'USD');
    expect(expiredCheck.eligible).toBe(false);
    expect(expiredCheck.reason).toBe('EXPIRED');

    const rollup = runPortfolioExposureRollupV2({
      dockets: vault.listDockets(),
      docketCcyMap: { DCK_MUM_01: 'USD', DCK_BLR_02: 'USD' },
      instruments,
      asOfEpochMs: asOfMs,
      reportingCcy: 'USD',
    });

    expect(rollup.importerCount).toBe(2);
    expect(rollup.deficitImporterCount).toBe(1);
    const west = rollup.importers.find((i) => i.importerRef === 'IMP_PHARMA_WEST')!;
    expect(west.status).toBe('COVERED');
    const south = rollup.importers.find((i) => i.importerRef === 'IMP_BIO_SOUTH')!;
    expect(south.status).toBe('NO_COLLATERAL');
    expect(south.deficitMicros).toBeGreaterThan(0);
  });

  it('scores carrier SLA performance and computes delay and thermal rebates', () => {
    const records: CarrierDispatchRecordV2[] = [
      {
        dispatchId: 'DSP-1',
        carrierCode: 'CAR_ARCTIC',
        laneId: 'LN_INNSA_FRZA_EXP',
        docketId: 'DCK_MUM_01',
        plannedHours: 6,
        actualHours: 6,
        freightFeeMicros: 10_000_000,
        freightCcy: 'USD',
        excursions: [],
      },
      {
        dispatchId: 'DSP-2',
        carrierCode: 'CAR_ARCTIC',
        laneId: 'LN_INNSA_FRZA_EXP',
        docketId: 'DCK_MUM_01',
        plannedHours: 6,
        actualHours: 10,
        freightFeeMicros: 10_000_000,
        freightCcy: 'USD',
        excursions: [
          {
            eventId: 'E-1',
            bayId: 'BAY_FRZ_01',
            lotRefId: 'LOT_BIO_771',
            peakTempTenths: -110,
            durationMinutes: 25,
            severityLevel: 'BREACH',
            detectedEpochMs: asOfMs,
          },
        ],
      },
    ];

    const eval2 = evaluateDispatchSlaV2(records[1], 'USD');
    expect(eval2.delayHours).toBe(4);
    expect(eval2.thermalCompliant).toBe(false);
    expect(eval2.slaGrade).toBe('C');
    expect(eval2.totalRebateTargetMicros).toBe(2_500_000);

    const cards = buildCarrierScorecardsV2(records, 'USD');
    expect(cards).toHaveLength(1);
    expect(cards[0].onTimeRateBps).toBe(5000);
    expect(cards[0].overallGrade).toBe('F');
  });

  it('diffs manifest revisions and flags reinspection on HS code changes', () => {
    const report = diffManifestRevisionsV2({
      previous: {
        revisionId: 'REV-1',
        docketId: 'DCK_MUM_01',
        versionNum: 1,
        submittedEpochMs: asOfMs - 3_600_000,
        lines: [
          {
            lineId: 'L1',
            skuCode: 'VAX-1',
            hsCode: '3002.41',
            units: 100,
            declaredValueMicros: 10_000_000,
            ccy: 'USD',
          },
          {
            lineId: 'L2',
            skuCode: 'VAX-2',
            hsCode: '3004.31',
            units: 50,
            declaredValueMicros: 5_000_000,
            ccy: 'USD',
          },
        ],
      },
      next: {
        revisionId: 'REV-2',
        docketId: 'DCK_MUM_01',
        versionNum: 2,
        submittedEpochMs: asOfMs,
        lines: [
          {
            lineId: 'L1',
            skuCode: 'VAX-1',
            hsCode: '3004.31',
            units: 120,
            declaredValueMicros: 12_000_000,
            ccy: 'USD',
          },
          {
            lineId: 'L3',
            skuCode: 'VAX-3',
            hsCode: '2936.27',
            units: 30,
            declaredValueMicros: 3_000_000,
            ccy: 'EUR',
          },
        ],
      },
      targetCcy: 'USD',
    });

    expect(report.addedCount).toBe(1);
    expect(report.removedCount).toBe(1);
    expect(report.modifiedCount).toBe(1);
    expect(report.requiresReinspection).toBe(true);
    expect(report.amendmentFeeTargetMicros).toBeGreaterThan(0);
  });
});