import type { DocketHeaderState, FacilityTierCode, LotPayloadRecord } from '@/types/bond-core';

export type CcyIsoCode = 'USD' | 'EUR' | 'INR' | 'JPY' | 'SGD';

export type BayThermalClass = 'ULTRA_NEG80' | 'DEEP_NEG20' | 'CHILL_2_8' | 'AMBIENT_BOND';

export type TransferStatusCode = 'APPLIED' | 'REPLAYED' | 'CONFLICT' | 'REJECTED';

export interface FxQuoteEntry {
  baseCcy: CcyIsoCode;
  quoteCcy: CcyIsoCode;
  midRateScaled: number;
  spreadBps: number;
  effectiveEpochMs: number;
}

export interface WarehouseBayState {
  bayId: string;
  facilityCode: FacilityTierCode;
  thermalClass: BayThermalClass;
  maxPalletUnits: number;
  occupiedUnits: number;
  reservedUnits: number;
  tempCelsiusTenths: number;
  maxAllowedTempTenths: number;
  minAllowedTempTenths: number;
  lockedForAudit: boolean;
  lastSensorEpochMs: number;
}

export interface ThermalExcursionEvent {
  eventId: string;
  bayId: string;
  lotRefId: string;
  peakTempTenths: number;
  durationMinutes: number;
  severityLevel: 'WARN' | 'BREACH' | 'CRITICAL';
  detectedEpochMs: number;
}

export interface CustomsBondNote {
  noteId: string;
  docketId: string;
  ccy: CcyIsoCode;
  amountMicros: number;
  reasonTag: 'DUTY_REBATE' | 'THERMAL_CLAIM' | 'TARIFF_CORRECTION' | 'DEMURRAGE_WAIVER';
  supersededByNoteId?: string;
  status: 'DRAFT' | 'ISSUED' | 'APPLIED' | 'VOID';
  issuedEpochMs: number;
}

export interface BayTransferRequestV2 {
  transferId: string;
  docketId: string;
  fromBayId: string;
  toBayId: string;
  lotRefId: string;
  moveUnits: number;
  periodKey: string;
  actorId?: string;
  memoText?: string;
}

export interface BayTransferRecordV2 {
  transferId: string;
  docketId: string;
  fromBayId: string;
  toBayId: string;
  lotRefId: string;
  moveUnits: number;
  periodKey: string;
  actorId: string;
  memoText: string;
  fromOccupiedBefore: number;
  fromOccupiedAfter: number;
  toOccupiedBefore: number;
  toOccupiedAfter: number;
  recordedEpochMs: number;
}

export interface ReconcileDriftItem {
  docketId: string;
  periodKey: string;
  accountCcy: CcyIsoCode;
  ledgerNetMicros: number;
  billedNetMicros: number;
  bondNotesMicros: number;
  driftMicros: number;
  matched: boolean;
  flags: string[];
}

export interface VaultJournalLine {
  seq: number;
  kind: 'ALLOC_V1' | 'ALLOC_V2' | 'BAY_XFER_V2' | 'BOND_NOTE' | 'EXCURSION';
  refId: string;
  docketId: string;
  payloadJson: string;
  tsEpochMs: number;
}

export interface VaultSnapshotState {
  dockets: Map<string, DocketHeaderState>;
  bays: Map<string, WarehouseBayState>;
  lots: Map<string, LotPayloadRecord>;
  bondNotes: Map<string, CustomsBondNote>;
  transfers: Map<string, BayTransferRecordV2>;
  excursions: ThermalExcursionEvent[];
  journal: VaultJournalLine[];
}