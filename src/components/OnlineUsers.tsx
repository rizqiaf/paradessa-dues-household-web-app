'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Home, ShieldCheck, Users } from 'lucide-react';
import { useRole } from '@/context/RoleContext';
import { useLanguage } from '@/context/LanguageContext';

export default function OnlineUsers() {
  const { user, onlineUsers } = useRole();
  const { tr } = useLanguage();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const label = tr(
    `${onlineUsers.length} pengguna sedang online`,
    `${onlineUsers.length} ${onlineUsers.length === 1 ? 'user' : 'users'} online`
  );

  return (
    <div className="sm:relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        title={label}
        aria-label={label}
        aria-expanded={open}
        className="flex items-center gap-1 px-1.5 sm:px-2 py-1 sm:py-1.5 rounded-xl bg-stone-100 dark:bg-stone-800 hover:bg-stone-200 dark:hover:bg-stone-700 text-stone-700 dark:text-stone-200 font-black text-[10px] sm:text-[11px] border border-stone-200/90 dark:border-stone-700 transition-all cursor-pointer"
      >
        <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
        <Users className="w-3.5 h-3.5 text-stone-500 dark:text-stone-400" />
        <span>{onlineUsers.length}</span>
      </button>

      {/* On phones the panel spans the header, so it cannot run off the screen */}
      {open && (
        <div className="absolute left-2 right-2 top-full sm:left-auto sm:right-0 sm:mt-2 sm:w-72 bg-white dark:bg-[#16181d] rounded-2xl shadow-xl border border-stone-200/90 dark:border-stone-800 py-2 z-50">
          <div className="px-3 py-1.5 text-[10px] font-bold text-stone-400 dark:text-stone-500 uppercase tracking-wider border-b border-stone-100 dark:border-stone-800 mb-1">
            {label}
          </div>
          <ul className="max-h-72 overflow-y-auto">
            {onlineUsers.map((u) => (
              <li key={u.id} className="flex items-center gap-2 px-3 py-1.5 text-xs text-stone-800 dark:text-stone-200">
                {u.role === 'admin' ? (
                  <ShieldCheck className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                ) : (
                  <Home className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                )}
                <span className="font-bold truncate">{u.name}</span>
                {u.id === user?.id && <span className="text-stone-400 shrink-0">({tr('Anda', 'You')})</span>}
                {u.house_code && <span className="ml-auto text-[10px] font-bold text-stone-500 shrink-0">{u.house_code}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
