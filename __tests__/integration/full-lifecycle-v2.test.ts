import { describe, expect, it } from 'vitest';
import { hsTariffFoldV2 } from '@/lib/customs/tariff-schedule-matrix-v2';
import { routeLegEvalV2 } from '@/lib/routing/coldchain-route-planner-v2';
import { agingBucketFoldV2 } from '@/lib/settlement/bond-aging-ledger-v2';
import { resetVaultStoreV2 } from '@/lib/store/mem-vault-v2';
import type { CustomsBondNote } from '@/types/bond-ledger-v2';

describe('full-lifecycle-v2 integration', () => {
  it('plans optimal cold-chain route and assigns healthy bay', () => {
    const vault = resetVaultStoreV2();
    const res = routeLegEvalV2(
      {
        requestId: 'REQ-RT-1',
        originPort: 'INNSA',
        requiredThermalClass: 'DEEP_NEG20',
        units: 50,
        maxTransitHours: 12,
        targetCcy: 'USD',
        prioritizeCost: true,
      },
      vault.listBays(),
    );

    expect(res.feasible).toBe(true);
    expect(res.recommended?.laneId).toBe('LN_INNSA_FRZA_EXP');
    expect(res.recommended?.assignedBayId).toBe('BAY_FRZ_01');
    expect(res.recommended?.totalCostTargetMicros).toBeGreaterThan(0);
  });

  it('computes compounded HS tariff duties with treaty discount', () => {
    const res = hsTariffFoldV2({
      docketId: 'DCK_MUM_01',
      hsCode: '3002.41',
      treatyCode: 'CEPA_IN_SG',
      declaredValueMicros: 50_000_000,
      sourceCcy: 'USD',
      assessmentCcy: 'USD',
      freightMicros: 2_000_000,
      insuranceMicros: 500_000,
    });

    expect(res.cifValueMicros).toBe(52_500_000);
    expect(res.effectiveDutyBps).toBe(200);
    expect(res.basicDutyMicros).toBe(1_050_000);
    expect(res.vatMicros).toBeGreaterThan(0);
    expect(res.totalTaxLiabilityMicros).toBe(res.basicDutyMicros + res.vatMicros);
  });

  it('ages multi-currency open dockets into buckets excluding settled dockets', () => {
    const vault = resetVaultStoreV2();
    const dockets = vault.listDockets();
    const asOf = Date.UTC(2026, 11, 3, 0, 0, 0);
    const notes: CustomsBondNote[] = [
      {
        noteId: 'BN-AGE-1',
        docketId: 'DCK_MUM_01',
        ccy: 'EUR',
        amountMicros: 2_000_000,
        reasonTag: 'DUTY_REBATE',
        status: 'APPLIED',
        issuedEpochMs: asOf - 5 * 86_400_000,
      },
    ];

    const report = agingBucketFoldV2({
      dockets,
      docketIssuedEpochMap: {
        DCK_MUM_01: asOf - 10 * 86_400_000,
        DCK_BLR_02: asOf - 40 * 86_400_000,
      },
      accountCcyMap: {
        DCK_MUM_01: 'USD',
        DCK_BLR_02: 'EUR',
      },
      bondNotes: notes,
      asOfEpochMs: asOf,
      reportingCcy: 'USD',
    });

    expect(report.openDocketCount).toBe(2);
    expect(report.buckets.d0To15).toBeGreaterThan(0);
    expect(report.buckets.d31To60).toBeGreaterThan(0);
    expect(report.byCurrency.USD?.totalOpenMicros).toBeGreaterThan(0);
    expect(report.byCurrency.EUR?.totalOpenMicros).toBeGreaterThan(0);
  });
});