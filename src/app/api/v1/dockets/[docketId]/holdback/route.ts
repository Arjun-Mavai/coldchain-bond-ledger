import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { transitionDocketPhaseV1 } from '@/lib/engine/v1/tranche-alloc-v1';
import { docketPhaseSchema } from '@/lib/schemas/bond-schemas';
import { getVaultStoreV2 } from '@/lib/store/mem-vault-v2';

const holdbackBodySchema = z.object({
  targetPhase: docketPhaseSchema,
  reasonCode: z.string().min(1).max(128),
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

  const parsed = holdbackBodySchema.safeParse(body);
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
  const result = transitionDocketPhaseV1(
    docket,
    parsed.data.targetPhase,
    parsed.data.reasonCode,
    nowEpochMs,
  );

  if (!result.ok) {
    return NextResponse.json({ error: result.code }, { status: 409 });
  }

  vault.saveDocket(result.docket, 'ALLOC_V1', `PHASE:${parsed.data.targetPhase}`, nowEpochMs);
  return NextResponse.json(
    {
      previousPhase: result.previousPhase,
      nextPhase: result.nextPhase,
      docket: result.docket,
    },
    { status: 200 },
  );
}