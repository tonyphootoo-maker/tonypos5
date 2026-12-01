import React, { useEffect, useState } from 'react';
import { SyncStatus, Language } from '../types';
import { translations } from '../i18n/translations';
import { useLanguage } from '../contexts/LanguageContext';
import { Wifi, WifiOff, RefreshCw } from 'lucide-react';

interface Props {
  lang?: Language;
  compact?: boolean;
}

export const OnlineStatusBadge: React.FC<Props> = ({ lang: propLang, compact = false }) => {
  const [status, setStatus] = useState<SyncStatus>(navigator.onLine ? 'online' : 'offline');
  const { lang: ctxLang } = useLanguage();
  const lang = propLang ?? ctxLang;
  const t = translations[lang];

  useEffect(() => {
    const handleOnline = () => {
      setStatus('syncing');
      setTimeout(() => setStatus('online'), 2000);
    };
    const handleOffline = () => setStatus('offline');

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (compact) {
    return (
      <div
        role="status"
        aria-label={t.sync[status]}
        title={t.sync[status]}
        className={`w-9 h-9 rounded-xl inline-flex items-center justify-center border shadow-2xs transition-colors duration-200 shrink-0 ${
          status === 'online'
            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
            : status === 'syncing'
            ? 'bg-amber-50 text-amber-700 border-amber-300 animate-pulse'
            : 'bg-rose-50 text-rose-700 border-rose-300'
        }`}
      >
        {status === 'online' && <Wifi className="w-4 h-4 text-emerald-600" />}
        {status === 'syncing' && <RefreshCw className="w-4 h-4 text-amber-600 animate-spin" />}
        {status === 'offline' && <WifiOff className="w-4 h-4 text-rose-600" />}
      </div>
    );
  }

  return (
    <div
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold shadow-xs transition-colors duration-200 border ${
        status === 'online'
          ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
          : status === 'syncing'
          ? 'bg-amber-50 text-amber-800 border-amber-300 animate-pulse'
          : 'bg-rose-50 text-rose-800 border-rose-300'
      }`}
      title={t.sync[status]}
    >
      {status === 'online' && <Wifi className="w-3.5 h-3.5 text-emerald-600" />}
      {status === 'syncing' && <RefreshCw className="w-3.5 h-3.5 text-amber-600 animate-spin" />}
      {status === 'offline' && <WifiOff className="w-3.5 h-3.5 text-rose-600" />}
      <span className="hidden sm:inline">{t.sync[status]}</span>
    </div>
  );
};
