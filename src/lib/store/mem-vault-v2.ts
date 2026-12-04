import fs from 'node:fs';
import type { DocketHeaderState, LotPayloadRecord } from '@/types/bond-core';
import type {
  BayTransferRecordV2,
  CustomsBondNote,
  ThermalExcursionEvent,
  VaultJournalLine,
  VaultSnapshotState,
  WarehouseBayState,
} from '@/types/bond-ledger-v2';

export class MemVaultV2 {
  private state: VaultSnapshotState;
  private journalFilePath?: string;

  constructor(journalFilePath?: string) {
    this.journalFilePath = journalFilePath;
    this.state = {
      dockets: new Map(),
      bays: new Map(),
      lots: new Map(),
      bondNotes: new Map(),
      transfers: new Map(),
      excursions: [],
      journal: [],
    };
    this.seedDefaults();
  }

  private seedDefaults(): void {
    const baseTs = 1_764_547_200_000;
    const seedBays: WarehouseBayState[] = [
      {
        bayId: 'BAY_FRZ_01',
        facilityCode: 'FRZ_A',
        thermalClass: 'DEEP_NEG20',
        maxPalletUnits: 600,
        occupiedUnits: 240,
        reservedUnits: 40,
        tempCelsiusTenths: -205,
        maxAllowedTempTenths: -180,
        minAllowedTempTenths: -250,
        lockedForAudit: false,
        lastSensorEpochMs: baseTs,
      },
      {
        bayId: 'BAY_FRZ_02',
        facilityCode: 'FRZ_A',
        thermalClass: 'ULTRA_NEG80',
        maxPalletUnits: 300,
        occupiedUnits: 110,
        reservedUnits: 20,
        tempCelsiusTenths: -780,
        maxAllowedTempTenths: -700,
        minAllowedTempTenths: -850,
        lockedForAudit: false,
        lastSensorEpochMs: baseTs,
      },
      {
        bayId: 'BAY_CHL_01',
        facilityCode: 'CHILLED_B',
        thermalClass: 'CHILL_2_8',
        maxPalletUnits: 900,
        occupiedUnits: 450,
        reservedUnits: 50,
        tempCelsiusTenths: 45,
        maxAllowedTempTenths: 80,
        minAllowedTempTenths: 20,
        lockedForAudit: false,
        lastSensorEpochMs: baseTs,
      },
      {
        bayId: 'BAY_BND_01',
        facilityCode: 'BOND_C',
        thermalClass: 'AMBIENT_BOND',
        maxPalletUnits: 1200,
        occupiedUnits: 300,
        reservedUnits: 0,
        tempCelsiusTenths: 185,
        maxAllowedTempTenths: 250,
        minAllowedTempTenths: 100,
        lockedForAudit: false,
        lastSensorEpochMs: baseTs,
      },
    ];
    for (const bay of seedBays) {
      this.state.bays.set(bay.bayId, bay);
    }

    const seedLots: LotPayloadRecord[] = [
      {
        lotRefId: 'LOT_BIO_771',
        skuCode: 'MRNA-VIAL-20',
        facilityCode: 'FRZ_A',
        unitWeightGrams: 420,
        declaredValueMicros: 12_500_000,
        dutyRateBps: 1200,
        thermalBreachCount: 0,
        createdEpochMs: baseTs - 86_400_000,
      },
      {
        lotRefId: 'LOT_SER_882',
        skuCode: 'INSULIN-PACK-8',
        facilityCode: 'CHILLED_B',
        unitWeightGrams: 610,
        declaredValueMicros: 8_400_000,
        dutyRateBps: 950,
        thermalBreachCount: 1,
        createdEpochMs: baseTs - 172_800_000,
      },
    ];
    for (const lot of seedLots) {
      this.state.lots.set(lot.lotRefId, lot);
    }

    const seedDockets: DocketHeaderState[] = [
      {
        docketId: 'DCK_MUM_01',
        importerRef: 'IMP_PHARMA_WEST',
        originPortCode: 'INNSA',
        destFacilityCode: 'FRZ_A',
        phaseState: 'OPEN',
        modeTag: 'EXACT_BOND',
        maxDutyCeilingMicros: 250_000_000,
        maxUnitCap: 800,
        accumulatedUnits: 120,
        accumulatedDutyMicros: 18_000_000,
        accumulatedFeeMicros: 9_600_000,
        allocations: [],
        ledgerRows: [],
      },
      {
        docketId: 'DCK_BLR_02',
        importerRef: 'IMP_BIO_SOUTH',
        originPortCode: 'INBLR',
        destFacilityCode: 'CHILLED_B',
        phaseState: 'OPEN',
        modeTag: 'PRO_RATA',
        maxDutyCeilingMicros: 180_000_000,
        maxUnitCap: 600,
        accumulatedUnits: 80,
        accumulatedDutyMicros: 7_200_000,
        accumulatedFeeMicros: 4_100_000,
        allocations: [],
        ledgerRows: [],
      },
    ];
    for (const dck of seedDockets) {
      this.state.dockets.set(dck.docketId, dck);
    }
  }

