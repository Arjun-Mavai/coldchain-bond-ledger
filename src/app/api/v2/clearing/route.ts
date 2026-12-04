import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { runClearingWaterfallV2 } from '@/lib/settlement/customs-clearing-v2';
import { getVaultStoreV2 } from '@/lib/store/mem-vault-v2';

const clearingSchema = z.object({
  docketId: z.string().min(1).max(128),
  accountCcy: z.enum(['USD', 'EUR', 'INR', 'JPY', 'SGD']).default('USD'),
  paymentLegs: z.array(
    z.object({
      legId: z.string().min(1),
      ccy: z.enum(['USD', 'EUR', 'INR', 'JPY', 'SGD']),
      amountMicros: z.number().int().nonnegative(),
      spreadBps: z.number().int().min(0).max(5000).default(0),
      paidEpochMs: z.number().int().nonnegative(),
    }),
  ),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'INVALID_JSON' }, { status: 400 });
  }

  const parsed = clearingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'VALIDATION_FAILED', details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const vault = getVaultStoreV2();
  const docket = vault.getDocket(parsed.data.docketId);
  if (!docket) {
    return NextResponse.json({ error: 'DOCKET_NOT_FOUND' }, { status: 404 });
  }

  const result = runClearingWaterfallV2({
    docket,
    accountCcy: parsed.data.accountCcy,
    bondNotes: vault.listBondNotes(docket.docketId),
    paymentLegs: parsed.data.paymentLegs,
  });

  return NextResponse.json(result, { status: 200 });
}