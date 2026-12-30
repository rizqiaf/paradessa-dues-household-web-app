'use client';

import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { formatBulanTahun, monthName } from '@/lib/format';

interface Props {
  paymentId: string;
  houseCode: string;
  initialYear: number;
  value: string[]; // "YYYY-MM", sorted
  onChange: (months: string[]) => void;
}

/** Mark which dues months one payment covers. */
export default function CoveredMonthsPicker({ paymentId, houseCode, initialYear, value, onChange }: Props) {
  const { language, tr } = useLanguage();
  const [year, setYear] = useState(initialYear);
  const [paidByOthers, setPaidByOthers] = useState<Set<string>>(new Set());

  useEffect(() => {
    let current = true;
    setPaidByOthers(new Set());
    fetch(`/api/dues?year=${year}`, { cache: 'no-store' })
      .then((res) => res.json())
      .then((json) => {
        const house = current && json.success && json.matrix.find((h: any) => h.houseCode === houseCode);
        if (!house) return;
        const full = house.months.filter((m: any) => {
          const own = m.allocations.filter((a: any) => a.payment_id === paymentId).reduce((s: number, a: any) => s + a.amount, 0);
          // Paid with no payment behind it (from the sheet) can still take this one
          const others = m.allocations.some((a: any) => a.payment_id !== paymentId);
          return others && m.status === 'lunas' && m.totalPaid - own >= m.totalDue;
        });
        setPaidByOthers(new Set<string>(full.map((m: any) => m.year_month)));
      })
      .catch(() => {}); // without it every month stays clickable and the server still validates
    return () => {
      current = false;
    };
  }, [year, houseCode, paymentId]);

  const toggle = (ym: string) => onChange(value.includes(ym) ? value.filter((m) => m !== ym) : [...value, ym].sort());
  const nav = 'p-1 rounded-lg hover:bg-stone-100 text-stone-500 cursor-pointer';

  return (
    <fieldset className="space-y-2">
      <legend className="text-stone-700 font-bold">{tr('Untuk Bulan', 'Covers Months')}</legend>
      <div className="flex items-center justify-center gap-3 font-bold text-stone-700">
        <button type="button" onClick={() => setYear(year - 1)} aria-label={tr('Tahun sebelumnya', 'Previous year')} className={nav}>
          <ChevronLeft className="w-4 h-4" />
        </button>
        <span>{year}</span>
        <button type="button" onClick={() => setYear(year + 1)} aria-label={tr('Tahun berikutnya', 'Next year')} className={nav}>
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        {Array.from({ length: 12 }, (_, i) => {
          const ym = `${year}-${String(i + 1).padStart(2, '0')}`;
          const selected = value.includes(ym);
          const taken = !selected && paidByOthers.has(ym);
          return (
            <button
              key={ym}
              type="button"
              aria-pressed={selected}
              disabled={taken}
              onClick={() => toggle(ym)}
              className={`py-1.5 rounded-lg border font-bold transition-colors ${
                selected
                  ? 'bg-orange-600 border-orange-600 text-white cursor-pointer'
                  : taken
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-600 cursor-not-allowed'
                    : 'bg-stone-50 border-stone-200 text-stone-700 hover:border-orange-400 cursor-pointer'
              }`}
            >
              {monthName(i + 1, language, true)}
              {taken && <span className="block text-[9px] font-semibold">{tr('Lunas', 'Paid')}</span>}
            </button>
          );
        })}
      </div>
      <p className="text-stone-500">
        {value.length
          ? `${tr('Dipilih', 'Selected')}: ${value.map((m) => formatBulanTahun(m, true, language)).join(', ')}`
          : tr('Belum ada bulan dipilih.', 'No month selected.')}
      </p>
    </fieldset>
  );
}
