import React, { useEffect, useState } from 'react';
import { CheckCircle2, CloudOff, Loader2, RefreshCw } from 'lucide-react';
import { Language } from '../types';
import { syncPendingLocalChangesNow } from '../data/db';
import {
  clearLastSyncedNotice,
  formatQuotaResetTimeLabel,
  LocalSyncSnapshotStatus,
  subscribeLocalSyncStatus,
} from '../data/localSyncQueue';

interface Props {
  lang: Language;
}

export const QuotaSyncBanner: React.FC<Props> = ({ lang }) => {
  const [status, setStatus] = useState<LocalSyncSnapshotStatus>({
    quotaActive: false,
    nextResetAt: null,
    pendingCount: 0,
    isSyncing: false,
    lastSyncedAt: null,
    lastSyncedCount: 0,
    lastError: null,
  });
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    return subscribeLocalSyncStatus((next) => {
      setStatus(next);
    });
  }, []);

  useEffect(() => {
    if (status.quotaActive || status.pendingCount > 0 || status.lastSyncedCount === 0) {
      return;
    }
    const timer = setTimeout(() => {
      clearLastSyncedNotice();
    }, 4500);
    return () => clearTimeout(timer);
  }, [status.quotaActive, status.pendingCount, status.lastSyncedCount]);

  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(null), 5000);
    return () => clearTimeout(timer);
  }, [feedback]);

  const handleManualSync = async () => {
    if (status.isSyncing) return;
    setFeedback(null);
    const result = await syncPendingLocalChangesNow();
    if (result.quotaStillExceeded) {
      setFeedback(
        lang === 'th'
          ? 'โควต้ายังไม่รีเซ็ต ข้อมูลยังปลอดภัยอยู่ในเครื่อง'
          : 'Quota has not reset yet. Your data remains safely stored on this device.'
      );
    } else if (result.error === 'offline') {
      setFeedback(
        lang === 'th'
          ? 'ไม่พบการเชื่อมต่ออินเทอร์เน็ต กรุณาลองใหม่อีกครั้ง'
          : 'No internet connection. Please try again when online.'
      );
    } else if (result.remainingCount > 0) {
      setFeedback(
        lang === 'th'
          ? `ซิงค์แล้ว ${result.syncedCount} รายการ เหลือ ${result.remainingCount} รายการ`
          : `Synced ${result.syncedCount} items, ${result.remainingCount} remaining.`
      );
    }
  };

  if (!status.quotaActive && status.pendingCount === 0 && status.lastSyncedCount === 0) {
    return null;
  }

  if (!status.quotaActive && status.pendingCount === 0 && status.lastSyncedCount > 0) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="shrink-0 w-full bg-emerald-600 text-white px-3 py-1.5 text-xs font-semibold flex items-center justify-center gap-2 border-b border-emerald-700/60"
      >
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>
          {lang === 'th'
            ? `ซิงค์ข้อมูลขึ้นระบบเรียบร้อยแล้ว (${status.lastSyncedCount} รายการ)`
            : `All local changes synced (${status.lastSyncedCount} items)`}
        </span>
      </div>
    );
  }

  const resetLabel = formatQuotaResetTimeLabel(status.nextResetAt, lang);

  return (
    <div
      role="status"
      aria-live="polite"
      className="shrink-0 w-full bg-amber-50 border-b border-amber-300/80 text-amber-950 px-3 py-1.5 text-[11px] sm:text-xs flex flex-wrap items-center justify-between gap-2"
    >
      <div className="flex items-center gap-2 min-w-0 flex-1">
        <CloudOff className="w-4 h-4 text-amber-600 shrink-0" />
        <div className="min-w-0 leading-snug">
          <span className="font-bold">
            {lang === 'th' ? 'โหมดบันทึกในเครื่องชั่วคราว' : 'Local Safe Mode'}
          </span>
          <span className="mx-1.5 text-amber-500">•</span>
          <span>
            {lang === 'th'
              ? status.pendingCount > 0
                ? `ค้างซิงค์ ${status.pendingCount} รายการ`
                : 'ใช้งานได้ปกติ รอโควต้ารีเซ็ต'
              : status.pendingCount > 0
              ? `${status.pendingCount} pending sync`
              : 'Working normally until quota resets'}
          </span>
          <span className="hidden sm:inline text-amber-700 ml-1.5">
            {lang === 'th'
              ? `(โควต้ารีเซ็ตอัตโนมัติ ~${resetLabel})`
              : `(auto-sync after ~${resetLabel})`}
          </span>
          {feedback && (
            <span className="block sm:inline sm:ml-2 font-semibold text-amber-800">
              — {feedback}
            </span>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={handleManualSync}
        disabled={status.isSyncing}
        className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:bg-amber-400 text-white font-bold px-2.5 py-1 text-[11px] transition-colors cursor-pointer disabled:cursor-wait shadow-sm"
      >
        {status.isSyncing ? (
          <Loader2 className="w-3 h-3 animate-spin" />
        ) : (
          <RefreshCw className="w-3 h-3" />
        )}
        <span>
          {status.isSyncing
            ? lang === 'th'
              ? 'กำลังซิงค์...'
              : 'Syncing...'
            : lang === 'th'
            ? 'ซิงค์ตอนนี้'
            : 'Sync Now'}
        </span>
      </button>
    </div>
  );
};
