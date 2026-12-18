import { CustomerDoc } from '../types';
import { extractHouseNumber, normalizePhoneDigits } from './customers';

export interface DeliverySlipPrintSettings {
  showShopName: boolean;
  customShopName: string;
  printPhone: boolean;
  printNote: boolean;
  fontScale: number; // 0.85 | 1 | 1.15 | 1.3
}

export const DELIVERY_SLIP_SETTINGS_KEY = 'kinpos_delivery_address_slip_v1';

export const DEFAULT_DELIVERY_SLIP_SETTINGS: DeliverySlipPrintSettings = {
  showShopName: false,
  customShopName: '',
  printPhone: true,
  printNote: true,
  fontScale: 1,
};

export const ORDER_NOTE_QUICK_TAGS_TH = [
  'จ่ายเงินแล้ว',
  'เก็บเงินสด',
  'ไม่รับช้อนส้อม',
  'ฝากไว้หน้าบ้าน',
] as const;

export const ORDER_NOTE_QUICK_TAGS_EN = [
  'Paid',
  'Cash on Delivery',
  'No Cutlery',
  'Leave at Gate',
] as const;

export function loadDeliverySlipSettings(): DeliverySlipPrintSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_DELIVERY_SLIP_SETTINGS };
  try {
    const raw = window.localStorage.getItem(DELIVERY_SLIP_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_DELIVERY_SLIP_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<DeliverySlipPrintSettings>;
    return {
      ...DEFAULT_DELIVERY_SLIP_SETTINGS,
      ...parsed,
      fontScale:
        typeof parsed.fontScale === 'number' && parsed.fontScale >= 0.75 && parsed.fontScale <= 1.45
          ? parsed.fontScale
          : 1,
    };
  } catch {
    return { ...DEFAULT_DELIVERY_SLIP_SETTINGS };
  }
}

export function saveDeliverySlipSettings(next: DeliverySlipPrintSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DELIVERY_SLIP_SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota issues
  }
}

