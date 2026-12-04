import { convMidMicrosV1, convWithSpreadV1 } from '@/lib/fx/tariff-fx-v1';
import { rollupBondNotesV2 } from '@/lib/reconcile/v2/bond-reconcile-v2';
import type { DocketHeaderState } from '@/types/bond-core';
import type { CcyIsoCode, CustomsBondNote, FxQuoteEntry } from '@/types/bond-ledger-v2';

export interface SettlementPaymentLeg {
  legId: string;
  ccy: CcyIsoCode;
  amountMicros: number;
  spreadBps: number;
  paidEpochMs: number;
}

export interface ClearingWaterfallResultV2 {
  docketId: string;
  accountCcy: CcyIsoCode;
  grossDutyMicros: number;
  grossFeeMicros: number;
  bondNoteCreditMicros: number;
  netPayableMicros: number;
  totalPaidMidMicros: number;
  totalPaidCustomerMicros: number;
  fxMarginMicros: number;
  appliedToFeeMicros: number;
  appliedToDutyMicros: number;
  remainingBalanceMicros: number;
  overpaymentMicros: number;
  status: 'UNPAID' | 'PARTIAL' | 'CLEARED' | 'OVERPAID';
}

export interface BatchClearingRollupV2 {
  reportingCcy: CcyIsoCode;
  docketCount: number;
  clearedCount: number;
  partialCount: number;
  unpaidCount: number;
  overpaidCount: number;
  totalRemainingReportingMicros: number;
  totalFxMarginReportingMicros: number;
  results: ClearingWaterfallResultV2[];
}

export function runClearingWaterfallV2(params: {
  docket: DocketHeaderState;
  accountCcy: CcyIsoCode;
  bondNotes: CustomsBondNote[];
  paymentLegs: SettlementPaymentLeg[];
  quotes?: FxQuoteEntry[];
}): ClearingWaterfallResultV2 {
  const { docket, accountCcy, bondNotes, paymentLegs, quotes } = params;
  const noteStats = rollupBondNotesV2(docket.docketId, bondNotes, accountCcy, quotes);
  const grossDutyMicros = docket.accumulatedDutyMicros;
  const grossFeeMicros = docket.accumulatedFeeMicros;
  const grossTotal = grossDutyMicros + grossFeeMicros;
  const bondNoteCreditMicros = Math.min(grossTotal, noteStats.convertedTotalMicros);
  const netPayableMicros = Math.max(0, grossTotal - bondNoteCreditMicros);

  let totalPaidMidMicros = 0;
  let totalPaidCustomerMicros = 0;

  for (const leg of paymentLegs) {
    if (leg.amountMicros <= 0) {
      continue;
    }
    const midVal = convMidMicrosV1(leg.amountMicros, leg.ccy, accountCcy, quotes);
    const custVal = convWithSpreadV1(leg.amountMicros, leg.ccy, accountCcy, leg.spreadBps, quotes);
    totalPaidMidMicros += midVal;
    totalPaidCustomerMicros += custVal;
  }

  const fxMarginMicros = totalPaidCustomerMicros - totalPaidMidMicros;
  const feeAfterCredit = Math.max(0, grossFeeMicros - bondNoteCreditMicros);
  const leftoverCreditForDuty = Math.max(0, bondNoteCreditMicros - grossFeeMicros);
  const dutyAfterCredit = Math.max(0, grossDutyMicros - leftoverCreditForDuty);

  const appliedToFeeMicros = Math.min(feeAfterCredit, totalPaidMidMicros);
  const remainingPaymentAfterFee = Math.max(0, totalPaidMidMicros - appliedToFeeMicros);
  const appliedToDutyMicros = Math.min(dutyAfterCredit, remainingPaymentAfterFee);

  const remainingBalanceMicros = Math.max(0, netPayableMicros - totalPaidMidMicros);
  const overpaymentMicros = Math.max(0, totalPaidMidMicros - netPayableMicros);

  let status: ClearingWaterfallResultV2['status'] = 'UNPAID';
  if (netPayableMicros === 0 && overpaymentMicros === 0) {
    status = 'CLEARED';
  } else if (overpaymentMicros > 0) {
    status = 'OVERPAID';
  } else if (remainingBalanceMicros === 0) {
    status = 'CLEARED';
  } else if (totalPaidMidMicros > 0) {
    status = 'PARTIAL';
  }

  return {
    docketId: docket.docketId,
    accountCcy,
    grossDutyMicros,
    grossFeeMicros,
    bondNoteCreditMicros,
    netPayableMicros,
    totalPaidMidMicros,
    totalPaidCustomerMicros,
    fxMarginMicros,
    appliedToFeeMicros,
    appliedToDutyMicros,
    remainingBalanceMicros,
    overpaymentMicros,
    status,
  };
}

export function runBatchClearingRollupV2(params: {
  dockets: DocketHeaderState[];
  accountCcyMap: Record<string, CcyIsoCode>;
  bondNotes: CustomsBondNote[];
  paymentLegsByDocket: Record<string, SettlementPaymentLeg[]>;
  reportingCcy?: CcyIsoCode;
  quotes?: FxQuoteEntry[];
}): BatchClearingRollupV2 {
  const reportingCcy = params.reportingCcy ?? 'USD';
  const results: ClearingWaterfallResultV2[] = [];
  let clearedCount = 0;
  let partialCount = 0;
  let unpaidCount = 0;
  let overpaidCount = 0;
  let totalRemainingReportingMicros = 0;
  let totalFxMarginReportingMicros = 0;

  for (const docket of params.dockets) {
    const accountCcy = params.accountCcyMap[docket.docketId] ?? 'USD';
    const legs = params.paymentLegsByDocket[docket.docketId] ?? [];
    const res = runClearingWaterfallV2({
      docket,
      accountCcy,
      bondNotes: params.bondNotes,
      paymentLegs: legs,
      quotes: params.quotes,
    });
    results.push(res);

    if (res.status === 'CLEARED') clearedCount += 1;
    else if (res.status === 'PARTIAL') partialCount += 1;
    else if (res.status === 'OVERPAID') overpaidCount += 1;
    else unpaidCount += 1;

    totalRemainingReportingMicros += convMidMicrosV1(
      res.remainingBalanceMicros,
      accountCcy,
      reportingCcy,
      params.quotes,
    );
    totalFxMarginReportingMicros += convMidMicrosV1(
      res.fxMarginMicros,
      accountCcy,
      reportingCcy,
      params.quotes,
    );
  }

  return {
    reportingCcy,
    docketCount: results.length,
    clearedCount,
    partialCount,
    unpaidCount,
    overpaidCount,
    totalRemainingReportingMicros,
    totalFxMarginReportingMicros,
    results,
  };
}