import type { DocketHeaderState, LotPayloadRecord } from '@/types/bond-core';
import type {
  BayTransferRecordV2,
  BayTransferRequestV2,
  WarehouseBayState,
} from '@/types/bond-ledger-v2';

export type BayTransferErrorCode =
  | 'INVALID_TRANSFER_ID'
  | 'INVALID_PERIOD_KEY'
  | 'NON_CURRENT_PERIOD'
  | 'SAME_BAY_TRANSFER'
  | 'INVALID_MOVE_UNITS'
  | 'DOCKET_STATE_BLOCKED'
  | 'BAY_AUDIT_LOCKED'
  | 'FROM_BAY_INSUFFICIENT_OCCUPIED'
  | 'TO_BAY_CAPACITY_EXCEEDED'
  | 'THERMAL_OUT_OF_RANGE'
  | 'TRANSFER_ID_CONFLICT';

export interface BayTransferEvalResult {
  ok: boolean;
  replayed?: boolean;
  errorCode?: BayTransferErrorCode;
  record?: BayTransferRecordV2;
  nextFromBay?: WarehouseBayState;
  nextToBay?: WarehouseBayState;
}

const PERIOD_KEY_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

export function currentUtcPeriodKeyV2(nowEpochMs: number): string {
  const d = new Date(nowEpochMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function bayFreeCapacityV2(bay: WarehouseBayState): number {
  return Math.max(0, bay.maxPalletUnits - bay.occupiedUnits - bay.reservedUnits);
}

export function bayMovableOccupiedV2(bay: WarehouseBayState): number {
  return Math.max(0, bay.occupiedUnits);
}

export function isBayThermalHealthyV2(bay: WarehouseBayState): boolean {
  return (
    bay.tempCelsiusTenths >= bay.minAllowedTempTenths &&
    bay.tempCelsiusTenths <= bay.maxAllowedTempTenths
  );
}

export function evalBayTransferV2(params: {
  req: BayTransferRequestV2;
  docket: DocketHeaderState;
  fromBay: WarehouseBayState;
  toBay: WarehouseBayState;
  lot: LotPayloadRecord;
  existingRecord?: BayTransferRecordV2;
  nowEpochMs: number;
}): BayTransferEvalResult {
  const { req, docket, fromBay, toBay, existingRecord, nowEpochMs } = params;

  if (!req.transferId || req.transferId.trim().length === 0) {
    return { ok: false, errorCode: 'INVALID_TRANSFER_ID' };
  }
  if (!PERIOD_KEY_REGEX.test(req.periodKey)) {
    return { ok: false, errorCode: 'INVALID_PERIOD_KEY' };
  }
  if (!Number.isSafeInteger(req.moveUnits) || req.moveUnits <= 0) {
    return { ok: false, errorCode: 'INVALID_MOVE_UNITS' };
  }
  if (req.fromBayId === req.toBayId) {
    return { ok: false, errorCode: 'SAME_BAY_TRANSFER' };
  }

  if (existingRecord) {
    const samePayload =
      existingRecord.docketId === req.docketId &&
      existingRecord.fromBayId === req.fromBayId &&
      existingRecord.toBayId === req.toBayId &&
      existingRecord.lotRefId === req.lotRefId &&
      existingRecord.moveUnits === req.moveUnits &&
      existingRecord.periodKey === req.periodKey;

    if (samePayload) {
      return { ok: true, replayed: true, record: existingRecord };
    }
    return { ok: false, errorCode: 'TRANSFER_ID_CONFLICT' };
  }

  const currentPeriod = currentUtcPeriodKeyV2(nowEpochMs);
  if (req.periodKey !== currentPeriod) {
    return { ok: false, errorCode: 'NON_CURRENT_PERIOD' };
  }

  if (docket.phaseState !== 'OPEN' && docket.phaseState !== 'HELD') {
    return { ok: false, errorCode: 'DOCKET_STATE_BLOCKED' };
  }

  if (fromBay.lockedForAudit || toBay.lockedForAudit) {
    return { ok: false, errorCode: 'BAY_AUDIT_LOCKED' };
  }

  if (!isBayThermalHealthyV2(toBay)) {
    return { ok: false, errorCode: 'THERMAL_OUT_OF_RANGE' };
  }

  if (req.moveUnits > bayMovableOccupiedV2(fromBay)) {
    return { ok: false, errorCode: 'FROM_BAY_INSUFFICIENT_OCCUPIED' };
  }

  if (req.moveUnits > bayFreeCapacityV2(toBay)) {
    return { ok: false, errorCode: 'TO_BAY_CAPACITY_EXCEEDED' };
  }

  const nextFromBay: WarehouseBayState = {
    ...fromBay,
    occupiedUnits: fromBay.occupiedUnits - req.moveUnits,
  };

  const nextToBay: WarehouseBayState = {
    ...toBay,
    occupiedUnits: toBay.occupiedUnits + req.moveUnits,
  };

  const record: BayTransferRecordV2 = {
    transferId: req.transferId,
    docketId: req.docketId,
    fromBayId: req.fromBayId,
    toBayId: req.toBayId,
    lotRefId: req.lotRefId,
    moveUnits: req.moveUnits,
    periodKey: req.periodKey,
    actorId: req.actorId ?? 'ops_cli_v2',
    memoText: req.memoText ?? '',
    fromOccupiedBefore: fromBay.occupiedUnits,
    fromOccupiedAfter: nextFromBay.occupiedUnits,
    toOccupiedBefore: toBay.occupiedUnits,
    toOccupiedAfter: nextToBay.occupiedUnits,
    recordedEpochMs: nowEpochMs,
  };

  return {
    ok: true,
    replayed: false,
    record,
    nextFromBay,
    nextToBay,
  };
}