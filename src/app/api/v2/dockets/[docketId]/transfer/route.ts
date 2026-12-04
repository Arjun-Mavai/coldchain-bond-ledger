import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { evalBayTransferV2 } from '@/lib/engine/v2/bay-rebalance-v2';
import { getVaultStoreV2 } from '@/lib/store/mem-vault-v2';

const transferBodySchema = z.object({
  transferId: z.string().min(1).max(128),
  fromBayId: z.string().min(1).max(64),
  toBayId: z.string().min(1).max(64),
  lotRefId: z.string().min(1).max(128),
  moveUnits: z.number().int().positive(),
  periodKey: z.string().min(1).max(16),
  actorId: z.string().max(64).optional(),
  memoText: z.string().max(256).optional(),
});

function mapErrorStatus(code?: string): number {
  switch (code) {
    case 'INVALID_TRANSFER_ID':
    case 'INVALID_PERIOD_KEY':
    case 'SAME_BAY_TRANSFER':
    case 'INVALID_MOVE_UNITS':
      return 400;
    case 'DOCKET_STATE_BLOCKED':
    case 'BAY_AUDIT_LOCKED':
      return 403;
    case 'NON_CURRENT_PERIOD':
    case 'TRANSFER_ID_CONFLICT':
      return 409;
    case 'FROM_BAY_INSUFFICIENT_OCCUPIED':
    case 'TO_BAY_CAPACITY_EXCEEDED':
    case 'THERMAL_OUT_OF_RANGE':
      return 422;
    default:
      return 400;
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ docketId: string }> },
): Promise<NextResponse> {
  const { docketId } = await context.params;
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: 'INVALID_JSON' }, { status: 400 });
  }

  const parsed = transferBodySchema.safeParse(rawBody);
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

  const fromBay = vault.getBay(parsed.data.fromBayId);
  const toBay = vault.getBay(parsed.data.toBayId);
  const lot = vault.getLot(parsed.data.lotRefId);
  if (!fromBay || !toBay || !lot) {
    return NextResponse.json({ error: 'ENTITY_NOT_FOUND' }, { status: 404 });
  }

  const existingRecord = vault.getTransfer(parsed.data.transferId);
  const evalResult = evalBayTransferV2({
    req: { ...parsed.data, docketId },
    docket,
    fromBay,
    toBay,
    lot,
    existingRecord,
    nowEpochMs: Date.now(),
  });

  if (!evalResult.ok) {
    return NextResponse.json(
      { error: evalResult.errorCode },
      { status: mapErrorStatus(evalResult.errorCode) },
    );
  }

  if (evalResult.replayed && evalResult.record) {
    return NextResponse.json(
      { replayed: true, record: evalResult.record },
      { status: 200 },
    );
  }

  if (!evalResult.record || !evalResult.nextFromBay || !evalResult.nextToBay) {
    return NextResponse.json({ error: 'INTERNAL_STATE_ERROR' }, { status: 500 });
  }

  try {
    vault.commitBayTransferV2(evalResult.record, evalResult.nextFromBay, evalResult.nextToBay);
  } catch {
    return NextResponse.json({ error: 'JOURNAL_COMMIT_FAILED' }, { status: 500 });
  }

  return NextResponse.json(
    {
      replayed: false,
      record: evalResult.record,
      fromBay: evalResult.nextFromBay,
      toBay: evalResult.nextToBay,
    },
    { status: 201 },
  );
}