export function splitCustomerAddress(
  customer: Pick<CustomerDoc, 'houseNumber' | 'villageName' | 'address'>
): { houseNumber: string; villageName: string } {
  const explicitHouse = (customer.houseNumber || '').trim();
  const explicitVillage = (customer.villageName || '').trim();
  if (explicitHouse || explicitVillage) {
    if (explicitHouse && !explicitVillage && customer.address) {
      const addrClean = customer.address.trim();
      if (addrClean.startsWith(explicitHouse)) {
        const rest = addrClean.slice(explicitHouse.length).replace(/^[\s,]+/, '').trim();
        return { houseNumber: explicitHouse, villageName: rest };
      }
      if (addrClean !== explicitHouse) {
        return { houseNumber: explicitHouse, villageName: addrClean };
      }
    }
    return { houseNumber: explicitHouse, villageName: explicitVillage };
  }

  const normalized = (customer.address || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return { houseNumber: '', villageName: '' };
  }

  const lines = normalized.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length >= 2) {
    return {
      houseNumber: lines[0],
      villageName: lines.slice(1).join('\n'),
    };
  }

  const extractedHouse = extractHouseNumber(normalized);
  if (extractedHouse) {
    const idx = normalized.indexOf(extractedHouse);
    if (idx >= 0) {
      const before = normalized.slice(0, idx).replace(/(?:บ้านเลขที่|เลขที่|No\.?|#)\s*$/i, '').trim();
      const after = normalized.slice(idx + extractedHouse.length).trim();
      const combinedRest = [before, after].filter(Boolean).join(' ').trim();
      return {
        houseNumber: extractedHouse,
        villageName: combinedRest,
      };
    }
  }

  return { houseNumber: normalized, villageName: '' };
}

export function formatHouseNumberLabel(rawHouseNumber: string): string {
  const trimmed = (rawHouseNumber || '').trim();
  if (!trimmed) return '';
  if (/^บ้าน\s*-/.test(trimmed)) return trimmed;
  const stripped = trimmed.replace(/^บ้านเลขที่\s*/, '').trim() || trimmed;
  return `บ้าน - ${stripped}`;
}

export function formatGrabOrderCode(rawInput: string): string {
  const cleaned = (rawInput || '').trim().replace(/^gf-/i, '').trim();
  if (!cleaned) return '';
  return `GF-${cleaned}`;
}

export function combineCustomerAddress(houseNumber: string, villageName: string): string {
  return [houseNumber.trim(), villageName.trim()].filter(Boolean).join('\n');
}

export function normalizeHouseNumberKey(rawHouseNumber: string): string {
  const cleaned = (rawHouseNumber || '')
    .trim()
    .toLowerCase()
    .replace(/^(?:บ้าน\s*-\s*|บ้านเลขที่\s*|เลขที่\s*|no\.?\s*|#\s*)/i, '')
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s*-\s*/g, '-')
    .trim();
  if (!cleaned) return '';
  const coreMatch = cleaned.match(/^(\d+(?:\/\d+)?(?:-\d+)?[a-zก-ฮ]*)/i);
  if (coreMatch && coreMatch[1]) {
    return coreMatch[1].toLowerCase();
  }
  return cleaned.replace(/\s+/g, '');
}

export function findDuplicateCustomersByHouseNumber(
  customers: CustomerDoc[],
  rawHouseNumber: string,
  ignoreCustomerId?: string | null
): CustomerDoc[] {
  const targetKey = normalizeHouseNumberKey(rawHouseNumber);
  if (!targetKey) return [];

  const matches: CustomerDoc[] = [];
  for (const c of customers) {
    if (ignoreCustomerId && c.id === ignoreCustomerId) continue;
    const { houseNumber } = splitCustomerAddress(c);
    const cKey = normalizeHouseNumberKey(houseNumber || c.address || '');
    if (cKey && cKey === targetKey) {
      matches.push(c);
    }
  }
  return matches;
}

/**
 * Exact house-number lookup used by the Delivery Address search box:
 * shows ONLY customer card(s) belonging to the requested house number so staff can
 * verify whether this specific house number is already saved (or get a clear not-found alert).
 */
export function findCustomersByExactHouseSearch(
  customers: CustomerDoc[],
  rawQuery: string
): CustomerDoc[] {
  const trimmed = (rawQuery || '').trim();
  if (!trimmed) return [];

  const targetKey = normalizeHouseNumberKey(trimmed);
  if (!targetKey) return [];

  const stripPrefixCompact = (s: string) =>
    s
      .trim()
      .toLowerCase()
      .replace(/^(?:บ้าน\s*-\s*|บ้านเลขที่\s*|เลขที่\s*|no\.?\s*|#\s*)/i, '')
      .replace(/\s+/g, '');

  const queryCompact = stripPrefixCompact(trimmed);
  const querySuffix = queryCompact.startsWith(targetKey)
    ? queryCompact.slice(targetKey.length)
    : '';

  return customers.filter((c) => {
    const { houseNumber, villageName } = splitCustomerAddress(c);
    const custHouseRaw = houseNumber || c.address || '';
    const custKey = normalizeHouseNumberKey(custHouseRaw);
    if (!custKey || custKey !== targetKey) return false;

    if (querySuffix) {
      const custFullCompact = stripPrefixCompact(`${custHouseRaw} ${villageName || ''}`);
      return custFullCompact.includes(querySuffix);
    }
    return true;
  });
}

export interface DuplicateCustomerMatch {
  customer: CustomerDoc;
  reasons: ('house' | 'phone' | 'name')[];
}

export function findDuplicateCustomers(
  customers: CustomerDoc[],
  candidate: { houseNumber?: string; phone?: string; name?: string },
  ignoreCustomerId?: string | null
): DuplicateCustomerMatch[] {
  const candHouse = normalizeHouseNumberKey(candidate.houseNumber || '');
  const candPhone = normalizePhoneDigits(candidate.phone || '');
  const candName = (candidate.name || '').replace(/\s+/g, '').toLowerCase();

  const matches: DuplicateCustomerMatch[] = [];
  for (const c of customers) {
    if (ignoreCustomerId && c.id === ignoreCustomerId) continue;
    const reasons: ('house' | 'phone' | 'name')[] = [];
    const { houseNumber } = splitCustomerAddress(c);
    const cHouse = normalizeHouseNumberKey(houseNumber || c.address || '');
    const cPhone = normalizePhoneDigits(c.phone || '');
    const cName = (c.name || '').replace(/\s+/g, '').toLowerCase();

    if (candHouse && cHouse && candHouse === cHouse) reasons.push('house');
    if (candPhone.length >= 6 && cPhone && candPhone === cPhone) reasons.push('phone');
    if (candName && cName && candName === cName) reasons.push('name');

    if (reasons.length > 0) {
      matches.push({ customer: c, reasons });
    }
  }
  return matches;
}

function escapeCsvCell(val: unknown): string {
  const s = val == null ? '' : String(val);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildDeliveryCustomersJsonBackup(customers: CustomerDoc[]): string {
  const payload = {
    app: 'Delivery Address Printer',
    version: 1,
    exportedAt: new Date().toISOString(),
    count: customers.length,
    customers: customers.map((c) => {
      const split = splitCustomerAddress(c);
      return {
        id: c.id,
        houseNumber: split.houseNumber,
        villageName: split.villageName,
        name: c.name || '',
        address: c.address || combineCustomerAddress(split.houseNumber, split.villageName),
        phone: c.phone || '',
        note: c.notes || '',
        printCount: Number(c.printCount) || 0,
        lastPrintedAt: c.lastPrintedAt ?? null,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
      };
    }),
  };
  return JSON.stringify(payload, null, 2);
}

export function buildDeliveryCustomersCsvBackup(customers: CustomerDoc[]): string {
  const headers = [
    'id',
    'houseNumber',
    'villageName',
    'name',
    'address',
    'phone',
    'note',
    'printCount',
    'lastPrintedAt',
    'createdAt',
    'updatedAt',
  ];
  const rows = customers.map((c) => {
    const split = splitCustomerAddress(c);
    const lastPrintedIso =
      typeof c.lastPrintedAt === 'number'
        ? new Date(c.lastPrintedAt).toISOString()
        : c.lastPrintedAt || '';
    return [
      escapeCsvCell(c.id),
      escapeCsvCell(split.houseNumber),
      escapeCsvCell(split.villageName),
      escapeCsvCell(c.name || ''),
      escapeCsvCell(c.address || combineCustomerAddress(split.houseNumber, split.villageName)),
      escapeCsvCell(c.phone || ''),
      escapeCsvCell(c.notes || ''),
      escapeCsvCell(Number(c.printCount) || 0),
      escapeCsvCell(lastPrintedIso),
      escapeCsvCell(c.createdAt || ''),
      escapeCsvCell(c.updatedAt || ''),
    ].join(',');
  });
  return '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
}

function parseCsvMatrix(raw: string): string[][] {
  const text = raw.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

function toIsoStringSafe(value: unknown, fallbackIso: string): string {
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value);
    if (!Number.isNaN(ms)) return new Date(ms).toISOString();
    const num = Number(value);
    if (Number.isFinite(num) && num > 0) return new Date(num).toISOString();
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return new Date(value).toISOString();
  }
  return fallbackIso;
}

export interface ParsedBackupResult {
  customers: CustomerDoc[];
  invalidRows: number;
  totalInFile: number;
}

function normalizeImportedRecord(raw: Record<string, unknown>, idx: number): CustomerDoc | null {
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const houseNumber = typeof raw.houseNumber === 'string' ? raw.houseNumber.trim() : '';
  const villageName = typeof raw.villageName === 'string' ? raw.villageName.trim() : '';
  const rawAddress = typeof raw.address === 'string' ? raw.address.trim() : '';
  const address = rawAddress || combineCustomerAddress(houseNumber, villageName);
  if (!address && !name) return null;

  const split = splitCustomerAddress({
    houseNumber: houseNumber || undefined,
    villageName: villageName || undefined,
    address,
  });

  const nowIso = new Date().toISOString();
  const rawId = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
  const id = rawId || `cust_imp_${Date.now()}_${idx}`;
  const phone = typeof raw.phone === 'string' ? raw.phone.trim() : '';
  const notesVal =
    typeof raw.notes === 'string'
      ? raw.notes.trim()
      : typeof raw.note === 'string'
      ? raw.note.trim()
      : '';
  const printCountRaw = Number(raw.printCount);
  const printCount = Number.isFinite(printCountRaw) && printCountRaw >= 0 ? Math.floor(printCountRaw) : 0;
  let lastPrintedAt: string | null = null;
  if (raw.lastPrintedAt !== null && raw.lastPrintedAt !== undefined && raw.lastPrintedAt !== '') {
    lastPrintedAt = toIsoStringSafe(raw.lastPrintedAt, nowIso);
  }

  return {
    id,
    name: name || split.houseNumber || address,
    phone,
    address: address || combineCustomerAddress(split.houseNumber, split.villageName),
    ...(split.houseNumber ? { houseNumber: split.houseNumber } : {}),
    ...(split.villageName ? { villageName: split.villageName } : {}),
    ...(notesVal ? { notes: notesVal } : {}),
    printCount,
    ...(lastPrintedAt ? { lastPrintedAt } : {}),
    createdAt: toIsoStringSafe(raw.createdAt, nowIso),
    updatedAt: toIsoStringSafe(raw.updatedAt, nowIso),
    version: typeof raw.version === 'number' && raw.version > 0 ? raw.version : 1,
  };
}

export function parseDeliveryCustomersBackup(
  fileText: string,
  fileName: string = ''
): ParsedBackupResult {
  const cleaned = fileText.replace(/^\uFEFF/, '').trim();
  const lowerName = fileName.toLowerCase();

  if (lowerName.endsWith('.json') || cleaned.startsWith('{') || cleaned.startsWith('[')) {
    const parsed = JSON.parse(cleaned) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { customers?: unknown }).customers)
      ? ((parsed as { customers: unknown[] }).customers)
      : null;
    if (!list) throw new Error('INVALID_BACKUP_FORMAT');

    const customers: CustomerDoc[] = [];
    let invalidRows = 0;
    list.forEach((row, idx) => {
      if (row && typeof row === 'object') {
        const norm = normalizeImportedRecord(row as Record<string, unknown>, idx);
        if (norm) customers.push(norm);
        else invalidRows++;
      } else {
        invalidRows++;
      }
    });
    return { customers, invalidRows, totalInFile: list.length };
  }

  const matrix = parseCsvMatrix(fileText);
  if (matrix.length < 2) throw new Error('INVALID_BACKUP_FORMAT');
  const headers = matrix[0].map((h) => h.trim().toLowerCase());
  const findCol = (keys: string[]) => {
    const exactIdx = headers.findIndex((h) => keys.some((k) => h === k));
    if (exactIdx !== -1) return exactIdx;
    return headers.findIndex((h) => keys.some((k) => h.includes(k)));
  };

  const colId = findCol(['id']);
  const colHouse = findCol(['housenumber', 'บ้านเลขที่']);
  const colVillage = findCol(['villagename', 'หมู่บ้าน', 'โครงการ']);
  const colName = findCol(['name', 'ชื่อ']);
  const colAddr = findCol(['address', 'ที่อยู่']);
  const colPhone = findCol(['phone', 'tel', 'เบอร์']);
  const colNote = findCol(['notes', 'note', 'หมายเหตุ']);
  const colPrintCount = findCol(['printcount', 'จำนวนพิมพ์']);
  const colLastPrinted = findCol(['lastprintedat']);
  const colCreated = findCol(['createdat']);
  const colUpdated = findCol(['updatedat']);

  if (colAddr === -1 && colHouse === -1 && colName === -1) {
    throw new Error('INVALID_BACKUP_FORMAT');
  }

  const customers: CustomerDoc[] = [];
  let invalidRows = 0;
  for (let r = 1; r < matrix.length; r++) {
    const row = matrix[r];
    const norm = normalizeImportedRecord(
      {
        id: colId >= 0 ? row[colId] : undefined,
        houseNumber: colHouse >= 0 ? row[colHouse] : '',
        villageName: colVillage >= 0 ? row[colVillage] : '',
        name: colName >= 0 ? row[colName] : '',
        address: colAddr >= 0 ? row[colAddr] : '',
        phone: colPhone >= 0 ? row[colPhone] : '',
        notes: colNote >= 0 ? row[colNote] : '',
        printCount: colPrintCount >= 0 ? row[colPrintCount] : 0,
        lastPrintedAt: colLastPrinted >= 0 ? row[colLastPrinted] : null,
        createdAt: colCreated >= 0 ? row[colCreated] : undefined,
        updatedAt: colUpdated >= 0 ? row[colUpdated] : undefined,
      },
      r
    );
    if (norm) customers.push(norm);
    else invalidRows++;
  }

  return { customers, invalidRows, totalInFile: matrix.length - 1 };
}

export function buildSampleDeliveryCustomers(nowIso: string = new Date().toISOString()): CustomerDoc[] {
  const baseTs = Date.now();
  return [
    {
      id: `cust_sample_${baseTs}_1`,
      houseNumber: '128/45 ซอย 7',
      villageName: 'เฟส 2 (หลังสีครีม รั้วขาว)',
      name: 'พี่ฝน บ้านหลังมุม',
      address: '128/45 ซอย 7\nเฟส 2 (หลังสีครีม รั้วขาว)',
      phone: '081-452-8891',
      notes: 'แขวนหน้าประตูรั้วได้เลย ไม่ต้องกดกริ่ง',
      printCount: 14,
      lastPrintedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    },
    {
      id: `cust_sample_${baseTs}_2`,
      houseNumber: '89/112 ซอย 14',
      villageName: 'โครงการ 1 ตรงข้ามสวน',
      name: 'คุณสมชาย (ช่างแอร์)',
      address: '89/112 ซอย 14\nโครงการ 1 ตรงข้ามสวน',
      phone: '089-773-1204',
      notes: 'โทรก่อนถึง 5 นาที',
      printCount: 9,
      lastPrintedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    },
    {
      id: `cust_sample_${baseTs}_3`,
      houseNumber: '305/18 ซอยหลัก 2',
      villageName: 'เฟส 3 ใกล้ป้อมยามท้ายหมู่บ้าน',
      name: 'น้องมายด์ ตึก C',
      address: '305/18 ซอยหลัก 2\nเฟส 3 ใกล้ป้อมยามท้ายหมู่บ้าน',
      phone: '095-331-6740',
      notes: 'ฝากป้อมยามหน้าซอยได้ถ้าไม่อยู่',
      printCount: 6,
      lastPrintedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    },
    {
      id: `cust_sample_${baseTs}_4`,
      houseNumber: '54/9 ซอย 3',
      villageName: 'เฟส 1 ห้องแถวติดร้านขายยา',
      name: 'เจ๊หน่อย ร้านเสริมสวย',
      address: '54/9 ซอย 3\nเฟส 1 ห้องแถวติดร้านขายยา',
      phone: '086-908-4412',
      notes: '',
      printCount: 22,
      lastPrintedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    },
    {
      id: `cust_sample_${baseTs}_5`,
      houseNumber: '211/67 ซอย 19',
      villageName: 'เฟส 4 ซอยตันหลังที่ 3 ขวามือ',
      name: 'คุณเอก บ้านแฝด',
      address: '211/67 ซอย 19\nเฟส 4 ซอยตันหลังที่ 3 ขวามือ',
      phone: '092-514-9033',
      notes: 'ระวังสุนัขหน้าบ้าน ให้เรียกหน้าประตู',
      printCount: 3,
      lastPrintedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    },
  ];
}
