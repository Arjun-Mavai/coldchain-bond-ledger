import { describe, expect, it } from 'vitest';
import { convMidMicrosV1 } from '@/lib/fx/tariff-fx-v1';
import {
  reconcileDocketV2,
  rollupBondNotesV2,
  runBatchReconcileV2,
} from '@/lib/reconcile/v2/bond-reconcile-v2';
import type { DocketHeaderState } from '@/types/bond-core';
import type { CustomsBondNote } from '@/types/bond-ledger-v2';

function makeDocket(overrides?: Partial<DocketHeaderState>): DocketHeaderState {
  return {
    docketId: 'DCK_REC_01',
    importerRef: 'IMP_GLOBAL',
    originPortCode: 'INNSA',
    destFacilityCode: 'FRZ_A',
    phaseState: 'OPEN',
    modeTag: 'EXACT_BOND',
    maxDutyCeilingMicros: 100_000_000,
    maxUnitCap: 500,
    accumulatedUnits: 50,
    accumulatedDutyMicros: 10_000_000,
    accumulatedFeeMicros: 5_000_000,
    allocations: [],
    ledgerRows: [
      {
        entrySeqId: 'SEQ-1',
        docketId: 'DCK_REC_01',
        facilityCode: 'FRZ_A',
        deltaUnits: 50,
        deltaDutyMicros: 10_000_000,
        deltaFeeMicros: 5_000_000,
        tagToken: 'ALLOC:SKU1',
        tsEpochMs: 1_764_547_200_000,
      },
    ],
    ...overrides,
  };
}

describe('bond-reconcile-v2', () => {
  it('excludes draft and superseded notes while converting foreign currencies', () => {
   const notes: CustomsBondNote[] = [
      {
        noteId: 'N-1',
        docketId: 'DCK_REC_01',
        ccy: 'USD',
        amountMicros: 1_000_000,
        reasonTag: 'DUTY_REBATE',
        status: 'DRAFT',
        issuedEpochMs: 1_764_547_200_000,
      },
      {
        noteId: 'N-2',
        docketId: 'DCK_REC_01',
        ccy: 'EUR',
        amountMicros: 2_000_000,
        reasonTag: 'TARIFF_CORRECTION',
        supersededByNoteId: 'N-3',
        status: 'ISSUED',
        issuedEpochMs: 1_764_547_200_000,
      },
      {
        noteId: 'N-3',
        docketId: 'DCK_REC_01',
        ccy: 'EUR',
        amountMicros: 1_500_000,
        reasonTag: 'TARIFF_CORRECTION',
        status: 'ISSUED',
        issuedEpochMs: 1_764_547_300_000,
      },
    ];
    const stats = rollupBondNotesV2('DCK_REC_01', notes, 'USD');
    expect(stats.activeCount).toBe(1);
    expect(stats.draftCount).toBe(1);
    expect(stats.supersededCount).toBe(1);
    expect(stats.convertedTotalMicros).toBe(convMidMicrosV1(1_500_000, 'EUR', 'USD'));
  });

  it('reconciles a docket cleanly when ledger matches gross minus converted notes', () => {
    const eurNoteMicros = 1_000_000;
    const usdEquivalent = convMidMicrosV1(eurNoteMicros, 'EUR', 'USD');
    const docket = makeDocket({
      ledgerRows: [
        {
          entrySeqId: 'SEQ-NET',
          docketId: 'DCK_REC_01',
          facilityCode: 'FRZ_A',
          deltaUnits: 50,
          deltaDutyMicros: 15_000_000 - usdEquivalent,
          deltaFeeMicros: 0,
          tagToken: 'NET',
          tsEpochMs: 1_764_547_200_000,
        },
      ],
    });

    const notes: CustomsBondNote[] = [
      {
        noteId: 'N-EUR-1',
        docketId: 'DCK_REC_01',
        ccy: 'EUR',
        amountMicros: eurNoteMicros,
        reasonTag: 'THERMAL_CLAIM',
        status: 'APPLIED',
        issuedEpochMs: 1_764_547_200_000,
      },
    ];

    const res = reconcileDocketV2({
      docket,
      allNotes: notes,
      periodKey: '2026-12',
      accountCcy: 'USD',
    });
    expect(res.matched).toBe(true);
    expect(res.driftMicros).toBe(0);

    const batch = runBatchReconcileV2({
      dockets: [docket],
      allNotes: notes,
      periodKey: '2026-12',
      accountCcyMap: { DCK_REC_01: 'USD' },
      reportingCcy: 'USD',
    });
    expect(batch.matchedCount).toBe(1);
    expect(batch.mismatchedCount).toBe(0);
  });
});