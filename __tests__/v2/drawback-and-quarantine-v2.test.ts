import { describe, expect, it } from 'vitest';
import {
  applyQuarantineLockV2,
  evaluateQuarantineDirectivesV2,
  processQuarantineReleaseV2,
} from '@/lib/governance/bay-quarantine-v2';
import {
  evalDutyDrawbackV2,
  runBatchDrawbackV2,
} from '@/lib/settlement/duty-drawback-v2';
import { resetVaultStoreV2 } from '@/lib/store/mem-vault-v2';
import type { ThermalExcursionEvent } from '@/types/bond-ledger-v2';

describe('duty-drawback-v2 and bay-quarantine-v2', () => {
  const baseMs = Date.UTC(2026, 11, 3, 12, 0, 0);

  it('computes eligible and partial duty drawback claims with haircuts and FX', () => {
    const vault = resetVaultStoreV2();
    const docket = vault.getDocket('DCK_MUM_01')!;
    const lot = vault.getLot('LOT_BIO_771')!;

    const eligible = evalDutyDrawbackV2({
      req: {
        claimId: 'CLM-01',
        docketId: docket.docketId,
        lotRefId: lot.lotRefId,
        claimedUnits: 60,
        reason: 'RE_EXPORT_UNUSED',
        docketCcy: 'USD',
        payoutCcy: 'EUR',
        importEpochMs: baseMs - 20 * 86_400_000,
        claimEpochMs: baseMs,
        priorClaimedUnits: 0,
        destructionCertVerified: false,
        reExportManifestRef: 'REEXP-8891',
      },
      docket,
      lot,
    });

    expect(eligible.status).toBe('ELIGIBLE');
    expect(eligible.eligibleUnits).toBe(60);
    expect(eligible.netRefundDocketMicros).toBeGreaterThan(0);
    expect(eligible.netRefundPayoutMicros).toBeGreaterThan(0);

    const partial = evalDutyDrawbackV2({
      req: {
        claimId: 'CLM-02',
        docketId: docket.docketId,
        lotRefId: lot.lotRefId,
        claimedUnits: 100,
        reason: 'THERMAL_SPOILAGE_DESTROY',
        docketCcy: 'USD',
        payoutCcy: 'USD',
        importEpochMs: baseMs - 10 * 86_400_000,
        claimEpochMs: baseMs,
        priorClaimedUnits: 60,
        destructionCertVerified: true,
      },
      docket,
      lot,
    });

    expect(partial.status).toBe('PARTIAL_ELIGIBLE');
    expect(partial.eligibleUnits).toBe(60);

    const batch = runBatchDrawbackV2({
      requests: [
        {
          claimId: 'CLM-03',
          docketId: docket.docketId,
          lotRefId: lot.lotRefId,
          claimedUnits: 10,
          reason: 'THERMAL_SPOILAGE_DESTROY',
          docketCcy: 'USD',
          payoutCcy: 'USD',
          importEpochMs: baseMs - 5 * 86_400_000,
          claimEpochMs: baseMs,
          priorClaimedUnits: 0,
          destructionCertVerified: false,
        },
      ],
      docketsById: { [docket.docketId]: docket },
      lotsById: { [lot.lotRefId]: lot },
      reportingCcy: 'USD',
    });

    expect(batch.rejectedCount).toBe(1);
    expect(batch.results[0].rejectionCode).toBe('MISSING_DESTRUCTION_CERT');
  });

  it('quarantines breached bays, flags adjacent bays, and validates supervisor release', () => {
    const vault = resetVaultStoreV2();
    const bays = vault.listBays();
    const lot = vault.getLot('LOT_BIO_771')!;
    const excursions: ThermalExcursionEvent[] = [
      {
        eventId: 'EXC-Q1',
        bayId: 'BAY_FRZ_01',
        lotRefId: lot.lotRefId,
        peakTempTenths: -70,
        durationMinutes: 40,
        severityLevel: 'CRITICAL',
        detectedEpochMs: baseMs - 600_000,
      },
    ];

    const directives = evaluateQuarantineDirectivesV2({
      bays,
      excursions,
      lotsByBay: { BAY_FRZ_01: [lot] },
      adjacencyMap: { BAY_FRZ_01: ['BAY_FRZ_02'] },
    });

    const d1 = directives.find((d) => d.bayId === 'BAY_FRZ_01')!;
    const d2 = directives.find((d) => d.bayId === 'BAY_FRZ_02')!;
    expect(d1.action).toBe('HOLD_BAY');
    expect(d2.action).toBe('ADJACENT_MONITOR');

    const lockedBay = applyQuarantineLockV2(vault.getBay('BAY_FRZ_01')!, d1);
    expect(lockedBay.lockedForAudit).toBe(true);

    const badRelease = processQuarantineReleaseV2(lockedBay, {
      bayId: lockedBay.bayId,
      supervisorId: 'SUP_01',
      qaSignoffToken: 'BAD_TOKEN',
      calibrationVerified: true,
      cleanRoomSwabPassed: true,
      releaseEpochMs: baseMs,
    });
    expect(badRelease.released).toBe(false);
    expect(badRelease.errorCode).toBe('INVALID_QA_TOKEN');

    const goodRelease = processQuarantineReleaseV2(lockedBay, {
      bayId: lockedBay.bayId,
      supervisorId: 'SUP_01',
      qaSignoffToken: 'QA-9941',
      calibrationVerified: true,
      cleanRoomSwabPassed: true,
      releaseEpochMs: baseMs,
    });
    expect(goodRelease.released).toBe(true);
    expect(goodRelease.nextBay.lockedForAudit).toBe(false);
  });
});