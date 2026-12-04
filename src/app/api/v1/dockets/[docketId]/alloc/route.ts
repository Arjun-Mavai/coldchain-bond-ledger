import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { applyTrancheAllocV1 } from '@/lib/engine/v1/tranche-alloc-v1';
import { lotPayloadSchema } from '@/lib/schemas/bond-schemas';
import { getVaultStoreV2 } from '@/lib/store/mem-vault-v2';

const v1AllocBodySchema = z.object({
  allocId: z.string().min(1).max(128),
  lot: lotPayloadSchema,
  requestedUnits: z.number().int().positive(),
  dwellHours: z.number().finite().min(0).max(8760),
  proRataNumerator: z.number().int().positive().default(1),
  proRataDenominator: z.number().int().positive().default(1),
});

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

  const parsed = v1AllocBodySchema.safeParse(body);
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

  const nowEpochMs = Date.now();
  const result = applyTrancheAllocV1(docket, {
    ...parsed.data,
    nowEpochMs,
  });

  if (!result.ok) {
    const status =
      result.code === 'DUP_ALLOC' || result.code === 'PHASE_LOCKED'
        ? 409
        : result.code === 'CAP_OVERFLOW' || result.code === 'CEILING_OVERFLOW'
          ? 422
          : 400;
    return NextResponse.json({ error: result.code }, { status });
  }

  vault.saveDocket(result.docket, 'ALLOC_V1', parsed.data.allocId, nowEpochMs);
  return NextResponse.json(
    { docket: result.docket, allocation: result.allocation },
    { status: 201 },
  );
}