'use client';

import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { LedgerItem } from '@/lib/types';
import { FEE_PACKAGES } from '@/lib/house-fees';
import { formatRupiah } from '@/lib/format';
import CoveredMonthsPicker from '@/components/CoveredMonthsPicker';
import { useLanguage } from '@/context/LanguageContext';

interface Props {
  item: LedgerItem;
  categories: Array<{ id: string; name: string }>;
  published: boolean; // only house and covered months are editable
  onClose: () => void;
  onSaved: (message: { id: string; en: string }) => void;
}

const TITLES: Record<LedgerItem['source_table'], [string, string]> = {
  payment: ['Edit Pembayaran Iuran', 'Edit Dues Payment'],
  expense: ['Edit Pengeluaran', 'Edit Expense'],
  other_income: ['Edit Pemasukan Lain', 'Edit Other Income'],
  advance_settlement: ['Edit Pelunasan Talangan', 'Edit Advance Settlement'],
};

// English labels for the built-in categories. The stored value stays Indonesian.
const CATEGORY_EN: Record<string, string> = {
  'Iuran Warga': 'Resident Dues',
  'Pemasukan Lain': 'Other Income',
  'Pelunasan Talangan': 'Advance Settlement',
  'Token Listrik Mesin Air & Portal': 'Water Pump & Gate Electricity Token',
  'Pengelolaan Sampah (Pak Udin)': 'Garbage Management (Pak Udin)',
  'Perbaikan/Maintenance': 'Repairs/Maintenance',
  'Kebersihan & Potong Rumput': 'Cleaning & Grass Cutting',
  'Keamanan (CCTV, portal)': 'Security (CCTV, gate)',
  'Sosial (jenguk, hampers, THR, donasi)': 'Social (visits, hampers, holiday bonus, donations)',
  'Biaya Bank': 'Bank Fees',
  'Lain-lain': 'Miscellaneous',
};

export function categoryLabel(name: string, language: 'id' | 'en') {
  return (language === 'en' && CATEGORY_EN[name]) || name;
}

const INPUT = 'w-full px-3 py-2.5 rounded-xl bg-stone-50 border border-stone-300 text-stone-900 focus:outline-none focus:border-orange-500 disabled:opacity-60 disabled:cursor-not-allowed';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-stone-700 font-bold mb-1">{label}</span>
      {children}
    </label>
  );
}

