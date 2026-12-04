import { convMidMicrosV1, ccyMinorUnitV1 } from '@/lib/fx/tariff-fx-v1';
import type { DocketHeaderState } from '@/types/bond-core';
import type {
  CcyIsoCode,
  CustomsBondNote,
  FxQuoteEntry,
  ReconcileDriftItem,
} from '@/types/bond-ledger-v2';

export interface ActiveBondNoteStatsV2 {
  docketId: string;
  targetCcy: CcyIsoCode;
  activeCount: number;
  supersededCount: number;
  draftCount: number;
  convertedTotalMicros: number;
  conversionsPerformed: number;
  byCurrency: Record<CcyIsoCode, number>;
}

export interface BatchReconcileReportV2 {
  periodKey: string;
  reportingCcy: CcyIsoCode;
  totalDockets: number;
  matchedCount: number;
  mismatchedCount: number;
  totalAbsDriftReportingMicros: number;
  items: ReconcileDriftItem[];
}

export function isLiveBondNoteV2(note: CustomsBondNote, allNotes: CustomsBondNote[]): boolean {
  if (note.status === 'DRAFT' || note.status === 'VOID') {
    return false;
  }
  if (note.supersededByNoteId) {
    return false;
  }
  const replacedByActiveNote = allNotes.some(
    (other) =>
      other.noteId !== note.noteId &&
      other.status !== 'DRAFT' &&
      other.status !== 'VOID' &&
      !other.supersededByNoteId &&
      other.supersededByNoteId === note.noteId,
  );
  return !replacedByActiveNote;
}

export function rollupBondNotesV2(
  docketId: string,
  allNotes: CustomsBondNote[],
  targetCcy: CcyIsoCode,
  quotes?: FxQuoteEntry[],
): ActiveBondNoteStatsV2 {
  const byCurrency: Record<CcyIsoCode, number> = {
    USD: 0,
    EUR: 0,
    INR: 0,
    JPY: 0,
    SGD: 0,
  };

  let activeCount = 0;
  let supersededCount = 0;
  let draftCount = 0;
  let conversionsPerformed = 0;

  const docketNotes = allNotes.filter((n) => n.docketId === docketId);
  for (const note of docketNotes) {
    if (note.status === 'DRAFT') {
      draftCount += 1;
      continue;
    }
    if (note.status === 'VOID') {
      continue;
    }
    if (!isLiveBondNoteV2(note, docketNotes)) {
      supersededCount += 1;
      continue;
    }
    activeCount += 1;
    byCurrency[note.ccy] += note.amountMicros;
  }

  let convertedTotalMicros = 0;
  const ccys: CcyIsoCode[] = ['USD', 'EUR', 'INR', 'JPY', 'SGD'];
  for (const ccy of ccys) {
    const raw = byCurrency[ccy];
    if (raw === 0) {
      continue;
    }
    if (ccy === targetCcy) {
      convertedTotalMicros += raw;
    } else {
      convertedTotalMicros += convMidMicrosV1(raw, ccy, targetCcy, quotes);
      conversionsPerformed += 1;
    }
  }

  return {
    docketId,
    targetCcy,
    activeCount,
    supersededCount,
    draftCount,
    convertedTotalMicros,
    conversionsPerformed,
    byCurrency,
  };
}

export function reconcileDocketV2(params: {
  docket: DocketHeaderState;
  allNotes: CustomsBondNote[];
  periodKey: string;
  accountCcy: CcyIsoCode;
  quotes?: FxQuoteEntry[];
}): ReconcileDriftItem {
  const { docket, allNotes, periodKey, accountCcy, quotes } = params;
  const noteStats = rollupBondNotesV2(docket.docketId, allNotes, accountCcy, quotes);

  let ledgerNetMicros = 0;
  for (const row of docket.ledgerRows) {
    ledgerNetMicros += row.deltaDutyMicros + row.deltaFeeMicros;
  }

  const grossBilledMicros = docket.accumulatedDutyMicros + docket.accumulatedFeeMicros;
  const billedNetMicros = Math.max(0, grossBilledMicros - noteStats.convertedTotalMicros);
  const driftMicros = ledgerNetMicros - billedNetMicros;
  const tolerance =
    noteStats.conversionsPerformed > 0
      ? noteStats.conversionsPerformed * ccyMinorUnitV1(accountCcy)
      : 0;

  const matched = Math.abs(driftMicros) <= tolerance;
  const flags: string[] = [];

  if (!matched) {
    flags.push('RECON_V2_DRIFT_EXCEEDED');
  }
  if (noteStats.supersededCount > 0) {
    flags.push('SUPERSEDED_NOTES_PRESENT');
  }
  if (docket.accumulatedUnits > docket.maxUnitCap) {
    flags.push('UNIT_CAP_OVERFLOW');
  }
  if (grossBilledMicros > docket.maxDutyCeilingMicros) {
    flags.push('DUTY_CEILING_OVERFLOW');
  }

  return {
    docketId: docket.docketId,
    periodKey,
    accountCcy,
    ledgerNetMicros,
    billedNetMicros,
    bondNotesMicros: noteStats.convertedTotalMicros,
    driftMicros,
    matched,
    flags,
  };
}

export function runBatchReconcileV2(params: {
  dockets: DocketHeaderState[];
  allNotes: CustomsBondNote[];
  periodKey: string;
  accountCcyMap: Record<string, CcyIsoCode>;
  reportingCcy?: CcyIsoCode;
  quotes?: FxQuoteEntry[];
}): BatchReconcileReportV2 {
  const reportingCcy = params.reportingCcy ?? 'USD';
  const items: ReconcileDriftItem[] = [];
  let matchedCount = 0;
  let mismatchedCount = 0;
  let totalAbsDriftReportingMicros = 0;

  for (const docket of params.dockets) {
    const accountCcy = params.accountCcyMap[docket.docketId] ?? 'USD';
    const item = reconcileDocketV2({
      docket,
      allNotes: params.allNotes,
      periodKey: params.periodKey,
      accountCcy,
      quotes: params.quotes,
    });
    items.push(item);
    if (item.matched) {
      matchedCount += 1;
    } else {
      mismatchedCount += 1;
      totalAbsDriftReportingMicros += convMidMicrosV1(
        Math.abs(item.driftMicros),
        accountCcy,
        reportingCcy,
        params.quotes,
      );
    }
  }

  return {
    periodKey: params.periodKey,
    reportingCcy,
    totalDockets: items.length,
    matchedCount,
    mismatchedCount,
    totalAbsDriftReportingMicros,
    items,
  };
}