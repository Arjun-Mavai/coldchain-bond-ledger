export type FacilityTierCode = 'FRZ_A' | 'CHILLED_B' | 'BOND_C' | 'TRANSIT_D';

export type DocketPhaseState = 'OPEN' | 'HELD' | 'CLEARED' | 'SETTLED' | 'VOIDED';

export type TariffModeTag = 'EXACT_BOND' | 'PRO_RATA' | 'TIER_CAP';

export interface LotPayloadRecord {
  lotRefId: string;
  skuCode: string;
  facilityCode: FacilityTierCode;
  unitWeightGrams: number;
  declaredValueMicros: number;
  dutyRateBps: number;
  thermalBreachCount: number;
  createdEpochMs: number;
}

export interface BondAllocationEntry {
  allocId: string;
  docketId: string;
  lotRefId: string;
  facilityCode: FacilityTierCode;
  allocatedUnits: number;
  dutyAccruedMicros: number;
  storageFeeMicros: number;
  recordedAtMs: number;
}

export interface CustodyLedgerRow {
  entrySeqId: string;
  docketId: string;
  facilityCode: FacilityTierCode;
  deltaUnits: number;
  deltaDutyMicros: number;
  deltaFeeMicros: number;
  tagToken: string;
  tsEpochMs: number;
}

export interface DocketHeaderState {
  docketId: string;
  importerRef: string;
  originPortCode: string;
  destFacilityCode: FacilityTierCode;
  phaseState: DocketPhaseState;
  modeTag: TariffModeTag;
  maxDutyCeilingMicros: number;
  maxUnitCap: number;
  accumulatedUnits: number;
  accumulatedDutyMicros: number;
  accumulatedFeeMicros: number;
  allocations: BondAllocationEntry[];
  ledgerRows: CustodyLedgerRow[];
}

export interface AllocationAttemptInput {
  allocId: string;
  docketId: string;
  lot: LotPayloadRecord;
  requestedUnits: number;
  dwellHours: number;
  nowEpochMs: number;
}

export interface AllocationAttemptResult {
  accepted: boolean;
  rejectionCode?:
    | 'DOCKET_NOT_OPEN'
    | 'INVALID_UNITS'
    | 'INVALID_DWELL_HOURS'
    | 'DUPLICATE_ALLOC_ID'
    | 'UNIT_CAP_EXCEEDED'
    | 'DUTY_CEILING_EXCEEDED'
    | 'THERMAL_BREACH_LOCK';
  docket: DocketHeaderState;
  allocation?: BondAllocationEntry;
}