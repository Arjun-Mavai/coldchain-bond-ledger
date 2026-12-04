'use client';

import React from 'react';
import type { DocketHeaderState } from '@/types/bond-core';
import type { WarehouseBayState } from '@/types/bond-ledger-v2';

interface CustodyLedgerPanelProps {
  dockets: DocketHeaderState[];
  bays: WarehouseBayState[];
}

export function CustodyLedgerPanel({ dockets, bays }: CustodyLedgerPanelProps) {
  return (
    <div className="space-y-8">
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-100">Active Customs Dockets</h2>
          <span className="rounded-md bg-slate-800 px-3 py-1 text-xs font-mono text-slate-300">
            {dockets.length} loaded
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-300">
            <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
              <tr>
                <th className="py-2 pr-4">Docket ID</th>
                <th className="py-2 pr-4">Importer</th>
                <th className="py-2 pr-4">Phase</th>
                <th className="py-2 pr-4">Mode</th>
                <th className="py-2 pr-4">Units</th>
                <th className="py-2 text-right">Duty + Fee (Micros)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono text-xs">
              {dockets.map((d) => (
                <tr key={d.docketId}>
                  <td className="py-3 pr-4 font-semibold text-cyan-300">{d.docketId}</td>
                  <td className="py-3 pr-4">{d.importerRef}</td>
                  <td className="py-3 pr-4">
                    <span className="rounded bg-emerald-950 px-2 py-0.5 text-emerald-300">
                      {d.phaseState}
                    </span>
                  </td>
                  <td className="py-3 pr-4">{d.modeTag}</td>
                  <td className="py-3 pr-4">
                    {d.accumulatedUnits} / {d.maxUnitCap}
                  </td>
                  <td className="py-3 text-right">
                    {(d.accumulatedDutyMicros + d.accumulatedFeeMicros).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-100">Cold-Chain Warehouse Bays</h2>
          <span className="rounded-md bg-slate-800 px-3 py-1 text-xs font-mono text-slate-300">
            {bays.length} bays
          </span>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {bays.map((bay) => {
            const free = Math.max(0, bay.maxPalletUnits - bay.occupiedUnits - bay.reservedUnits);
            const healthy =
              bay.tempCelsiusTenths >= bay.minAllowedTempTenths &&
              bay.tempCelsiusTenths <= bay.maxAllowedTempTenths;
            return (
              <div
                key={bay.bayId}
                className="rounded-lg border border-slate-800 bg-slate-950/60 p-4"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-sm font-semibold text-slate-100">
                    {bay.bayId}
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 text-xs font-mono ${
                      healthy
                        ? 'bg-emerald-950 text-emerald-300'
                        : 'bg-rose-950 text-rose-300'
                    }`}
                  >
                    {(bay.tempCelsiusTenths / 10).toFixed(1)} C
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2 text-xs text-slate-400">
                  <div>
                    <div className="text-slate-500">Class</div>
                    <div className="font-mono text-slate-200">{bay.thermalClass}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Occupied</div>
                    <div className="font-mono text-slate-200">
                      {bay.occupiedUnits} / {bay.maxPalletUnits}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Free</div>
                    <div className="font-mono text-cyan-300">{free}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}