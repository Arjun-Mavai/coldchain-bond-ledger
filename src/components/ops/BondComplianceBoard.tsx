'use client';

import React from 'react';
import type { ImporterComplianceCard } from '@/lib/governance/compliance-score-v2';
import type { ImporterExposureResultV2 } from '@/lib/governance/bond-limit-matrix-v2';

interface BondComplianceBoardProps {
  complianceCards: ImporterComplianceCard[];
  exposureCards: ImporterExposureResultV2[];
}

function badgeClassForRisk(riskBand: ImporterComplianceCard['riskBand']): string {
  switch (riskBand) {
    case 'LOW':
      return 'bg-emerald-950 text-emerald-300 border-emerald-800';
    case 'MODERATE':
      return 'bg-amber-950 text-amber-300 border-amber-800';
    case 'ELEVATED':
      return 'bg-orange-950 text-orange-300 border-orange-800';
    case 'CRITICAL':
      return 'bg-rose-950 text-rose-300 border-rose-800';
  }
}

function badgeClassForCoverage(status: ImporterExposureResultV2['status']): string {
  switch (status) {
    case 'COVERED':
      return 'bg-emerald-950 text-emerald-300';
    case 'TIGHT':
      return 'bg-amber-950 text-amber-300';
    case 'DEFICIT':
    case 'NO_COLLATERAL':
      return 'bg-rose-950 text-rose-300';
  }
}

export function BondComplianceBoard({
  complianceCards,
  exposureCards,
}: BondComplianceBoardProps) {
  return (
    <div className="space-y-8">
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-100">Importer Risk & Compliance</h2>
          <span className="font-mono text-xs text-slate-400">
            {complianceCards.length} importers
          </span>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {complianceCards.map((card) => (
            <div
              key={card.importerRef}
              className="rounded-lg border border-slate-800 bg-slate-950/70 p-4"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-sm font-semibold text-cyan-300">
                  {card.importerRef}
                </span>
                <span
                  className={`rounded border px-2 py-0.5 font-mono text-xs ${badgeClassForRisk(card.riskBand)}`}
                >
                  {card.riskBand} ({card.scoreOutOf100})
                </span>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                <div>
                  <div className="text-slate-500">Open Dockets</div>
                  <div className="font-mono text-slate-200">
                    {card.openDocketCount} / {card.docketCount}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Bond Util</div>
                  <div className="font-mono text-slate-200">{card.avgBondUtilizationPct}%</div>
                </div>
                <div>
                  <div className="text-slate-500">Unit Util</div>
                  <div className="font-mono text-slate-200">{card.avgUnitUtilizationPct}%</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-100">Collateral Coverage Matrix</h2>
          <span className="font-mono text-xs text-slate-400">
            {exposureCards.length} accounts
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-300">
            <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
              <tr>
                <th className="py-2 pr-4">Importer</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4 text-right">Net Collateral</th>
                <th className="py-2 pr-4 text-right">Exposure</th>
                <th className="py-2 text-right">Deficit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono text-xs">
              {exposureCards.map((exp) => (
                <tr key={exp.importerRef}>
                  <td className="py-3 pr-4 text-slate-100">{exp.importerRef}</td>
                  <td className="py-3 pr-4">
                    <span className={`rounded px-2 py-0.5 ${badgeClassForCoverage(exp.status)}`}>
                      {exp.status}
                    </span>
                  </td>
                  <td className="py-3 pr-4 text-right">
                    {exp.haircutAdjustedCollateralMicros.toLocaleString()}
                  </td>
                  <td className="py-3 pr-4 text-right">
                    {exp.openDocketExposureMicros.toLocaleString()}
                  </td>
                  <td className="py-3 text-right text-rose-300">
                    {exp.deficitMicros.toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}