  private writeJournalLine(line: VaultJournalLine): void {
    if (this.journalFilePath) {
      fs.appendFileSync(this.journalFilePath, `${JSON.stringify(line)}\n`, 'utf8');
    }
    this.state.journal.push(line);
  }

  public getDocket(docketId: string): DocketHeaderState | undefined {
    return this.state.dockets.get(docketId);
  }

  public listDockets(): DocketHeaderState[] {
    return Array.from(this.state.dockets.values());
  }

  public saveDocket(docket: DocketHeaderState, kind: 'ALLOC_V1' | 'ALLOC_V2', refId: string, tsEpochMs: number): void {
    const line: VaultJournalLine = {
      seq: this.state.journal.length + 1,
      kind,
      refId,
      docketId: docket.docketId,
      payloadJson: JSON.stringify({
        accumulatedUnits: docket.accumulatedUnits,
        accumulatedDutyMicros: docket.accumulatedDutyMicros,
        accumulatedFeeMicros: docket.accumulatedFeeMicros,
      }),
      tsEpochMs,
    };
    this.writeJournalLine(line);
    this.state.dockets.set(docket.docketId, docket);
  }

  public getBay(bayId: string): WarehouseBayState | undefined {
    return this.state.bays.get(bayId);
  }

  public listBays(): WarehouseBayState[] {
    return Array.from(this.state.bays.values());
  }

  public getLot(lotRefId: string): LotPayloadRecord | undefined {
    return this.state.lots.get(lotRefId);
  }

  public getTransfer(transferId: string): BayTransferRecordV2 | undefined {
    return this.state.transfers.get(transferId);
  }

  public commitBayTransferV2(
    record: BayTransferRecordV2,
    nextFromBay: WarehouseBayState,
    nextToBay: WarehouseBayState,
  ): void {
    const line: VaultJournalLine = {
      seq: this.state.journal.length + 1,
      kind: 'BAY_XFER_V2',
      refId: record.transferId,
      docketId: record.docketId,
      payloadJson: JSON.stringify(record),
      tsEpochMs: record.recordedEpochMs,
    };
    this.writeJournalLine(line);
    this.state.bays.set(nextFromBay.bayId, nextFromBay);
    this.state.bays.set(nextToBay.bayId, nextToBay);
    this.state.transfers.set(record.transferId, record);
  }

  public saveBondNote(note: CustomsBondNote): void {
    const line: VaultJournalLine = {
      seq: this.state.journal.length + 1,
      kind: 'BOND_NOTE',
      refId: note.noteId,
      docketId: note.docketId,
      payloadJson: JSON.stringify(note),
      tsEpochMs: note.issuedEpochMs,
    };
    this.writeJournalLine(line);
    this.state.bondNotes.set(note.noteId, note);
  }

  public listBondNotes(docketId?: string): CustomsBondNote[] {
    const all = Array.from(this.state.bondNotes.values());
    return docketId ? all.filter((n) => n.docketId === docketId) : all;
  }

  public recordExcursion(event: ThermalExcursionEvent): void {
    const line: VaultJournalLine = {
      seq: this.state.journal.length + 1,
      kind: 'EXCURSION',
      refId: event.eventId,
      docketId: event.lotRefId,
      payloadJson: JSON.stringify(event),
      tsEpochMs: event.detectedEpochMs,
    };
    this.writeJournalLine(line);
    this.state.excursions.push(event);
  }

  public getJournal(): VaultJournalLine[] {
    return [...this.state.journal];
  }
}

let singletonVault: MemVaultV2 | null = null;

export function getVaultStoreV2(): MemVaultV2 {
  if (!singletonVault) {
    singletonVault = new MemVaultV2();
  }
  return singletonVault;
}

export function resetVaultStoreV2(journalFilePath?: string): MemVaultV2 {
  singletonVault = new MemVaultV2(journalFilePath);
  return singletonVault;
}