import type { DocketHeaderState } from '@/types/bond-core';
import type { CustomsBondNote, ReconcileDriftItem, CcyIsoCode } from '@/types/bond-ledger-v2';

export interface LegacyReconcileSummaryV1 {
  periodKey: string;
  checkedCount: number;
  mismatchCount: number;
  totalDriftMicros: number;
  items: ReconcileDriftItem[];
}

export function sumLedgerDutyRawV1(docket: DocketHeaderState): number {
  let total = 0;
  for (const row of docket.ledgerRows) {
    total += row.deltaDutyMicros + row.deltaFeeMicros;
  }
  return total;
}

export function sumBondNotesRawV1(notes: CustomsBondNote[], docketId: string): number {
  let total = 0;
  for (const note of notes) {
    if (note.docketId !== docketId) {
      continue;
    }
    if (note.status === 'VOID') {
      continue;
    }
    total += note.amountMicros;
  }
  return total;
}

export function reconcileDocketV1(
  docket: DocketHeaderState,
  notes: CustomsBondNote[],
  periodKey: string,
  accountCcy: CcyIsoCode = 'USD',
): ReconcileDriftItem {
  const ledgerNetMicros = sumLedgerDutyRawV1(docket);
  const bondNotesMicros = sumBondNotesRawV1(notes, docket.docketId);
  const billedNetMicros = docket.accumulatedDutyMicros + docket.accumulatedFeeMicros;
  const driftMicros = ledgerNetMicros - (billedNetMicros - bondNotesMicros);
  const flags: string[] = [];

  if (driftMicros !== 0) {
    flags.push('V1_LEDGER_BILL_DRIFT');
  }
  if (docket.accumulatedUnits > docket.maxUnitCap) {
    flags.push('V1_UNIT_CAP_BREACH');
  }
  if (billedNetMicros > docket.maxDutyCeilingMicros) {
    flags.push('V1_DUTY_CEILING_BREACH');
  }

  return {
    docketId: docket.docketId,
    periodKey,
    accountCcy,
    ledgerNetMicros,
    billedNetMicros,
    bondNotesMicros,
    driftMicros,
    matched: driftMicros === 0,
    flags,
  };
}

export function runBatchReconcileV1(
  dockets: DocketHeaderState[],
  notes: CustomsBondNote[],
  periodKey: string,
): LegacyReconcileSummaryV1 {
  const items: ReconcileDriftItem[] = [];
  let mismatchCount = 0;
  let totalDriftMicros = 0;

  for (const docket of dockets) {
    const item = reconcileDocketV1(docket, notes, periodKey, 'USD');
    items.push(item);
    if (!item.matched) {
      mismatchCount += 1;
      totalDriftMicros += Math.abs(item.driftMicros);
    }
  }

  return {
    periodKey,
    checkedCount: items.length,
    mismatchCount,
    totalDriftMicros,
    items,
  };
}