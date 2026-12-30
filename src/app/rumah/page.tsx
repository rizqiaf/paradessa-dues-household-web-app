'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  Building,
  User,
  Plus,
  Search,
  Calendar,
  Layers,
  ChevronRight,
  Edit,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Home,
  Users,
} from 'lucide-react';
import { formatRupiah, formatTanggal } from '@/lib/format';
import { FEE_PACKAGES, FULL_FEE } from '@/lib/house-fees';
import { useRole } from '@/context/RoleContext';
import { useLanguage } from '@/context/LanguageContext';

export default function RumahWargaPage() {
  const { isAdmin } = useRole();
  const { language, tr } = useLanguage();
  const [houses, setHouses] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [blockFilter, setBlockFilter] = useState('ALL');

  // Modal create/edit house
  const [showModal, setShowModal] = useState(false);
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [saveError, setSaveError] = useState('');

  const openEdit = (h: any) => {
    setFormData({
      code: h.code,
      status: h.status,
      handover_date: h.handover_date || '',
      resident_name: h.currentResident?.name || '',
      phone: h.currentResident?.phone || '',
      monthly_fee: h.subscriptions.reduce((sum: number, s: any) => sum + s.amount, 0) || FULL_FEE,
    });
    setEditingCode(h.code);
    setSaveError('');
    setShowModal(true);
  };
  const [formData, setFormData] = useState<any>({
    code: '',
    status: 'dihuni',
    handover_date: '',
    is_merged: false,
    merged_with: '',
    resident_name: '',
    phone: '',
    notes: '',
  });

  useEffect(() => {
    fetchHouses();
  }, []);

  const fetchHouses = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/houses');
      const json = await res.json();
      if (json.success) setHouses(json.data);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  const handleSaveHouse = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError('');
    try {
      const res = await fetch(editingCode ? `/api/houses/${encodeURIComponent(editingCode)}` : '/api/houses', {
        method: editingCode ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      });
      const json = await res.json();
      if (json.success) {
        setShowModal(false);
        fetchHouses();
      } else {
        setSaveError(json.error);
      }
    } catch (err: any) {
      setSaveError(err.message);
    }
  };

  const filteredHouses = houses.filter((h) => {
    const matchSearch =
      h.code.toLowerCase().includes(search.toLowerCase()) ||
      (h.currentResident && h.currentResident.name.toLowerCase().includes(search.toLowerCase()));
    const matchBlock = blockFilter === 'ALL' || h.block === blockFilter;
    return matchSearch && matchBlock;
  });

  // Display label only; h.status keeps the stored value
  const statusLabel = (status: string) => {
    if (status === 'dihuni') return tr('dihuni', 'occupied');
    if (status === 'kosong') return tr('kosong', 'vacant');
    if (status === 'kantor') return tr('kantor', 'office');
    return status;
  };

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-4 sm:space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-orange-50 border border-orange-200 text-orange-700 text-[11px] font-semibold mb-1.5">
            <Home className="w-3.5 h-3.5" />
            <span>{tr('Master Kavling & Penghuni', 'Lot & Resident Master Data')}</span>
          </div>
          <h1 className="text-xl sm:text-3xl font-extrabold text-stone-900 tracking-tight">
            {tr('Data Rumah & Penghuni Warga', 'House & Resident Data')}
          </h1>
          <p className="text-xs sm:text-sm text-stone-500 mt-1">
            {tr('Kelola kavling, riwayat penghuni (occupancy history), tanggal serah terima, dan unit gabungan.', 'Manage lots, occupancy history, handover dates, and merged units.')}
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={() => {
              setFormData({
                code: '',
                status: 'dihuni',
                handover_date: '',
                is_merged: false,
                merged_with: '',
                resident_name: '',
                phone: '',
                notes: '',
              });
              setEditingCode(null);
              setSaveError('');
              setShowModal(true);
            }}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-bold text-xs sm:text-sm shadow-sm shadow-orange-600/20 transition-all w-full sm:w-auto cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{tr('Tambah Rumah Baru', 'Add New House')}</span>
          </button>
        )}
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white border border-stone-200 rounded-2xl p-4 shadow-sm flex flex-col sm:flex-row items-center gap-3">
        <div className="relative flex-1 w-full">
          <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-3" />
          <input
            type="text"
            placeholder={tr('Cari nomor blok atau nama penghuni...', 'Search block number or resident name...')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-stone-50 border border-stone-200 text-xs text-stone-900 placeholder-stone-400 focus:outline-none focus:border-orange-500 focus:bg-white transition-colors"
          />
        </div>

        <select
          value={blockFilter}
          onChange={(e) => setBlockFilter(e.target.value)}
          className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-stone-50 border border-stone-200 text-xs text-stone-800 focus:outline-none focus:border-orange-500 font-bold"
        >
          <option value="ALL">{tr('Semua Blok', 'All Blocks')}</option>
          <option value="A">{tr('Blok A', 'Block A')}</option>
          <option value="B">{tr('Blok B', 'Block B')}</option>
          <option value="C">{tr('Blok C', 'Block C')}</option>
        </select>
      </div>

      {/* Houses Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {loading ? (
          <div className="col-span-full py-16 text-center text-stone-400">{tr('Memuat data rumah...', 'Loading house data...')}</div>
        ) : filteredHouses.length === 0 ? (
          <div className="col-span-full py-16 text-center text-stone-500">{tr('Tidak ada rumah yang sesuai.', 'No matching houses.')}</div>
        ) : (
          filteredHouses.map((h) => {
            const hasArrears = h.totalOwed > 0;
            return (
              <div
                key={h.code}
                className="bg-white border border-stone-200 rounded-2xl p-5 shadow-sm hover:border-orange-300 hover:shadow-md transition-all flex flex-col justify-between space-y-4"
              >
                <div>
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-lg font-black text-stone-900">{tr('Blok', 'Block')} {h.code}</span>
                        {h.is_merged ? (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 border border-orange-200">
                            {tr('Unit Gabungan', 'Merged Unit')}
                          </span>
                        ) : null}
                      </div>
                      <span className="text-xs font-semibold text-stone-500 block mt-0.5">
                        Status: <strong className="text-stone-700 capitalize">{statusLabel(h.status)}</strong>
                      </span>
                    </div>

                    <span
                      className={`px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                        hasArrears
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      }`}
                    >
                      {hasArrears ? `${tr('Tunggakan', 'Arrears')} ${formatRupiah(h.totalOwed)}` : tr('Iuran Lunas', 'Dues Paid')}
                    </span>
                  </div>

                  {/* Occupant Info */}
                  <div className="mt-4 pt-3 border-t border-stone-100 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-stone-500">{tr('Penghuni Aktif:', 'Current Occupant:')}</span>
                      <span className="font-bold text-stone-900">
                        {h.currentResident ? h.currentResident.name : (h.status === 'kantor' ? tr('KANTOR', 'OFFICE') : tr('Kosong', 'Vacant'))}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-stone-500">{tr('Tanggal Serah Terima:', 'Handover Date:')}</span>
                      <span className="font-medium text-stone-700">
                        {h.handover_date ? formatTanggal(h.handover_date, true, language) : '-'}
                      </span>
                    </div>
                    {h.residents?.length > 1 && (
                      <div className="flex items-center justify-between text-[11px] text-orange-600 font-medium">
                        <span>{tr('Riwayat Penghuni:', 'Occupant History:')}</span>
                        <span>{tr(`${h.residents.length} orang (pernah huni)`, `${h.residents.length} people (all-time)`)}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-stone-100 flex items-center justify-between text-xs">
                  <span className="text-stone-500">
                    {tr('Saldo Lebih Bayar', 'Overpayment Balance')}: <strong className="text-emerald-600 font-bold">{formatRupiah(h.creditBalance)}</strong>
                  </span>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => openEdit(h)}
                      aria-label={`${tr('Edit data rumah', 'Edit house')} ${h.code}`}
                      className="inline-flex items-center gap-1 font-bold text-stone-600 hover:text-orange-700 cursor-pointer ml-auto mr-3"
                    >
                      <Edit className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                  )}
                  <Link
                    href={`/rumah/${h.code}`}
                    className="inline-flex items-center gap-1 font-bold text-orange-600 hover:text-orange-700 group"
                  >
                    <span>{tr('Detail & Tagihan', 'Details & Billing')}</span>
                    <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                  </Link>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Modal Add / Edit House */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-fade-in">
          <div className="bg-white border border-stone-200 rounded-2xl max-w-lg w-full p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-stone-100 pb-3">
              <h3 className="text-base font-bold text-stone-900">{editingCode ? `${tr('Edit Data Rumah', 'Edit House')} ${editingCode}` : tr('Tambah Data Rumah Baru', 'Add New House Record')}</h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="w-8 h-8 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-500 flex items-center justify-center font-bold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveHouse} className="space-y-4 text-xs">
              {saveError && <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold">{saveError}</div>}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-stone-700 font-bold mb-1">{tr('Nomor Blok (Contoh: A1, B38)', 'Block Number (e.g. A1, B38)')}</label>
                  <input
                    type="text"
                    required
                    disabled={!!editingCode}
                    placeholder="A25"
                    value={formData.code}
                    onChange={(e) => setFormData({ ...formData, code: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-stone-50 border border-stone-300 text-stone-900 font-bold focus:outline-none focus:border-orange-500"
                  />
                </div>
                <div>
                  <label className="block text-stone-700 font-bold mb-1">{tr('Status Rumah', 'House Status')}</label>
                  <select
                    value={formData.status}
                    onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-stone-50 border border-stone-300 text-stone-900 focus:outline-none focus:border-orange-500"
                  >
                    <option value="dihuni">{tr('Dihuni', 'Occupied')}</option>
                    <option value="kosong">{tr('Kosong', 'Vacant')}</option>
                    <option value="kantor">{tr('Kantor', 'Office')}</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-stone-700 font-bold mb-1">{tr('Tanggal Serah Terima (Opsional)', 'Handover Date (Optional)')}</label>
                <input
                  type="date"
                  value={formData.handover_date}
                  onChange={(e) => setFormData({ ...formData, handover_date: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-stone-50 border border-stone-300 text-stone-900 focus:outline-none focus:border-orange-500"
                />
              </div>

              <div>
                <label className="block text-stone-700 font-bold mb-1">{tr('Nama Kepala Keluarga / Penghuni', 'Head of Household / Resident Name')}</label>
                <input
                  type="text"
                  placeholder={tr('Nama warga...', 'Resident name...')}
                  value={formData.resident_name}
                  onChange={(e) => setFormData({ ...formData, resident_name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-stone-50 border border-stone-300 text-stone-900 focus:outline-none focus:border-orange-500"
                />
              </div>

              <div>
                <label className="block text-stone-700 font-bold mb-1">{tr('Nomor Telepon / WhatsApp', 'Phone / WhatsApp Number')}</label>
                <input
                  type="text"
                  placeholder="08123456789"
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-stone-50 border border-stone-300 text-stone-900 focus:outline-none focus:border-orange-500"
                />
              </div>

              {editingCode && (
                <div>
                  <label htmlFor="monthly-fee" className="block text-stone-700 font-bold mb-1">{tr('Iuran per Bulan', 'Monthly Fee')}</label>
                  <select
                    id="monthly-fee"
                    value={formData.monthly_fee}
                    onChange={(e) => setFormData({ ...formData, monthly_fee: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl bg-stone-50 border border-stone-300 text-stone-900 focus:outline-none focus:border-orange-500"
                  >
                    {Object.keys(FEE_PACKAGES).map(Number).sort((a, b) => b - a).map((fee) => (
                      <option key={fee} value={fee}>{formatRupiah(fee)} ({FEE_PACKAGES[fee].join(' + ')})</option>
                    ))}
                  </select>
                  <p className="text-stone-500 mt-1">
                    {tr('Dipakai untuk bulan yang belum ditagihkan. Bulan yang sudah tercatat tidak berubah.', 'Used for months not billed yet. Months already recorded do not change.')}
                  </p>
                </div>
              )}

              <div className={`flex items-center gap-2 pt-1 ${editingCode ? 'hidden' : ''}`}>
                <input
                  type="checkbox"
                  id="merged"
                  checked={formData.is_merged}
                  onChange={(e) => setFormData({ ...formData, is_merged: e.target.checked })}
                  className="rounded border-stone-300 text-orange-600 focus:ring-orange-500"
                />
                <label htmlFor="merged" className="text-stone-700 font-medium cursor-pointer">
                  {tr('Unit Gabungan (Merged Unit, misal A9 & A10)', 'Merged Unit (e.g. A9 & A10)')}
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-stone-100">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 font-medium"
                >
                  {tr('Batal', 'Cancel')}
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-bold shadow-sm"
                >
                  {editingCode ? tr('Simpan Perubahan', 'Save Changes') : tr('Simpan Rumah', 'Save House')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
