import { describe, expect, it } from 'vitest';
import {
  buildAuditChainReportV2,
  evaluatePeriodCloseV2,
} from '@/lib/governance/bond-audit-trail-v2';
import { buildThermalMeshReportV2 } from '@/lib/telemetry/thermal-mesh-v2';
import { resetVaultStoreV2 } from '@/lib/store/mem-vault-v2';

describe('full-system-suite-v2', () => {
  it('verifies journal audit chain digest and period close blockers', () => {
    const vault = resetVaultStoreV2();
    const docket = vault.getDocket('DCK_MUM_01')!;
    vault.saveDocket(docket, 'ALLOC_V2', 'AUDIT-CHK-1', 1_764_550_000_000);

    const chain = buildAuditChainReportV2({
      docketId: 'DCK_MUM_01',
      journal: vault.getJournal(),
      reportingCcy: 'USD',
    });

    expect(chain.entryCount).toBeGreaterThanOrEqual(1);
    expect(chain.chainValid).toBe(true);
    expect(chain.brokenAtSeq).toBeNull();
    expect(chain.entries[0].entryDigestHex).toHaveLength(8);

    const closeCheck = evaluatePeriodCloseV2({
      periodKey: '2026-12',
      dockets: vault.listDockets(),
      bondNotes: [],
      reportingCcy: 'USD',
    });
    expect(closeCheck.readyToClose).toBe(false);
    expect(closeCheck.openBlockedCount).toBe(2);
  });

  it('builds thermal mesh zones and detects isolated bays', () => {
    const vault = resetVaultStoreV2();
    const bays = vault.listBays();
    const mesh = buildThermalMeshReportV2({
      bays,
      adjacency: {
        BAY_FRZ_01: ['BAY_FRZ_02'],
        BAY_FRZ_02: ['BAY_FRZ_01'],
      },
      nowEpochMs: 1_764_555_000_000,
    });

    expect(mesh.zones.length).toBeGreaterThan(0);
    expect(mesh.totalMeshFreeUnits).toBeGreaterThan(0);
    expect(mesh.isolatedBayIds).toContain('BAY_CHL_01');
    expect(mesh.isolatedBayIds).toContain('BAY_BND_01');
  });
});