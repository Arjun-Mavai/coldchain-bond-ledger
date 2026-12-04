import { NextRequest, NextResponse } from 'next/server';
import { manifestRollup } from '@/lib/engine/docket-sweep-v2';
import { allocationAttemptSchema } from '@/lib/schemas/bond-schemas';
import { getVaultStoreV2 } from '@/lib/store/mem-vault-v2';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ docketId: string }> },
): Promise<NextResponse> {
  const { docketId } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'INVALID_JSON' }, { status: 400 });
  }

  const parsed = allocationAttemptSchema.safeParse({
    ...(typeof body === 'object' && body !== null ? body : {}),
    docketId,
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'VALIDATION_FAILED', details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const vault = getVaultStoreV2();
  const docket = vault.getDocket(docketId);
  if (!docket) {
    return NextResponse.json({ error: 'DOCKET_NOT_FOUND' }, { status: 404 });
  }

  const res = manifestRollup(docket, parsed.data);
  if (!res.accepted) {
    const status =
      res.rejectionCode === 'DUPLICATE_ALLOC_ID' || res.rejectionCode === 'DOCKET_NOT_OPEN'
        ? 409
        : 422;
    return NextResponse.json({ error: res.rejectionCode }, { status });
  }

  vault.saveDocket(res.docket, 'ALLOC_V2', parsed.data.allocId, parsed.data.nowEpochMs);
  return NextResponse.json(
    { docket: res.docket, allocation: res.allocation },
    { status: 201 },
  );
}