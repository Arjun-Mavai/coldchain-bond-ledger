import { convMidMicrosV1 } from '@/lib/fx/tariff-fx-v1';
import { rollupBondNotesV2 } from '@/lib/reconcile/v2/bond-reconcile-v2';
import type { DocketHeaderState } from '@/types/bond-core';
import type { CcyIsoCode, CustomsBondNote, FxQuoteEntry } from '@/types/bond-ledger-v2';

export interface AgingBucketsMicros {
  d0To15: number;
  d16To30: number;
  d31To60: number;
  d61Plus: number;
  totalOpenMicros: number;
}

export interface DocketAgingEntryV2 {
  docketId: string;
  accountCcy: CcyIsoCode;
  ageDays: number;
  openBalanceAccountMicros: number;
  openBalanceReportingMicros: number;
  bucketKey: 'd0To15' | 'd16To30' | 'd31To60' | 'd61Plus';
}

export interface BondAgingReportV2 {
  asOfEpochMs: number;
  reportingCcy: CcyIsoCode;
  openDocketCount: number;
  buckets: AgingBucketsMicros;
  byCurrency: Partial<Record<CcyIsoCode, AgingBucketsMicros>>;
  entries: DocketAgingEntryV2[];
}

function emptyBuckets(): AgingBucketsMicros {
  return {
    d0To15: 0,
    d16To30: 0,
    d31To60: 0,
    d61Plus: 0,
    totalOpenMicros: 0,
  };
}

function classifyAgeBucket(ageDays: number): 'd0To15' | 'd16To30' | 'd31To60' | 'd61Plus' {
  if (ageDays <= 15) return 'd0To15';
  if (ageDays <= 30) return 'd16To30';
  if (ageDays <= 60) return 'd31To60';
  return 'd61Plus';
}

export function agingBucketFoldV2(params: {
  dockets: DocketHeaderState[];
  docketIssuedEpochMap: Record<string, number>;
  accountCcyMap: Record<string, CcyIsoCode>;
  bondNotes: CustomsBondNote[];
  asOfEpochMs: number;
  reportingCcy?: CcyIsoCode;
  quotes?: FxQuoteEntry[];
}): BondAgingReportV2 {
  const reportingCcy = params.reportingCcy ?? 'USD';
  const buckets = emptyBuckets();
  const byCurrency: Partial<Record<CcyIsoCode, AgingBucketsMicros>> = {};
  const entries: DocketAgingEntryV2[] = [];

  for (const docket of params.dockets) {
    if (docket.phaseState === 'SETTLED' || docket.phaseState === 'VOIDED') {
      continue;
    }

    const accountCcy = params.accountCcyMap[docket.docketId] ?? 'USD';
    const noteStats = rollupBondNotesV2(
      docket.docketId,
      params.bondNotes,
      accountCcy,
      params.quotes,
    );

    const grossMicros = docket.accumulatedDutyMicros + docket.accumulatedFeeMicros;
    const openBalanceAccountMicros = Math.max(0, grossMicros - noteStats.convertedTotalMicros);
    if (openBalanceAccountMicros <= 0) {
      continue;
    }

    const issuedMs = params.docketIssuedEpochMap[docket.docketId] ?? params.asOfEpochMs;
    const ageDays = Math.max(0, Math.floor((params.asOfEpochMs - issuedMs) / 86_400_000));
    const bucketKey = classifyAgeBucket(ageDays);

    const openBalanceReportingMicros = convMidMicrosV1(
      openBalanceAccountMicros,
      accountCcy,
      reportingCcy,
      params.quotes,
    );

    buckets[bucketKey] += openBalanceReportingMicros;
    buckets.totalOpenMicros += openBalanceReportingMicros;

    if (!byCurrency[accountCcy]) {
      byCurrency[accountCcy] = emptyBuckets();
    }
    byCurrency[accountCcy]![bucketKey] += openBalanceAccountMicros;
    byCurrency[accountCcy]!.totalOpenMicros += openBalanceAccountMicros;

    entries.push({
      docketId: docket.docketId,
      accountCcy,
      ageDays,
      openBalanceAccountMicros,
      openBalanceReportingMicros,
      bucketKey,
    });
  }

  return {
    asOfEpochMs: params.asOfEpochMs,
    reportingCcy,
    openDocketCount: entries.length,
    buckets,
    byCurrency,
    entries,
  };
}