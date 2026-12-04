import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { calcDemurrageV1 } from '@/lib/demurrage/demurrage-slab-v1';
import { facilityTierSchema } from '@/lib/schemas/bond-schemas';

const demurrageSchema = z.object({
  docketId: z.string().min(1).max(128),
  portCode: z.string().min(2).max(16),
  facilityCode: facilityTierSchema,
  unitCount: z.number().int().positive(),
  arrivalEpochMs: z.number().int().nonnegative(),
  clearanceEpochMs: z.number().int().nonnegative(),
  thermalBreachCount: z.number().int().min(0).default(0),
  targetCcy: z.enum(['USD', 'EUR', 'INR', 'JPY', 'SGD']).default('USD'),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'INVALID_JSON' }, { status: 400 });
  }

  const parsed = demurrageSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'VALIDATION_FAILED', details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const result = calcDemurrageV1(parsed.data);
  return NextResponse.json(result, { status: 200 });
}