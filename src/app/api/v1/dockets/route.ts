import { NextRequest, NextResponse } from 'next/server';
import { createDocketSchema } from '@/lib/schemas/bond-schemas';
import { getVaultStoreV2 } from '@/lib/store/mem-vault-v2';
import type { DocketHeaderState } from '@/types/bond-core';

export async function GET(): Promise<NextResponse> {
  const vault = getVaultStoreV2();
  return NextResponse.json({ dockets: vault.listDockets() }, { status: 200 });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'INVALID_JSON' }, { status: 400 });
  }

  const parsed = createDocketSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'VALIDATION_FAILED', details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const vault = getVaultStoreV2();
  if (vault.getDocket(parsed.data.docketId)) {
    return NextResponse.json({ error: 'DOCKET_ALREADY_EXISTS' }, { status: 409 });
  }

  const docket: DocketHeaderState = {
    docketId: parsed.data.docketId,
    importerRef: parsed.data.importerRef,
    originPortCode: parsed.data.originPortCode,
    destFacilityCode: parsed.data.destFacilityCode,
    phaseState: 'OPEN',
    modeTag: parsed.data.modeTag,
    maxDutyCeilingMicros: parsed.data.maxDutyCeilingMicros,
    maxUnitCap: parsed.data.maxUnitCap,
    accumulatedUnits: 0,
    accumulatedDutyMicros: 0,
    accumulatedFeeMicros: 0,
    allocations: [],
    ledgerRows: [],
  };

  vault.saveDocket(docket, 'ALLOC_V1', `CREATE:${docket.docketId}`, Date.now());
  return NextResponse.json({ docket }, { status: 201 });
}