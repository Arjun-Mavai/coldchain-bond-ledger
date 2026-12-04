import { NextRequest, NextResponse } from 'next/server';
import { buildCustodySnapshotV2 } from '@/lib/governance/custody-audit-matrix';
import { currentUtcPeriodKeyV2 } from '@/lib/engine/v2/bay-rebalance-v2';
import { getVaultStoreV2 } from '@/lib/store/mem-vault-v2';
import type { CcyIsoCode } from '@/types/bond-ledger-v2';

const VALID_CCYS = new Set<CcyIsoCode>(['USD', 'EUR', 'INR', 'JPY', 'SGD']);

export async function GET(req: NextRequest): Promise<NextResponse> {
  const { searchParams } = new URL(req.url);
  const nowEpochMs = Date.now();
  const periodKey = searchParams.get('periodKey') ?? currentUtcPeriodKeyV2(nowEpochMs);
  const rawCcy = (searchParams.get('reportingCcy') ?? 'USD') as CcyIsoCode;
  const reportingCcy: CcyIsoCode = VALID_CCYS.has(rawCcy) ? rawCcy : 'USD';

  const vault = getVaultStoreV2();
  const snapshot = buildCustodySnapshotV2({
    dockets: vault.listDockets(),
    bays: vault.listBays(),
    bondNotes: vault.listBondNotes(),
    excursions: [],
    periodKey,
    reportingCcy,
    nowEpochMs,
  });

  return NextResponse.json(snapshot, { status: 200 });
}