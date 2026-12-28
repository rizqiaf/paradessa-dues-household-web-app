'use client';

import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { LedgerItem } from '@/lib/types';

interface Props {
  item: LedgerItem;
  categories: Array<{ id: string; name: string }>;
  onClose: () => void;
  onSaved: (message: string) => void;
}

const TITLES: Record<LedgerItem['source_table'], string> = {
  payment: 'Edit Pembayaran Iuran',
  expense: 'Edit Pengeluaran',
  other_income: 'Edit Pemasukan Lain',
  advance_settlement: 'Edit Pelunasan Talangan',
};

const INPUT = 'w-full px-3 py-2.5 rounded-xl bg-stone-50 border border-stone-300 text-stone-900 focus:outline-none focus:border-orange-500';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-stone-700 font-bold mb-1">{label}</span>
      {children}
    </label>
  );
}

export default function EditTransactionModal({ item, categories, onClose, onSaved }: Props) {
  const source = item.source_table;
  const url = `/api/ledger/${source}/${encodeURIComponent(item.source_id)}`;
  const [form, setForm] = useState<any>(null);
  const [houses, setHouses] = useState<Array<{ code: string }>>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const load = async (path: string) => {
      const json = await (await fetch(path, { cache: 'no-store' })).json();
      if (!json.success) throw new Error(json.error);
      return json.data;
    };
    load(url).then(setForm).catch((err) => setError(err.message));
    if (source === 'payment') load('/api/houses').then(setHouses).catch((err) => setError(err.message));
  }, [url, source]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const set = (key: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm({ ...form, [key]: e.target.value });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const res = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, amount: Number(form.amount) }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      onSaved(
        json.allocationSummary
          ? `Transaksi diperbarui. Alokasi iuran dihitung ulang: ${json.allocationSummary}.`
          : 'Transaksi diperbarui.'
      );
    } catch (err: any) {
      setError(err.message);
      setSaving(false);
    }
  };

  // Keep the current value selectable even if it is missing from the list
  const options = (current: string, list: string[]) =>
    (list.includes(current) ? list : [current, ...list]).map((v) => <option key={v} value={v}>{v}</option>);

  return (
    <div className="fixed inset-0 !m-0 z-[60] flex items-center justify-center p-3 bg-stone-950/50" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-transaction-title"
        className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-white border border-stone-200 rounded-2xl shadow-xl p-5 space-y-4 text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 id="edit-transaction-title" className="text-base font-extrabold text-stone-900">{TITLES[source]}</h2>
          <button type="button" onClick={onClose} aria-label="Tutup" className="p-1.5 rounded-lg hover:bg-stone-100 text-stone-500 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold">{error}</div>}

        {!form ? (
          !error && <p className="py-6 text-center text-stone-400">Memuat data...</p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Tanggal *">
                <input type="date" required value={form.date} onChange={set('date')} className={INPUT} />
              </Field>
              <Field label="Nominal (Rp) *">
                <input type="number" required min={1} step={1} value={form.amount} onChange={set('amount')} className={INPUT} />
              </Field>
            </div>

            {source === 'payment' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Rumah *">
                    <select value={form.house_code} onChange={set('house_code')} className={INPUT}>
                      {options(form.house_code, houses.map((h) => h.code))}
                    </select>
                  </Field>
                  <Field label="Metode *">
                    <select value={form.method} onChange={set('method')} className={INPUT}>
                      <option value="transfer">Transfer</option>
                      <option value="cash">Tunai</option>
                    </select>
                  </Field>
                </div>
                <Field label="Nama Pembayar *">
                  <input type="text" required value={form.payer_name} onChange={set('payer_name')} className={INPUT} />
                </Field>
                <p className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 dark:text-amber-200">
                  Jika nominal atau rumah diubah, alokasi iuran dihitung ulang dan status Rekap Iuran ikut berubah.
                </p>
              </>
            )}

            {(source === 'expense' || source === 'other_income') && (
              <>
                <Field label="Kategori *">
                  {source === 'expense' ? (
                    <select value={form.category} onChange={set('category')} className={INPUT}>
                      {options(form.category, categories.map((c) => c.name))}
                    </select>
                  ) : (
                    <input type="text" required value={form.category} onChange={set('category')} className={INPUT} />
                  )}
                </Field>
                <Field label="Keterangan *">
                  <input type="text" required value={form.description} onChange={set('description')} className={INPUT} />
                </Field>
                <Field label={source === 'expense' ? 'Dibayar Kepada' : 'Diterima Dari'}>
                  {source === 'expense' ? (
                    <input type="text" value={form.payee || ''} onChange={set('payee')} className={INPUT} />
                  ) : (
                    <input type="text" value={form.payer || ''} onChange={set('payer')} className={INPUT} />
                  )}
                </Field>
              </>
            )}

            <Field label="Catatan">
              <input type="text" value={form.note || ''} onChange={set('note')} className={INPUT} />
            </Field>

            <div className="flex justify-end gap-2 pt-3 border-t border-stone-100">
              <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 font-medium cursor-pointer">
                Batal
              </button>
              <button type="submit" disabled={saving} className="px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-bold shadow-sm cursor-pointer disabled:opacity-60">
                {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
