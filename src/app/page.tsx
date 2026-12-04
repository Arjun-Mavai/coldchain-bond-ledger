import { CustodyLedgerPanel } from '@/components/ops/CustodyLedgerPanel';
import { getVaultStoreV2 } from '@/lib/store/mem-vault-v2';

export default function HomePage() {
  const vault = getVaultStoreV2();
  const dockets = vault.listDockets();
  const bays = vault.listBays();

  return (
    <main className="min-h-screen bg-slate-950 px-6 py-10 text-slate-100">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="border-b border-slate-800 pb-6">
          <p className="font-mono text-xs uppercase tracking-widest text-cyan-400">
            coldchain-bond-ledger
          </p>
          <h1 className="mt-1 text-2xl font-bold text-slate-50">
            Bonded Cold-Chain Allocation & Tariff Ledger
          </h1>
        </header>
        <CustodyLedgerPanel dockets={dockets} bays={bays} />
      </div>
    </main>
  );
}