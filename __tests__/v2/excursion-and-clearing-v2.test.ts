import { describe, expect, it } from 'vitest';
import { buildComplianceReportV2 } from '@/lib/governance/compliance-score-v2';
import { runBatchClearingRollupV2, runClearingWaterfallV2 } from '@/lib/settlement/customs-clearing-v2';
import { resetVaultStoreV2 } from '@/lib/store/mem-vault-v2';
import { analyzeTelemetryWindowV2 } from '@/lib/telemetry/excursion-chain-v2';
import type { CustomsBondNote } from '@/types/bond-ledger-v2';

describe('excursion-chain-v2 and customs-clearing-v2', () => {
  it('detects thermal excursions, sensor gaps, and quarantine triggers', () => {
    const vault = resetVaultStoreV2();
    const bay = vault.getBay('BAY_FRZ_01')!;
    const lot = vault.getLot('LOT_BIO_771')!;
    const t0 = 1_764_547_200_000;

    const report = analyzeTelemetryWindowV2({
      bay,
      lot,
      samples: [
        { sampleId: 'S1', bayId: bay.bayId, tempCelsiusTenths: -200, humidityPctTenths: 450, tsEpochMs: t0 },
        { sampleId: 'S2', bayId: bay.bayId, tempCelsiusTenths: -120, humidityPctTenths: 480, tsEpochMs: t0 + 10 * 60_000 },
        { sampleId: 'S3', bayId: bay.bayId, tempCelsiusTenths: -80, humidityPctTenths: 510, tsEpochMs: t0 + 30 * 60_000 },
        { sampleId: 'S4', bayId: bay.bayId, tempCelsiusTenths: -205, humidityPctTenths: 440, tsEpochMs: t0 + 80 * 60_000 },
      ],
      maxAllowedGapMinutes: 30,
    });

    expect(report.sampleCount).toBe(4);
    expect(report.excursions.length).toBeGreaterThanOrEqual(1);
    expect(report.quarantineRecommended).toBe(true);
    expect(report.sensorGapDetected).toBe(true);
    expect(report.maxGapMinutes).toBe(50);

    const comp = buildComplianceReportV2({
      dockets: vault.listDockets(),
      bays: vault.listBays(),
      excursions: report.excursions,
      nowEpochMs: t0 + 90 * 60_000,
    });
    expect(comp.importers.length).toBe(2);
  });

  it('allocates bond notes and multi-currency payments through clearing waterfall', () => {
    const vault = resetVaultStoreV2();
    const docket = vault.getDocket('DCK_MUM_01')!;
    const notes: CustomsBondNote[] = [
      {
        noteId: 'BN-1',
        docketId: docket.docketId,
        ccy: 'USD',
        amountMicros: 5_000_000,
        reasonTag: 'DUTY_REBATE',
        status: 'APPLIED',
        issuedEpochMs: 1_764_547_200_000,
      },
    ];

    const wf = runClearingWaterfallV2({
      docket,
      accountCcy: 'USD',
      bondNotes: notes,
      paymentLegs: [
        {
          legId: 'LEG-1',
          ccy: 'USD',
          amountMicros: 22_600_000,
          spreadBps: 50,
          paidEpochMs: 1_764_550_000_000,
        },
      ],
    });

    expect(wf.netPayableMicros).toBe(22_600_000);
    expect(wf.remainingBalanceMicros).toBe(0);
    expect(wf.status).toBe('CLEARED');

    const batch = runBatchClearingRollupV2({
      dockets: vault.listDockets(),
      accountCcyMap: { DCK_MUM_01: 'USD', DCK_BLR_02: 'USD' },
      bondNotes: notes,
      paymentLegsByDocket: {
        DCK_MUM_01: [
          {
            legId: 'LEG-1',
            ccy: 'USD',
            amountMicros: 22_600_000,
            spreadBps: 0,
            paidEpochMs: 1_764_550_000_000,
          },
        ],
      },
    });
    expect(batch.clearedCount).toBe(1);
    expect(batch.unpaidCount).toBe(1);
  });
});