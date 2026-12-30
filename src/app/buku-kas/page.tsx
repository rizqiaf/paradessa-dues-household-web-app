'use client';

import React, { useState, useEffect } from 'react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Download,
  Filter,
  Search,
  Lock,
  Unlock,
  AlertTriangle,
  ArrowUpRight,
  ArrowDownRight,
  Calendar,
  Layers,
  FileSpreadsheet,
  FileText,
  RotateCcw,
  Pencil,
} from 'lucide-react';
import {
  formatRupiah,
  formatNumber,
  formatTanggal,
  monthName,
} from '@/lib/format';
import { exportLedgerToExcel } from '@/lib/export-excel';
import { useRole } from '@/context/RoleContext';
import EditTransactionModal, { categoryLabel } from '@/components/EditTransactionModal';
import { useLanguage } from '@/context/LanguageContext';
import type { LedgerItem } from '@/lib/types';

export default function BukuKasPage() {
  const { isAdmin } = useRole();
  const { language, tr } = useLanguage();
  const now = new Date();

  const [viewMode, setViewMode] = useState<'month' | 'year' | 'multi-year'>('month');
  const [selectedYear, setSelectedYear] = useState<number>(now.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(now.getMonth() + 1);

  // Filters
  const [filterType, setFilterType] = useState<string>('');
  const [filterCategory, setFilterCategory] = useState<string>('');
  const [filterHouse, setFilterHouse] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [categories, setCategories] = useState<any[]>([]);

  // Ledger state
  const [ledgerData, setLedgerData] = useState<any>(null);
  const [yearData, setYearData] = useState<any>(null);
  const [multiYearData, setMultiYearData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const [editingItem, setEditingItem] = useState<LedgerItem | null>(null);
  // Kept in both languages so it follows a later language switch
  const [savedMessage, setSavedMessage] = useState<{ id: string; en: string } | null>(null);
  const isLocked = ledgerData?.status === 'terkunci';
  const canEdit = isAdmin && !isLocked;
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState('');

  // Available years
  const availableYears = [2025, 2026, 2027];

  useEffect(() => {
    fetch('/api/categories')
      .then((res) => res.json())
      .then((json) => {
        if (json.success) setCategories(json.data);
      });
  }, []);

  useEffect(() => {
    setSavedMessage(null);
    setPublishError('');
    fetchLedger();
  }, [viewMode, selectedYear, selectedMonth, filterType, filterCategory, filterHouse, searchQuery]);

  const fetchLedger = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        view: viewMode,
        year: String(selectedYear),
        month: String(selectedMonth),
      });
      if (filterType) params.append('type', filterType);
      if (filterCategory) params.append('category', filterCategory);
      if (filterHouse) params.append('house_code', filterHouse);
      if (searchQuery) params.append('search', searchQuery);

      const res = await fetch(`/api/ledger?${params.toString()}&_t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache',
          'Pragma': 'no-cache',
        },
      });
      const json = await res.json();
      if (json.success) {
        if (viewMode === 'month') setLedgerData(json.data);
        else if (viewMode === 'year') setYearData(json.data);
        else if (viewMode === 'multi-year') setMultiYearData(json.data);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  const handleTogglePublish = async () => {
    const period = `${monthName(selectedMonth, language)} ${selectedYear}`;
    const question = isLocked
      ? tr(
          `Batalkan publikasi ${period}? Transaksi bisa diubah lagi. Jika ini bulan terpublikasi terakhir, saldo di Beranda mundur ke bulan sebelumnya.`,
          `Unpublish ${period}? Its transactions can be changed again. If this is the latest published month, the Dashboard balance moves back to the previous month.`
        )
      : tr(
          `Publikasikan ${period}? Saldo di Beranda dihitung sampai akhir ${period} dan transaksinya dikunci.`,
          `Publish ${period}? The Dashboard balance is calculated up to the end of ${period} and its transactions are locked.`
        );
    if (!window.confirm(question)) return;

    setPublishing(true);
    setPublishError('');
    setSavedMessage(null);
    try {
      const res = await fetch('/api/reports/monthly', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year: selectedYear, month: selectedMonth, action: isLocked ? 'unlock' : 'publish' }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      const ym = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
      setSavedMessage(
        isLocked
          ? { id: `Kunci laporan ${ym} telah dibuka. Transaksi dapat diubah.`, en: `Report ${ym} has been unlocked. Transactions can be changed.` }
          : { id: `Laporan ${ym} berhasil dipublikasikan dan dikunci.`, en: `Report ${ym} has been published and locked.` }
      );
      await fetchLedger();
    } catch (err: any) {
      setPublishError(err.message);
    } finally {
      setPublishing(false);
    }
  };

  // The server writes this warning in Indonesian; rebuild it for English from its two balances
  const warningText = (message: string) => {
    const [current, atLock] = message.match(/-?\d+(?=\))/g) || [];
    if (language !== 'en' || atLock === undefined) return message;
    return `Warning: the current closing balance (${current}) differs from the balance when the report was locked (${atLock}). A past transaction has been changed!`;
  };

  // Previous month arrow across year boundary
  const handlePrevMonth = () => {
    if (selectedMonth === 1) {
      setSelectedYear((y) => y - 1);
      setSelectedMonth(12);
    } else {
      setSelectedMonth((m) => m - 1);
    }
  };

  // Next month arrow across year boundary
  const handleNextMonth = () => {
    if (selectedMonth === 12) {
      setSelectedYear((y) => y + 1);
      setSelectedMonth(1);
    } else {
      setSelectedMonth((m) => m + 1);
    }
  };

  const handleExportExcel = () => {
    if (ledgerData && viewMode === 'month') {
      exportLedgerToExcel(ledgerData);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-4 sm:space-y-6">
      {/* Top Header & View Mode Switcher */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4">
        <div>
          <h1 className="text-xl sm:text-3xl font-black text-stone-950 flex items-center gap-2">
            <BookOpen className="w-6 h-6 sm:w-7 sm:h-7 text-orange-600 shrink-0" />
            <span>{tr('Buku Kas Kontinyu Paradessa', 'Paradessa Continuous Cash Ledger')}</span>
          </h1>
          <p className="text-xs sm:text-sm text-stone-500 mt-1">
            {tr('Buku kas digital dinamis. Saldo awal dan berjalan dihitung secara otomatis antar bulan & lintas tahun.', 'Dynamic digital cash ledger. Opening and running balances are calculated automatically across months and years.')}
          </p>
        </div>

        {/* View Switcher: Bulan / Tahun / Multi-Tahun */}
        <div className="flex items-center gap-1 sm:gap-1.5 w-full sm:w-auto overflow-x-auto p-1 sm:p-1.5 bg-stone-100 rounded-xl sm:rounded-2xl border border-stone-200 scrollbar-none">
          <button
            type="button"
            onClick={() => setViewMode('month')}
            className={`flex-1 sm:flex-none px-3 py-1.5 rounded-lg sm:rounded-xl text-xs font-bold whitespace-nowrap transition-all ${
              viewMode === 'month'
                ? 'bg-white text-orange-600 shadow-sm border border-stone-200/60'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            {tr('Bulanan', 'Monthly')}
          </button>
          <button
            type="button"
            onClick={() => setViewMode('year')}
            className={`flex-1 sm:flex-none px-3 py-1.5 rounded-lg sm:rounded-xl text-xs font-bold whitespace-nowrap transition-all ${
              viewMode === 'year'
                ? 'bg-white text-orange-600 shadow-sm border border-stone-200/60'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            {tr('1 Tahun', '1 Year')}
          </button>
          <button
            type="button"
            onClick={() => setViewMode('multi-year')}
            className={`flex-1 sm:flex-none px-3 py-1.5 rounded-lg sm:rounded-xl text-xs font-bold whitespace-nowrap transition-all ${
              viewMode === 'multi-year'
                ? 'bg-white text-orange-600 shadow-sm border border-stone-200/60'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            {tr('Multi-Tahun', 'Multi-Year')}
          </button>
        </div>
      </div>

      {/* Navigation Bar: Year Picker & 12 Month Tabs */}
      {viewMode === 'month' && (
        <div className="bg-white border border-stone-200/80 rounded-2xl p-4 shadow-[0_1px_4px_rgba(0,0,0,0.03)] space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {/* Year Selector with Prev/Next buttons */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePrevMonth}
                className="p-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 transition-colors"
                title={tr('Bulan sebelumnya', 'Previous month')}
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <div className="flex items-center gap-2">
                <span className="text-base font-black text-stone-900">
                  {monthName(selectedMonth, language)}
                </span>
                <select
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(parseInt(e.target.value, 10))}
                  className="bg-stone-100 border border-stone-200 text-orange-600 font-extrabold text-sm px-2.5 py-1 rounded-xl cursor-pointer focus:outline-none"
                >
                  {availableYears.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={handleNextMonth}
                className="p-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 transition-colors"
                title={tr('Bulan berikutnya', 'Next month')}
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Status Badge & Actions */}
            <div className="flex flex-wrap items-center gap-2">
              {ledgerData?.status === 'terkunci' ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
                  <Lock className="w-3.5 h-3.5 text-emerald-600" />
                  <span>{tr('Dipublikasikan', 'Published')}</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-stone-100 border border-stone-200 text-stone-600 text-xs font-bold">
                  <Unlock className="w-3.5 h-3.5 text-stone-500" />
                  <span>Draft</span>
                </span>
              )}

              {isAdmin && (
                <button
                  type="button"
                  onClick={handleTogglePublish}
                  disabled={loading || publishing}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border shadow-xs transition-colors cursor-pointer disabled:opacity-60 ${
                    isLocked
                      ? 'bg-white hover:bg-stone-50 border-stone-200 text-stone-700'
                      : 'bg-orange-600 hover:bg-orange-700 border-orange-600 text-white'
                  }`}
                >
                  {isLocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                  <span>{isLocked ? tr('Batalkan Publikasi', 'Unpublish') : tr('Publikasikan', 'Publish')}</span>
                </button>
              )}

              <button
                type="button"
                onClick={fetchLedger}
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-stone-50 border border-stone-200 text-xs font-bold text-stone-700 shadow-xs transition-colors cursor-pointer"
                title={tr('Segarkan data transaksi terbaru', 'Refresh the latest transaction data')}
              >
                <RotateCcw className={`w-3.5 h-3.5 text-stone-500 ${loading ? 'animate-spin text-orange-600' : ''}`} />
                <span>{tr('Segarkan', 'Refresh')}</span>
              </button>

              <button
                type="button"
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-stone-50 border border-stone-200 text-xs font-bold text-stone-700 shadow-xs transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                <span>Excel</span>
              </button>
            </div>
          </div>

          {/* 12 Month Tabs (Jan - Des) */}
          <div className="flex items-center gap-1 overflow-x-auto pb-1 pt-2 border-t border-stone-100 scrollbar-none">
            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
              const isSelected = selectedMonth === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSelectedMonth(m)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all ${
                    isSelected
                      ? 'bg-orange-500 text-white shadow-sm shadow-orange-500/25'
                      : 'text-stone-600 hover:text-stone-900 hover:bg-stone-100'
                  }`}
                >
                  {monthName(m, language, true)}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Warning Alert if numbers changed after report was locked */}
      {viewMode === 'month' && ledgerData?.has_warning && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-sm flex items-center gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
          <div>
            <div className="font-bold">{tr('Peringatan Integritas Pembukuan', 'Bookkeeping Integrity Warning')}</div>
            <div className="text-xs text-amber-800 mt-0.5">{warningText(ledgerData.warning_message)}</div>
          </div>
        </div>
      )}

      {viewMode === 'month' && savedMessage && (
        <div role="status" className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
          {tr(savedMessage.id, savedMessage.en)}
        </div>
      )}
      {viewMode === 'month' && isAdmin && isLocked && (
        <p className="text-xs text-stone-500">
          {tr('Bulan ini sudah dipublikasikan. Pada pembayaran iuran hanya rumah dan bulan yang dibayar yang dapat diubah. Batalkan publikasi untuk perubahan lain.', 'This month has been published. On dues payments only the house and covered months can be changed. Unpublish it for other changes.')}
        </p>
      )}

      {viewMode === 'month' && publishError && (
        <div role="alert" className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
          {publishError}
        </div>
      )}

      {/* Filter Toolbar (Category, House, Type, Search) */}
      {viewMode === 'month' && (
        <div className="bg-white border border-stone-200/80 rounded-2xl p-4 shadow-[0_1px_4px_rgba(0,0,0,0.03)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="relative">
            <Search className="w-4 h-4 text-stone-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder={tr('Cari transaksi / keterangan...', 'Search transactions / descriptions...')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 placeholder-stone-400 focus:outline-none focus:border-orange-500 focus:bg-white transition-colors"
            />
          </div>

          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="px-3 py-2 rounded-xl bg-stone-50 border border-stone-200 text-stone-800 focus:outline-none focus:border-orange-500 font-semibold cursor-pointer"
          >
            <option value="">{tr('Semua Jenis (Masuk & Keluar)', 'All Types (Income & Expense)')}</option>
            <option value="masuk">{tr('Hanya Pemasukan', 'Income Only')}</option>
            <option value="keluar">{tr('Hanya Pengeluaran', 'Expense Only')}</option>
          </select>

          <select
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value)}
            className="px-3 py-2 rounded-xl bg-stone-50 border border-stone-200 text-stone-800 focus:outline-none focus:border-orange-500 font-semibold cursor-pointer"
          >
            <option value="">{tr('Semua Kategori', 'All Categories')}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.name}>
                {categoryLabel(c.name, language)}
              </option>
            ))}
          </select>

          <input
            type="text"
            placeholder={tr('Filter blok rumah (contoh: A15, B38)...', 'Filter by house block (e.g. A15, B38)...')}
            value={filterHouse}
            onChange={(e) => setFilterHouse(e.target.value)}
            className="px-3 py-2 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 placeholder-stone-400 focus:outline-none focus:border-orange-500 uppercase font-semibold"
          />
        </div>
      )}

      {/* VIEW MODE 1: BULANAN (MONTH VIEW) */}
      {viewMode === 'month' && (
        <div className="space-y-4">
          {/* Summary Strip for Selected Month */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-stone-200/80 p-4 rounded-2xl shadow-xs">
              <span className="text-[11px] font-bold uppercase text-stone-400">{tr('Saldo Awal', 'Opening Balance')}</span>
              <div className="text-lg sm:text-xl font-black text-stone-800 mt-1">
                {formatRupiah(ledgerData?.opening_balance || 0)}
              </div>
            </div>
            <div className="bg-white border border-emerald-100 p-4 rounded-2xl shadow-xs">
              <span className="text-[11px] font-bold uppercase text-emerald-600">{tr('Total Pemasukan', 'Total Income')}</span>
              <div className="text-lg sm:text-xl font-black text-emerald-600 mt-1">
                +{formatRupiah(ledgerData?.total_masuk || 0)}
              </div>
            </div>
            <div className="bg-white border border-rose-100 p-4 rounded-2xl shadow-xs">
              <span className="text-[11px] font-bold uppercase text-rose-600">{tr('Total Pengeluaran', 'Total Expense')}</span>
              <div className="text-lg sm:text-xl font-black text-rose-600 mt-1">
                -{formatRupiah(ledgerData?.total_keluar || 0)}
              </div>
            </div>
            <div className="bg-white border border-orange-200 p-4 rounded-2xl shadow-xs">
              <span className="text-[11px] font-bold uppercase text-orange-600">{tr('Saldo Akhir', 'Closing Balance')}</span>
              <div className="text-lg sm:text-xl font-black text-orange-600 mt-1">
                {formatRupiah(ledgerData?.closing_balance || 0)}
              </div>
            </div>
          </div>

          {/* Transactions Ledger Table */}
          <div className="bg-white border border-stone-200/80 rounded-2xl shadow-[0_1px_4px_rgba(0,0,0,0.03)] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-stone-50 text-stone-600 uppercase tracking-wider text-[11px] border-b border-stone-200">
                  <tr>
                    <th className="px-4 py-3">{tr('Tanggal', 'Date')}</th>
                    <th className="px-4 py-3">{tr('Jenis / Kategori', 'Type / Category')}</th>
                    <th className="px-4 py-3">{tr('Keterangan', 'Description')}</th>
                    <th className="px-4 py-3">{tr('Rumah', 'House')}</th>
                    <th className="px-4 py-3 text-right">{tr('Masuk (Rp)', 'Income (Rp)')}</th>
                    <th className="px-4 py-3 text-right">{tr('Keluar (Rp)', 'Expense (Rp)')}</th>
                    <th className="px-4 py-3 text-right">{tr('Saldo Berjalan', 'Running Balance')}</th>
                    {isAdmin && <th className="px-4 py-3 text-center">{tr('Aksi', 'Actions')}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {/* Saldo Awal Row */}
                  <tr className="bg-stone-50/70 font-semibold text-stone-600">
                    <td className="px-4 py-3">
                      {selectedYear}-{String(selectedMonth).padStart(2, '0')}-01
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded-full bg-stone-200 text-stone-700 text-[10px] font-bold">
                        {tr('Saldo Awal', 'Opening Balance')}
                      </span>
                    </td>
                    <td className="px-4 py-3 italic text-stone-500">
                      {tr('Saldo dibawa dari akhir bulan sebelumnya', 'Balance carried over from the end of the previous month')}
                    </td>
                    <td className="px-4 py-3">-</td>
                    <td className="px-4 py-3 text-right">-</td>
                    <td className="px-4 py-3 text-right">-</td>
                    <td className="px-4 py-3 text-right font-extrabold text-stone-900">
                      {formatRupiah(ledgerData?.opening_balance || 0)}
                    </td>
                    {isAdmin && <td />}
                  </tr>

                  {/* Transaction Rows */}
                  {loading ? (
                    <tr>
                      <td colSpan={isAdmin ? 8 : 7} className="px-4 py-12 text-center text-stone-400">
                        {tr('Memuat data buku kas...', 'Loading cash ledger data...')}
                      </td>
                    </tr>
                  ) : ledgerData?.items?.length === 0 ? (
                    <tr>
                      <td colSpan={isAdmin ? 8 : 7} className="px-4 py-12 text-center text-stone-400">
                        {tr('Tidak ada transaksi tercatat untuk bulan', 'No transactions recorded for')} {monthName(selectedMonth, language)} {selectedYear}.
                      </td>
                    </tr>
                  ) : (
                    ledgerData?.items?.map((item: any, idx: number) => {
                      const isMasuk = item.type === 'masuk';
                      return (
                        <tr key={idx} className="hover:bg-orange-50/30 transition-colors">
                          <td className="px-4 py-3.5 font-medium text-stone-600 whitespace-nowrap">
                            {formatTanggal(item.date, true, language)}
                          </td>
                          <td className="px-4 py-3.5">
                            <span
                              className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                                isMasuk
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-rose-50 text-rose-700 border border-rose-200'
                              }`}
                            >
                              {categoryLabel(item.category, language)}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 font-semibold text-stone-800">
                            {item.description}
                            {item.note && (
                              <span className="block text-[11px] text-stone-400 font-normal italic mt-0.5">
                                {tr('Catatan', 'Note')}: {item.note}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3.5 font-black text-orange-600 whitespace-nowrap">
                            {item.house_code ? `${tr('Blok', 'Block')} ${item.house_code}` : '-'}
                          </td>
                          <td className="px-4 py-3.5 text-right font-bold text-emerald-600 whitespace-nowrap">
                            {item.masuk > 0 ? formatRupiah(item.masuk) : '-'}
                          </td>
                          <td className="px-4 py-3.5 text-right font-bold text-rose-600 whitespace-nowrap">
                            {item.keluar > 0 ? formatRupiah(item.keluar) : '-'}
                          </td>
                          <td className="px-4 py-3.5 text-right font-extrabold text-stone-900 whitespace-nowrap">
                            {formatRupiah(item.running_balance)}
                          </td>
                          {isAdmin && (
                            <td className="px-4 py-3.5 text-center">
                              {(canEdit || item.source_table === 'payment') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSavedMessage(null);
                                  setEditingItem(item);
                                }}
                                aria-label={`${tr('Edit transaksi', 'Edit transaction')} ${item.description}`}
                                title={tr('Edit transaksi', 'Edit transaction')}
                                className="p-2 rounded-lg bg-stone-100 hover:bg-orange-100 text-stone-600 hover:text-orange-700 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {/* Footer Subtotals */}
                <tfoot className="bg-stone-50 font-black text-stone-800 border-t-2 border-stone-200">
                  <tr>
                    <td colSpan={4} className="px-4 py-3.5 text-right uppercase tracking-wider text-xs">
                      {tr('Total Periode Ini:', 'Total This Period:')}
                    </td>
                    <td className="px-4 py-3.5 text-right text-emerald-600 text-sm">
                      +{formatRupiah(ledgerData?.total_masuk || 0)}
                    </td>
                    <td className="px-4 py-3.5 text-right text-rose-600 text-sm">
                      -{formatRupiah(ledgerData?.total_keluar || 0)}
                    </td>
                    <td className="px-4 py-3.5 text-right text-orange-600 text-sm font-black">
                      {formatRupiah(ledgerData?.closing_balance || 0)}
                    </td>
                    {isAdmin && <td />}
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* VIEW MODE 2: TAHUNAN (12-ROW SUMMARY TABLE) */}
      {viewMode === 'year' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between bg-white border border-stone-200/80 p-4 rounded-2xl shadow-xs">
            <h2 className="text-base font-extrabold text-stone-900 flex items-center gap-2">
              <Calendar className="w-5 h-5 text-orange-600" />
              <span>{tr('Ringkasan 12 Bulan Tahun', '12-Month Summary for')} {selectedYear}</span>
            </h2>
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(parseInt(e.target.value, 10))}
              className="bg-stone-50 border border-stone-200 text-orange-600 font-extrabold text-sm px-3 py-1.5 rounded-xl cursor-pointer"
            >
              {availableYears.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </div>

          <div className="bg-white border border-stone-200/80 rounded-2xl shadow-[0_1px_4px_rgba(0,0,0,0.03)] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-stone-50 text-stone-600 uppercase tracking-wider text-[11px] border-b border-stone-200">
                  <tr>
                    <th className="px-4 py-3">{tr('Bulan', 'Month')}</th>
                    <th className="px-4 py-3 text-right">{tr('Saldo Awal', 'Opening Balance')}</th>
                    <th className="px-4 py-3 text-right">{tr('Pemasukan', 'Income')}</th>
                    <th className="px-4 py-3 text-right">{tr('Pengeluaran', 'Expense')}</th>
                    <th className="px-4 py-3 text-right">{tr('Saldo Akhir', 'Closing Balance')}</th>
                    <th className="px-4 py-3 text-center">Status</th>
                    <th className="px-4 py-3 text-center">{tr('Aksi', 'Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {yearData?.months?.map((m: any) => (
                    <tr
                      key={m.month}
                      onClick={() => {
                        setSelectedMonth(m.month);
                        setViewMode('month');
                      }}
                      className="hover:bg-orange-50/40 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-3.5 font-bold text-stone-900">
                        {monthName(m.month, language)} {selectedYear}
                      </td>
                      <td className="px-4 py-3.5 text-right font-medium text-stone-600">
                        {formatRupiah(m.opening_balance)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-bold text-emerald-600">
                        +{formatRupiah(m.pemasukan)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-bold text-rose-600">
                        -{formatRupiah(m.pengeluaran)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-black text-orange-600">
                        {formatRupiah(m.closing_balance)}
                      </td>
                      <td className="px-4 py-3.5 text-center">
                        {m.status === 'terkunci' ? (
                          <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                            {tr('Dipublikasikan', 'Published')}
                          </span>
                        ) : (
                          <span className="px-2.5 py-0.5 rounded-full bg-stone-100 text-stone-500 text-[10px] font-bold">
                            Draft
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-center text-orange-600 font-bold hover:underline">
                        {tr('Buka Bulan →', 'Open Month →')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* VIEW MODE 3: MULTI-YEAR VIEW */}
      {viewMode === 'multi-year' && (
        <div className="space-y-4">
          <div className="bg-white border border-stone-200/80 p-4 rounded-2xl shadow-xs">
            <h2 className="text-base font-extrabold text-stone-900 flex items-center gap-2">
              <Layers className="w-5 h-5 text-orange-600" />
              <span>{tr('Ringkasan Multi-Tahun Sejak Awal Pembukuan', 'Multi-Year Summary Since Bookkeeping Began')}</span>
            </h2>
            <p className="text-xs text-stone-500 mt-0.5">{tr('Akumulasi total per tahun sejak rekam data pertama', 'Accumulated totals per year since the first record')}</p>
          </div>

          <div className="bg-white border border-stone-200/80 rounded-2xl shadow-[0_1px_4px_rgba(0,0,0,0.03)] overflow-hidden">
            <table className="w-full text-xs text-left">
              <thead className="bg-stone-50 text-stone-600 uppercase tracking-wider text-[11px] border-b border-stone-200">
                <tr>
                  <th className="px-4 py-3">{tr('Tahun', 'Year')}</th>
                  <th className="px-4 py-3 text-right">{tr('Saldo Awal Tahun', 'Year Opening Balance')}</th>
                  <th className="px-4 py-3 text-right">{tr('Total Pemasukan', 'Total Income')}</th>
                  <th className="px-4 py-3 text-right">{tr('Total Pengeluaran', 'Total Expense')}</th>
                  <th className="px-4 py-3 text-right">{tr('Saldo Akhir Tahun', 'Year Closing Balance')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {multiYearData.map((yItem: any) => (
                  <tr key={yItem.year} className="hover:bg-orange-50/40">
                    <td className="px-4 py-4 font-black text-stone-900 text-sm">
                      {tr('Tahun', 'Year')} {yItem.year}
                    </td>
                    <td className="px-4 py-4 text-right font-medium text-stone-600">
                      {formatRupiah(yItem.opening_balance)}
                    </td>
                    <td className="px-4 py-4 text-right font-bold text-emerald-600">
                      +{formatRupiah(yItem.total_pemasukan)}
                    </td>
                    <td className="px-4 py-4 text-right font-bold text-rose-600">
                      -{formatRupiah(yItem.total_pengeluaran)}
                    </td>
                    <td className="px-4 py-4 text-right font-black text-orange-600 text-sm">
                      {formatRupiah(yItem.closing_balance)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {editingItem && (
        <EditTransactionModal
          item={editingItem}
          published={isLocked}
          categories={categories}
          onClose={() => setEditingItem(null)}
          onSaved={(message) => {
            setEditingItem(null);
            setSavedMessage(message);
            fetchLedger();
          }}
        />
      )}
    </div>
  );
}
