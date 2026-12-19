import { Language } from '../types';

/**
 * Formats bill start time like `19-12-2569 12:55` (Thai Buddhist year) or `19-12-2026 12:55` (EN).
 */
export function formatBillStartDateTime(isoOrDate: string | Date | undefined, lang: Language): string {
  const parsed = isoOrDate ? new Date(isoOrDate) : new Date();
  const safeDate = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const dd = String(safeDate.getDate()).padStart(2, '0');
  const mm = String(safeDate.getMonth() + 1).padStart(2, '0');
  const rawYear = safeDate.getFullYear();
  const year = lang === 'th' ? rawYear + 543 : rawYear;
  const hh = String(safeDate.getHours()).padStart(2, '0');
  const min = String(safeDate.getMinutes()).padStart(2, '0');
  return `${dd}-${mm}-${year} ${hh}:${min}`;
}

/**
 * Formats elapsed bill duration like `09 นาที` or `1 ชม. 05 นาที` (TH) / `09 min` or `1h 05m` (EN).
 */
export function formatBillElapsedDuration(
  startIso: string | undefined,
  nowMs: number,
  lang: Language
): string {
  const parsedMs = startIso ? new Date(startIso).getTime() : nowMs;
  const safeStartMs = Number.isNaN(parsedMs) ? nowMs : parsedMs;
  const totalMinutes = Math.max(0, Math.floor((nowMs - safeStartMs) / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const padMin = String(minutes).padStart(2, '0');

  if (lang === 'th') {
    return hours > 0 ? `${hours} ชม. ${padMin} นาที` : `${padMin} นาที`;
  }
  return hours > 0 ? `${hours}h ${padMin}m` : `${padMin} min`;
}