export default function EditTransactionModal({ item, categories, published, onClose, onSaved }: Props) {
  const { language, tr } = useLanguage();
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
          ? {
              id: `Transaksi diperbarui. Alokasi iuran dihitung ulang: ${json.allocationSummary}.`,
              en: `Transaction updated. Dues allocation recalculated: ${json.allocationSummary}.`,
            }
          : { id: 'Transaksi diperbarui.', en: 'Transaction updated.' }
      );
    } catch (err: any) {
      setError(err.message);
      setSaving(false);
    }
  };

  // Keep the current value selectable even if it is missing from the list
  const options = (current: string, list: string[], label = (v: string) => v) =>
    (list.includes(current) ? list : [current, ...list]).map((v) => <option key={v} value={v}>{label(v)}</option>);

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
          <h2 id="edit-transaction-title" className="text-base font-extrabold text-stone-900">{tr(...TITLES[source])}</h2>
          <button type="button" onClick={onClose} aria-label={tr('Tutup', 'Close')} className="p-1.5 rounded-lg hover:bg-stone-100 text-stone-500 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold">{error}</div>}

        {!form ? (
          !error && <p className="py-6 text-center text-stone-400">{tr('Memuat data...', 'Loading data...')}</p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            {published && (
              <p className="p-3 rounded-xl bg-stone-50 border border-stone-200 text-stone-600">
                {tr('Bulan ini sudah dipublikasikan, jadi hanya rumah dan bulan yang dibayar yang dapat diubah. Saldo kas tidak berubah.', 'This month is published, so only the house and covered months can be changed. Cash balances stay the same.')}
              </p>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label={tr('Tanggal *', 'Date *')}>
                <input type="date" required value={form.date} disabled={published} onChange={set('date')} className={INPUT} />
              </Field>
              <Field label={tr('Nominal (Rp) *', 'Amount (Rp) *')}>
                <input type="number" required min={1} step={1} value={form.amount} disabled={published} onChange={set('amount')} className={INPUT} />
              </Field>
            </div>

            {source === 'payment' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Field label={tr('Rumah *', 'House *')}>
                    <select value={form.house_code} onChange={set('house_code')} className={INPUT}>
                      {options(form.house_code, houses.map((h) => h.code))}
                    </select>
                  </Field>
                  <Field label={tr('Metode *', 'Method *')}>
                    <select value={form.method} disabled={published} onChange={set('method')} className={INPUT}>
                      <option value="transfer">Transfer</option>
                      <option value="cash">{tr('Tunai', 'Cash')}</option>
                    </select>
                  </Field>
                </div>
                <Field label={tr('Nama Pembayar *', 'Payer Name *')}>
                  <input type="text" required value={form.payer_name} disabled={published} onChange={set('payer_name')} className={INPUT} />
                </Field>
                <CoveredMonthsPicker
                  paymentId={item.source_id}
                  houseCode={form.house_code}
                  initialYear={Number((form.months[0] || form.date).slice(0, 4))}
                  value={form.months}
                  onChange={(months) => setForm({ ...form, months })}
                />
                <Field label={tr('Lunas per Bulan', 'Full Payment per Month')}>
                  <select
                    value={form.monthly_fee ?? ''}
                    onChange={(e) => setForm({ ...form, monthly_fee: e.target.value ? Number(e.target.value) : undefined })}
                    className={INPUT}
                  >
                    <option value="">{tr('Tidak diubah (ikut iuran rumah)', 'Unchanged (use the house fee)')}</option>
                    {Object.keys(FEE_PACKAGES).map(Number).sort((a, b) => b - a).map((fee) => (
                      <option key={fee} value={fee}>{formatRupiah(fee)}</option>
                    ))}
                  </select>
                </Field>
                <p className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 dark:text-amber-200">
                  {tr('Uang dibagi ke bulan yang ditandai, mulai dari yang paling awal. Jika tanda bulan tidak diubah tetapi nominal atau rumah diubah, alokasi dihitung otomatis. Status Rekap Iuran ikut berubah.', 'The money is split across the marked months, earliest first. If you leave the marks as they are but change the amount or house, it is allocated automatically. The Dues Summary updates to match.')}
                </p>
              </>
            )}

            {(source === 'expense' || source === 'other_income') && (
              <>
                <Field label={tr('Kategori *', 'Category *')}>
                  {source === 'expense' ? (
                    <select value={form.category} onChange={set('category')} className={INPUT}>
                      {options(form.category, categories.map((c) => c.name), (v) => categoryLabel(v, language))}
                    </select>
                  ) : (
                    <input type="text" required value={form.category} onChange={set('category')} className={INPUT} />
                  )}
                </Field>
                <Field label={tr('Keterangan *', 'Description *')}>
                  <input type="text" required value={form.description} onChange={set('description')} className={INPUT} />
                </Field>
                <Field label={source === 'expense' ? tr('Dibayar Kepada', 'Paid To') : tr('Diterima Dari', 'Received From')}>
                  {source === 'expense' ? (
                    <input type="text" value={form.payee || ''} onChange={set('payee')} className={INPUT} />
                  ) : (
                    <input type="text" value={form.payer || ''} onChange={set('payer')} className={INPUT} />
                  )}
                </Field>
              </>
            )}

            <Field label={tr('Catatan', 'Note')}>
              <input type="text" value={form.note || ''} disabled={published} onChange={set('note')} className={INPUT} />
            </Field>

            <div className="flex justify-end gap-2 pt-3 border-t border-stone-100">
              <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 font-medium cursor-pointer">
                {tr('Batal', 'Cancel')}
              </button>
              <button type="submit" disabled={saving} className="px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-bold shadow-sm cursor-pointer disabled:opacity-60">
                {saving ? tr('Menyimpan...', 'Saving...') : tr('Simpan Perubahan', 'Save Changes')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
