import { convMidMicrosV1 } from '@/lib/fx/tariff-fx-v1';
import type { CcyIsoCode, FxQuoteEntry } from '@/types/bond-ledger-v2';

export type TradeTreatyCode = 'NONE' | 'ASEAN_FTA' | 'EU_GSP' | 'CEPA_IN_SG';

export interface HsTariffEntryV2 {
  hsCode: string;
  chapterTag: string;
  baseDutyBps: number;
  antiDumpingBps: number;
  exciseBps: number;
  vatBps: number;
  treatyDiscountsBps: Partial<Record<TradeTreatyCode, number>>;
}

export interface TariffAssessmentInputV2 {
  docketId: string;
  hsCode: string;
  treatyCode: TradeTreatyCode;
  declaredValueMicros: number;
  sourceCcy: CcyIsoCode;
  assessmentCcy: CcyIsoCode;
  freightMicros: number;
  insuranceMicros: number;
  quotes?: FxQuoteEntry[];
}

export interface TariffAssessmentOutputV2 {
  docketId: string;
  hsCode: string;
  treatyCode: TradeTreatyCode;
  assessmentCcy: CcyIsoCode;
  cifValueMicros: number;
  effectiveDutyBps: number;
  basicDutyMicros: number;
  antiDumpingMicros: number;
  exciseMicros: number;
  vatMicros: number;
  totalTaxLiabilityMicros: number;
}

const HS_TARIFF_TABLE_V2: Record<string, HsTariffEntryV2> = {
  '3002.41': {
    hsCode: '3002.41',
    chapterTag: 'HUMAN_VACCINES',
    baseDutyBps: 1000,
    antiDumpingBps: 0,
    exciseBps: 0,
    vatBps: 500,
    treatyDiscountsBps: {
      ASEAN_FTA: 500,
      CEPA_IN_SG: 800,
      EU_GSP: 400,
    },
  },
  '3004.31': {
    hsCode: '3004.31',
    chapterTag: 'INSULIN_DOSAGE',
    baseDutyBps: 1200,
    antiDumpingBps: 150,
    exciseBps: 200,
    vatBps: 500,
    treatyDiscountsBps: {
      ASEAN_FTA: 400,
      CEPA_IN_SG: 600,
    },
  },
  '0304.81': {
    hsCode: '0304.81',
    chapterTag: 'FROZEN_SALMON_FILLETS',
    baseDutyBps: 1800,
    antiDumpingBps: 300,
    exciseBps: 0,
    vatBps: 1200,
    treatyDiscountsBps: {
      EU_GSP: 500,
      ASEAN_FTA: 300,
    },
  },
  '2936.27': {
    hsCode: '2936.27',
    chapterTag: 'VITAMIN_C_BULK',
    baseDutyBps: 1500,
    antiDumpingBps: 450,
    exciseBps: 300,
    vatBps: 1800,
    treatyDiscountsBps: {
      CEPA_IN_SG: 500,
    },
  },
};

export function lookupHsTariffV2(hsCode: string): HsTariffEntryV2 {
  return (
    HS_TARIFF_TABLE_V2[hsCode] ?? {
      hsCode,
      chapterTag: 'GENERIC_COLDCHAIN',
      baseDutyBps: 1500,
      antiDumpingBps: 0,
      exciseBps: 0,
      vatBps: 1200,
      treatyDiscountsBps: {},
    }
  );
}

export function hsTariffFoldV2(input: TariffAssessmentInputV2): TariffAssessmentOutputV2 {
  const entry = lookupHsTariffV2(input.hsCode);
  const rawCifSource = Math.max(0, input.declaredValueMicros) + Math.max(0, input.freightMicros) + Math.max(0, input.insuranceMicros);
  const cifValueMicros = convMidMicrosV1(
    rawCifSource,
    input.sourceCcy,
    input.assessmentCcy,
    input.quotes,
  );

  const discountBps = entry.treatyDiscountsBps[input.treatyCode] ?? 0;
  const effectiveDutyBps = Math.max(0, entry.baseDutyBps - discountBps);

  const cifBig = BigInt(cifValueMicros);
  const basicDutyMicros = Number((cifBig * BigInt(effectiveDutyBps)) / 10_000n);
  const antiDumpingMicros = Number((cifBig * BigInt(entry.antiDumpingBps)) / 10_000n);

  const exciseBaseBig = cifBig + BigInt(basicDutyMicros) + BigInt(antiDumpingMicros);
  const exciseMicros = Number((exciseBaseBig * BigInt(entry.exciseBps)) / 10_000n);

  const vatBaseBig = exciseBaseBig + BigInt(exciseMicros);
  const vatMicros = Number((vatBaseBig * BigInt(entry.vatBps)) / 10_000n);

  const totalTaxLiabilityMicros =
    basicDutyMicros + antiDumpingMicros + exciseMicros + vatMicros;

  return {
    docketId: input.docketId,
    hsCode: entry.hsCode,
    treatyCode: input.treatyCode,
    assessmentCcy: input.assessmentCcy,
    cifValueMicros,
    effectiveDutyBps,
    basicDutyMicros,
    antiDumpingMicros,
    exciseMicros,
    vatMicros,
    totalTaxLiabilityMicros,
  };
}