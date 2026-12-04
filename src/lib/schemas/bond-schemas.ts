import { z } from 'zod';

export const facilityTierSchema = z.enum(['FRZ_A', 'CHILLED_B', 'BOND_C', 'TRANSIT_D']);

export const docketPhaseSchema = z.enum(['OPEN', 'HELD', 'CLEARED', 'SETTLED', 'VOIDED']);

export const tariffModeSchema = z.enum(['EXACT_BOND', 'PRO_RATA', 'TIER_CAP']);

export const lotPayloadSchema = z.object({
  lotRefId: z.string().min(1).max(128),
  skuCode: z.string().min(1).max(64),
  facilityCode: facilityTierSchema,
  unitWeightGrams: z.number().int().positive().max(100_000_000),
  declaredValueMicros: z.number().int().nonnegative(),
  dutyRateBps: z.number().int().min(0).max(100_000),
  thermalBreachCount: z.number().int().min(0).max(10_000),
  createdEpochMs: z.number().int().nonnegative(),
});

export const allocationAttemptSchema = z.object({
  allocId: z.string().min(1).max(128),
  docketId: z.string().min(1).max(128),
  lot: lotPayloadSchema,
  requestedUnits: z.number().int().positive(),
  dwellHours: z.number().finite().min(0).max(8760),
  nowEpochMs: z.number().int().nonnegative(),
});

export const createDocketSchema = z.object({
  docketId: z.string().min(1).max(128),
  importerRef: z.string().min(1).max(128),
  originPortCode: z.string().min(2).max(16),
  destFacilityCode: facilityTierSchema,
  modeTag: tariffModeSchema.default('EXACT_BOND'),
  maxDutyCeilingMicros: z.number().int().positive(),
  maxUnitCap: z.number().int().positive(),
});