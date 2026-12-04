import { convMidMicrosV1 } from '@/lib/fx/tariff-fx-v1';
import type { DocketHeaderState } from '@/types/bond-core';
import type {
  CcyIsoCode,
  CustomsBondNote,
  FxQuoteEntry,
  VaultJournalLine,
} from '@/types/bond-ledger-v2';

export interface AuditChainEntryV2 {
  seq: number;
  kind: VaultJournalLine['kind'];
  refId: string;
  docketId: string;
  tsEpochMs: number;
  prevDigestHex: string;
  entryDigestHex: string;
  amountReportingMicros: number;
}

export interface AuditChainReportV2 {
  docketId: string;
  reportingCcy: CcyIsoCode;
  entryCount: number;
  chainValid: boolean;
  brokenAtSeq: number | null;
  totalJournalAmountReportingMicros: number;
  entries: AuditChainEntryV2[];
}

export interface PeriodCloseChecklistV2 {
  periodKey: string;
  reportingCcy: CcyIsoCode;
  totalDockets: number;
  settledOrClearedCount: number;
  openBlockedCount: number;
  unresolvedNotesCount: number;
  readyToClose: boolean;
  blockers: string[];
}

export function computeFnv1aDigestV2(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const unsigned = hash >>> 0;
  return unsigned.toString(16).padStart(8, '0');
}

export function extractJournalMicrosV2(
  line: VaultJournalLine,
  targetCcy: CcyIsoCode,
  quotes?: FxQuoteEntry[],
): number {
  try {
    const parsed = JSON.parse(line.payloadJson) as Record<string, unknown>;
    const duty = typeof parsed.accumulatedDutyMicros === 'number' ? parsed.accumulatedDutyMicros : 0;
    const fee = typeof parsed.accumulatedFeeMicros === 'number' ? parsed.accumulatedFeeMicros : 0;
    const amt = typeof parsed.amountMicros === 'number' ? parsed.amountMicros : 0;
    const raw = duty + fee + amt;
    if (raw <= 0) {
      return 0;
    }
    const ccy =
      typeof parsed.ccy === 'string' && ['USD', 'EUR', 'INR', 'JPY', 'SGD'].includes(parsed.ccy)
        ? (parsed.ccy as CcyIsoCode)
        : targetCcy;
    return convMidMicrosV1(raw, ccy, targetCcy, quotes);
  } catch {
    return 0;
  }
}

export function buildAuditChainReportV2(params: {
  docketId: string;
  journal: VaultJournalLine[];
  reportingCcy?: CcyIsoCode;
  quotes?: FxQuoteEntry[];
}): AuditChainReportV2 {
  const reportingCcy = params.reportingCcy ?? 'USD';
  const filtered = params.journal
    .filter((j) => j.docketId === params.docketId)
    .sort((a, b) => a.seq - b.seq);

  let prevDigest = '00000000';
  let chainValid = true;
  let brokenAtSeq: number | null = null;
  let totalJournalAmountReportingMicros = 0;
  const entries: AuditChainEntryV2[] = [];

  for (let idx = 0; idx < filtered.length; idx += 1) {
    const line = filtered[idx];
    if (idx > 0 && line.seq <= filtered[idx - 1].seq) {
      chainValid = false;
      if (brokenAtSeq === null) {
        brokenAtSeq = line.seq;
      }
    }
    const canonical = `${line.seq}|${line.kind}|${line.refId}|${line.docketId}|${line.tsEpochMs}|${line.payloadJson}|${prevDigest}`;
    const entryDigestHex = computeFnv1aDigestV2(canonical);
    const amountReportingMicros = extractJournalMicrosV2(line, reportingCcy, params.quotes);
    totalJournalAmountReportingMicros += amountReportingMicros;

    entries.push({
      seq: line.seq,
      kind: line.kind,
      refId: line.refId,
      docketId: line.docketId,
      tsEpochMs: line.tsEpochMs,
      prevDigestHex: prevDigest,
      entryDigestHex,
      amountReportingMicros,
    });
    prevDigest = entryDigestHex;
  }

  return {
    docketId: params.docketId,
    reportingCcy,
    entryCount: entries.length,
    chainValid,
    brokenAtSeq,
    totalJournalAmountReportingMicros,
    entries,
  };
}

export function evaluatePeriodCloseV2(params: {
  periodKey: string;
  dockets: DocketHeaderState[];
  bondNotes: CustomsBondNote[];
  reportingCcy?: CcyIsoCode;
}): PeriodCloseChecklistV2 {
  const reportingCcy = params.reportingCcy ?? 'USD';
  let settledOrClearedCount = 0;
  let openBlockedCount = 0;
  const blockers: string[] = [];

  for (const d of params.dockets) {
    if (d.phaseState === 'SETTLED' || d.phaseState === 'CLEARED' || d.phaseState === 'VOIDED') {
      settledOrClearedCount += 1;
    } else {
      openBlockedCount += 1;
      blockers.push(`OPEN_DOCKET:${d.docketId}:${d.phaseState}`);
    }
  }

  const unresolvedNotes = params.bondNotes.filter(
    (n) => n.status === 'DRAFT' || (n.status === 'ISSUED' && !n.supersededByNoteId),
  );
  for (const n of unresolvedNotes) {
    blockers.push(`UNAPPLIED_NOTE:${n.noteId}:${n.status}`);
  }

  return {
    periodKey: params.periodKey,
    reportingCcy,
    totalDockets: params.dockets.length,
    settledOrClearedCount,
    openBlockedCount,
    unresolvedNotesCount: unresolvedNotes.length,
    readyToClose: blockers.length === 0,
    blockers,
  };
}