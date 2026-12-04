import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getVaultStoreV2 } from '@/lib/store/mem-vault-v2';
import { analyzeTelemetryWindowV2 } from '@/lib/telemetry/excursion-chain-v2';

const telemetrySchema = z.object({
  bayId: z.string().min(1).max(64),
  lotRefId: z.string().min(1).max(128),
  maxAllowedGapMinutes: z.number().int().positive().max(720).optional(),
  samples: z.array(
    z.object({
      sampleId: z.string().min(1),
      bayId: z.string().min(1),
      tempCelsiusTenths: z.number().int().min(-1200).max(600),
      humidityPctTenths: z.number().int().min(0).max(1000),
      tsEpochMs: z.number().int().nonnegative(),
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

  const parsed = telemetrySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'VALIDATION_FAILED', details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const vault = getVaultStoreV2();
  const bay = vault.getBay(parsed.data.bayId);
  const lot = vault.getLot(parsed.data.lotRefId);
  if (!bay || !lot) {
    return NextResponse.json({ error: 'ENTITY_NOT_FOUND' }, { status: 404 });
  }

  const report = analyzeTelemetryWindowV2({
    bay,
    lot,
    samples: parsed.data.samples,
    maxAllowedGapMinutes: parsed.data.maxAllowedGapMinutes,
  });

  for (const exc of report.excursions) {
    vault.recordExcursion(exc);
  }

  return NextResponse.json(report, { status: 200 });
}