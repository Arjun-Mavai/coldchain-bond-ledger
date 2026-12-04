import { describe, expect, it } from 'vitest';
import { hsTariffFoldV2 } from '@/lib/customs/tariff-schedule-matrix-v2';
import { diffManifestRevisionsV2 } from '@/lib/customs/manifest-diff-v2';
import { calcDemurrageV1 } from '@/lib/demurrage/demurrage-slab-v1';
import { currentUtcPeriodKeyV2, evalBayTransferV2 } from '@/lib/engine/v2/bay-rebalance-v2';
import { runPortfolioExposureRollupV2 } from '@/lib/governance/bond-limit-matrix-v2';
import { buildComplianceReportV2 } from '@/lib/governance/compliance-score-v2';
import { evaluateQuarantineDirectivesV2 } from '@/lib/governance/bay-quarantine-v2';
import { runBatchReconcileV2 } from '@/lib/reconcile/v2/bond-reconcile-v2';
import { routeLegEvalV2 } from '@/lib/routing/coldchain-route-planner-v2';
import { agingBucketFoldV2 } from '@/lib/settlement/bond-aging-ledger-v2';
import { runBatchClearingRollupV2 } from '@/lib/settlement/customs-clearing-v2';
import { evalDutyDrawbackV2 } from '@/lib/settlement/duty-drawback-v2';
import { resetVaultStoreV2 } from '@/lib/store/mem-vault-v2';

describe('ledger-stress-matrix-v2', () => {
  const anchorMs = Date.UTC(2026, 11, 4, 6, 0, 0);
  const periodKey = currentUtcPeriodKeyV2(anchorMs);

  it('runs cross-module scenarios across dockets, bays, FX, and tariffs', () => {
    const vault = resetVaultStoreV2();
    const dockets = vault.listDockets();
    const bays = vault.listBays();

    const snapAging = agingBucketFoldV2({
      dockets,
      docketIssuedEpochMap: {
        DCK_MUM_01: anchorMs - 12 * 86_400_000,
        DCK_BLR_02: anchorMs - 35 * 86_400_000,
      },
      accountCcyMap: {
        DCK_MUM_01: 'USD',
        DCK_BLR_02: 'SGD',
      },
      bondNotes: [],
      asOfEpochMs: anchorMs,
      reportingCcy: 'USD',
    });
    expect(snapAging.openDocketCount).toBe(2);

    const recReport = runBatchReconcileV2({
      dockets,
      allNotes: [],
      periodKey,
      accountCcyMap: { DCK_MUM_01: 'USD', DCK_BLR_02: 'SGD' },
      reportingCcy: 'USD',
    });
    expect(recReport.totalDockets).toBe(2);

    const route = routeLegEvalV2(
      {
        requestId: 'STR-RT-1',
        originPort: 'INNSA',
        requiredThermalClass: 'DEEP_NEG20',
        units: 25,
        maxTransitHours: 10,
        targetCcy: 'EUR',
        prioritizeCost: false,
      },
      bays,
    );
    expect(route.feasible).toBe(true);

    const tariff = hsTariffFoldV2({
      docketId: 'DCK_MUM_01',
      hsCode: '3004.31',
      treatyCode: 'NONE',
      declaredValueMicros: 20_000_000,
      sourceCcy: 'USD',
      assessmentCcy: 'USD',
      freightMicros: 1_000_000,
      insuranceMicros: 250_000,
    });
    expect(tariff.totalTaxLiabilityMicros).toBeGreaterThan(0);

    const dem = calcDemurrageV1({
      docketId: 'DCK_BLR_02',
      portCode: 'INBLR',
      facilityCode: 'CHILLED_B',
      unitCount: 15,
      arrivalEpochMs: anchorMs - 8 * 86_400_000,
      clearanceEpochMs: anchorMs,
      thermalBreachCount: 1,
      targetCcy: 'USD',
    });
    expect(dem.totalTargetMicros).toBeGreaterThan(0);

    const clr = runBatchClearingRollupV2({
      dockets,
      accountCcyMap: { DCK_MUM_01: 'USD', DCK_BLR_02: 'SGD' },
      bondNotes: [],
      paymentLegsByDocket: {},
      reportingCcy: 'USD',
    });
    expect(clr.docketCount).toBe(2);

    const exp = runPortfolioExposureRollupV2({
      dockets,
      docketCcyMap: { DCK_MUM_01: 'USD', DCK_BLR_02: 'SGD' },
      instruments: [],
      asOfEpochMs: anchorMs,
      reportingCcy: 'USD',
    });
    expect(exp.importerCount).toBe(2);

    const comp = buildComplianceReportV2({
      dockets,
      bays,
      excursions: [],
      nowEpochMs: anchorMs,
    });
    expect(comp.importers.length).toBe(2);

    const qDirs = evaluateQuarantineDirectivesV2({
      bays,
      excursions: [],
      lotsByBay: {},
    });
    expect(qDirs.length).toBe(bays.length);

    const diff = diffManifestRevisionsV2({
      previous: {
        revisionId: 'R0',
        docketId: 'DCK_MUM_01',
        versionNum: 1,
        submittedEpochMs: anchorMs - 3600_000,
        lines: [],
      },
      next: {
        revisionId: 'R1',
        docketId: 'DCK_MUM_01',
        versionNum: 2,
        submittedEpochMs: anchorMs,
        lines: [],
      },
      targetCcy: 'USD',
    });
    expect(diff.amendmentFeeTargetMicros).toBe(0);

    const dbk = evalDutyDrawbackV2({
      req: {
        claimId: 'STR-DBK-1',
        docketId: 'DCK_MUM_01',
        lotRefId: 'LOT_BIO_771',
        claimedUnits: 10,
        reason: 'SHORT_LANDED_CARGO',
        docketCcy: 'USD',
        payoutCcy: 'USD',
        importEpochMs: anchorMs - 5 * 86_400_000,
        claimEpochMs: anchorMs,
        priorClaimedUnits: 0,
        destructionCertVerified: false,
      },
      docket: vault.getDocket('DCK_MUM_01')!,
      lot: vault.getLot('LOT_BIO_771')!,
    });
    expect(dbk.status).toBe('ELIGIBLE');

    const xfer = evalBayTransferV2({
      req: {
        transferId: 'STR-XFER-1',
        docketId: 'DCK_MUM_01',
        fromBayId: 'BAY_FRZ_01',
        toBayId: 'BAY_FRZ_02',
        lotRefId: 'LOT_BIO_771',
        moveUnits: 5,
        periodKey,
      },
      docket: vault.getDocket('DCK_MUM_01')!,
      fromBay: vault.getBay('BAY_FRZ_01')!,
      toBay: vault.getBay('BAY_FRZ_02')!,
      lot: vault.getLot('LOT_BIO_771')!,
      nowEpochMs: anchorMs,
    });
    expect(xfer.ok).toBe(true);
  });
});