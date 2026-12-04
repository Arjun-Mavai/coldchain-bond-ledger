import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { runBatchReconcileV2 } from '@/lib/reconcile/v2/bond-reconcile-v2';
import { getVaultStoreV2 } from '@/lib/store/mem-vault-v2';

const batchBodySchema = z.object({
  periodKey: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  reportingCcy: z.enum(['USD', 'EUR', 'INR', 'JPY', 'SGD']).optional(),
  accountCcyMap: z.record(z.string(), z.enum(['USD', 'EUR', 'INR', 'JPY', 'SGD'])).optional(),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: 'INVALID_JSON' }, { status: 400 });
  }

  const parsed = batchBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'INVALID_REQUEST', details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const vault = getVaultStoreV2();
  const report = runBatchReconcileV2({
    dockets: vault.listDockets(),
    allNotes: vault.listBondNotes(),
    periodKey: parsed.data.periodKey,
    accountCcyMap: parsed.data.accountCcyMap ?? {},
    reportingCcy: parsed.data.reportingCcy ?? 'USD',
  });

  return NextResponse.json(report, { status: 200 });
}