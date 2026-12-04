import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { GET as getDockets, POST as createDocket } from '@/app/api/v1/dockets/route';
import { POST as postHoldback } from '@/app/api/v1/dockets/[docketId]/holdback/route';
import { GET as getSnapshot } from '@/app/api/v2/audit/snapshot/route';
import { POST as postClearing } from '@/app/api/v2/clearing/route';
import { POST as postDemurrage } from '@/app/api/v2/demurrage/route';
import { POST as postTransfer } from '@/app/api/v2/dockets/[docketId]/transfer/route';
import { POST as postBatchReconcile } from '@/app/api/v2/reconcile/batch/route';
import { currentUtcPeriodKeyV2 } from '@/lib/engine/v2/bay-rebalance-v2';
import { resetVaultStoreV2 } from '@/lib/store/mem-vault-v2';

function makeJsonReq(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('v1 and v2 API routes integration', () => {
  it('lists and creates dockets via v1 route and transitions phase via holdback', async () => {
    resetVaultStoreV2();
    const listRes = await getDockets();
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.dockets.length).toBe(2);

    const createRes = await createDocket(
      makeJsonReq('http://localhost/api/v1/dockets', {
        docketId: 'DCK_NEW_99',
        importerRef: 'IMP_NEW',
        originPortCode: 'INNSA',
        destFacilityCode: 'FRZ_A',
        modeTag: 'EXACT_BOND',
        maxDutyCeilingMicros: 90_000_000,
        maxUnitCap: 400,
      }),
    );
    expect(createRes.status).toBe(201);

    const holdRes = await postHoldback(
      makeJsonReq('http://localhost/api/v1/dockets/DCK_NEW_99/holdback', {
        targetPhase: 'HELD',
        reasonCode: 'DOC_CHECK',
      }),
      { params: Promise.resolve({ docketId: 'DCK_NEW_99' }) },
    );
    expect(holdRes.status).toBe(200);
    const holdBody = await holdRes.json();
    expect(holdBody.nextPhase).toBe('HELD');
  });

  it('applies and replays bay transfers via v2 transfer route', async () => {
    resetVaultStoreV2();
    const periodKey = currentUtcPeriodKeyV2(Date.now());
    const payload = {
      transferId: 'API-XFER-1',
      fromBayId: 'BAY_FRZ_01',
      toBayId: 'BAY_FRZ_02',
      lotRefId: 'LOT_BIO_771',
      moveUnits: 20,
      periodKey,
    };

    const res1 = await postTransfer(
      makeJsonReq('http://localhost/api/v2/dockets/DCK_MUM_01/transfer', payload),
      { params: Promise.resolve({ docketId: 'DCK_MUM_01' }) },
    );
    expect(res1.status).toBe(201);

    const res2 = await postTransfer(
      makeJsonReq('http://localhost/api/v2/dockets/DCK_MUM_01/transfer', payload),
      { params: Promise.resolve({ docketId: 'DCK_MUM_01' }) },
    );
    expect(res2.status).toBe(200);
    const body2 = await res2.json();
    expect(body2.replayed).toBe(true);
  });

  it('serves batch reconcile, snapshot, demurrage, and clearing routes cleanly', async () => {
    resetVaultStoreV2();
    const periodKey = currentUtcPeriodKeyV2(Date.now());

    const recRes = await postBatchReconcile(
      makeJsonReq('http://localhost/api/v2/reconcile/batch', {
        periodKey,
        reportingCcy: 'USD',
      }),
    );
    expect(recRes.status).toBe(200);

    const snapRes = await getSnapshot(
      new NextRequest(`http://localhost/api/v2/audit/snapshot?periodKey=${periodKey}&reportingCcy=USD`),
    );
    expect(snapRes.status).toBe(200);
    const snapBody = await snapRes.json();
    expect(snapBody.version).toBe('2.0.0');

    const demRes = await postDemurrage(
      makeJsonReq('http://localhost/api/v2/demurrage', {
        docketId: 'DCK_MUM_01',
        portCode: 'INNSA',
        facilityCode: 'FRZ_A',
        unitCount: 10,
        arrivalEpochMs: Date.UTC(2026, 11, 1, 0, 0, 0),
        clearanceEpochMs: Date.UTC(2026, 11, 10, 0, 0, 0),
        thermalBreachCount: 1,
        targetCcy: 'USD',
      }),
    );
    expect(demRes.status).toBe(200);

    const clrRes = await postClearing(
      makeJsonReq('http://localhost/api/v2/clearing', {
        docketId: 'DCK_MUM_01',
        accountCcy: 'USD',
        paymentLegs: [
          {
            legId: 'L1',
            ccy: 'USD',
            amountMicros: 27_600_000,
            spreadBps: 0,
            paidEpochMs: Date.now(),
          },
        ],
      }),
    );
    expect(clrRes.status).toBe(200);
    const clrBody = await clrRes.json();
    expect(clrBody.status).toBe('CLEARED');
  });
});