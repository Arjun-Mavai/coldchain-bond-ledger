import { describe, expect, it } from 'vitest';
import {
  bayFreeCapacityV2,
  currentUtcPeriodKeyV2,
  evalBayTransferV2,
  isBayThermalHealthyV2,
} from '@/lib/engine/v2/bay-rebalance-v2';
import { resetVaultStoreV2 } from '@/lib/store/mem-vault-v2';

describe('bay-rebalance-v2', () => {
  const nowMs = Date.UTC(2026, 11, 3, 12, 0, 0);
  const currentPeriod = currentUtcPeriodKeyV2(nowMs);

  it('evaluates and commits a valid bay transfer', () => {
    const vault = resetVaultStoreV2();
    const docket = vault.getDocket('DCK_MUM_01')!;
    const fromBay = vault.getBay('BAY_FRZ_01')!;
    const toBay = vault.getBay('BAY_FRZ_02')!;
    const lot = vault.getLot('LOT_BIO_771')!;

    const res = evalBayTransferV2({
      req: {
        transferId: 'XFER-001',
        docketId: docket.docketId,
        fromBayId: fromBay.bayId,
        toBayId: toBay.bayId,
        lotRefId: lot.lotRefId,
        moveUnits: 30,
        periodKey: currentPeriod,
      },
      docket,
      fromBay,
      toBay,
      lot,
      nowEpochMs: nowMs,
    });

    expect(res.ok).toBe(true);
    expect(res.replayed).toBe(false);
    expect(res.nextFromBay?.occupiedUnits).toBe(210);
    expect(res.nextToBay?.occupiedUnits).toBe(140);
  });

  it('replays identical transferId and rejects conflicting payload', () => {
    const vault = resetVaultStoreV2();
    const docket = vault.getDocket('DCK_MUM_01')!;
    const fromBay = vault.getBay('BAY_FRZ_01')!;
    const toBay = vault.getBay('BAY_FRZ_02')!;
    const lot = vault.getLot('LOT_BIO_771')!;

    const first = evalBayTransferV2({
      req: {
        transferId: 'XFER-DUP',
        docketId: docket.docketId,
        fromBayId: fromBay.bayId,
        toBayId: toBay.bayId,
        lotRefId: lot.lotRefId,
        moveUnits: 15,
        periodKey: currentPeriod,
      },
      docket,
      fromBay,
      toBay,
      lot,
      nowEpochMs: nowMs,
    });
    expect(first.ok).toBe(true);

    const replay = evalBayTransferV2({
      req: {
        transferId: 'XFER-DUP',
        docketId: docket.docketId,
        fromBayId: fromBay.bayId,
        toBayId: toBay.bayId,
        lotRefId: lot.lotRefId,
        moveUnits: 15,
        periodKey: currentPeriod,
      },
      docket,
      fromBay: first.nextFromBay!,
      toBay: first.nextToBay!,
      lot,
      existingRecord: first.record,
      nowEpochMs: nowMs + 1000,
    });
    expect(replay.ok).toBe(true);
    expect(replay.replayed).toBe(true);

    const conflict = evalBayTransferV2({
      req: {
        transferId: 'XFER-DUP',
        docketId: docket.docketId,
        fromBayId: fromBay.bayId,
        toBayId: toBay.bayId,
        lotRefId: lot.lotRefId,
        moveUnits: 25,
        periodKey: currentPeriod,
      },
      docket,
      fromBay: first.nextFromBay!,
      toBay: first.nextToBay!,
      lot,
      existingRecord: first.record,
      nowEpochMs: nowMs + 2000,
    });
    expect(conflict.ok).toBe(false);
    expect(conflict.errorCode).toBe('TRANSFER_ID_CONFLICT');
  });

  it('rejects invalid period, audit lock, and thermal excursion', () => {
    const vault = resetVaultStoreV2();
    const docket = vault.getDocket('DCK_MUM_01')!;
    const fromBay = vault.getBay('BAY_FRZ_01')!;
    const toBay = vault.getBay('BAY_FRZ_02')!;
    const lot = vault.getLot('LOT_BIO_771')!;

    const badPeriod = evalBayTransferV2({
      req: {
        transferId: 'XFER-BAD-P',
        docketId: docket.docketId,
        fromBayId: fromBay.bayId,
        toBayId: toBay.bayId,
        lotRefId: lot.lotRefId,
        moveUnits: 10,
        periodKey: '2026-13',
      },
      docket,
      fromBay,
      toBay,
      lot,
      nowEpochMs: nowMs,
    });
    expect(badPeriod.errorCode).toBe('INVALID_PERIOD_KEY');

    const locked = evalBayTransferV2({
      req: {
        transferId: 'XFER-LOCK',
        docketId: docket.docketId,
        fromBayId: fromBay.bayId,
        toBayId: toBay.bayId,
        lotRefId: lot.lotRefId,
        moveUnits: 10,
        periodKey: currentPeriod,
      },
      docket,
      fromBay: { ...fromBay, lockedForAudit: true },
      toBay,
      lot,
      nowEpochMs: nowMs,
    });
    expect(locked.errorCode).toBe('BAY_AUDIT_LOCKED');

    const warmBay = { ...toBay, tempCelsiusTenths: -500 };
    expect(isBayThermalHealthyV2(warmBay)).toBe(false);
    expect(bayFreeCapacityV2(toBay)).toBe(170);
  });
});