/** Public cargo AWB status. One GET per AWB. Demo mode never runs unless the caller opts in. */

export interface AwbPlace {
  code: string;
  name: string;
}

export interface AwbMilestone {
  key: string;
  label: string;
  done: boolean;
  time: string | null;
  location_code: string | null;
  location_name: string | null;
}

export interface AwbHistoryEvent {
  time: string | null;
  event_label: string;
  location_code: string | null;
  location_name: string | null;
  flight: string | null;
}

export interface AwbFound {
  found: true;
  awb: string;
  status: string;
  status_label: string;
  origin: AwbPlace | null;
  destination: AwbPlace | null;
  final_destination: AwbPlace | null;
  flight: string | null;
  pieces: number | null;
  pieces_text: string | null;
  weight_kg: number | null;
  shipper_name: string | null;
  consignee_name: string | null;
  omg_ref: string | null;
  milestones: AwbMilestone[];
  history: AwbHistoryEvent[];
  last_synced_at: string | null;
}

export type AwbLookup =
  | { kind: 'found'; awb: string; data: AwbFound }
  | { kind: 'not_found'; awb: string; message: string }
  | { kind: 'invalid'; awb: string }
  | { kind: 'rate_limited'; awb: string; retryAfter: number | null; message: string }
  | { kind: 'error'; awb: string };

export const DEFAULT_CARGO_API_BASE = 'https://cargo.omgexp.com';

export function cargoApiBase(raw?: string | null): string {
  const value = (raw ?? DEFAULT_CARGO_API_BASE).trim() || DEFAULT_CARGO_API_BASE;
  return value.replace(/\/$/, '');
}

export function awbStatusUrl(awb: string, base?: string | null): string {
  const url = new URL('/api/public/awb-status', `${cargoApiBase(base)}/`);
  url.searchParams.set('awb', awb);
  return url.toString();
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function place(value: unknown): AwbPlace | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const code = str(row.code) ?? '';
  const name = str(row.name) ?? '';
  if (!code && !name) return null;
  return { code, name };
}

/** Received is inferred, not an airline milestone. Drop it even when the API still sends it. */
export function isReceivedStep(key: string | null | undefined, label: string | null | undefined): boolean {
  if ((key ?? '').toLowerCase() === 'received') return true;
  return /^received\b/i.test(label ?? '');
}

function milestones(value: unknown): AwbMilestone[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item, index) => {
    const row = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    const key = str(row.key) ?? `step-${index}`;
    const label = str(row.label) ?? 'Update';
    if (isReceivedStep(key, label)) return [];
    return [
      {
        key,
        label,
        done: row.done === true,
        time: str(row.time),
        location_code: str(row.location_code),
        location_name: str(row.location_name),
      },
    ];
  });
}

function history(value: unknown): AwbHistoryEvent[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const row = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    const event_label = str(row.event_label) ?? 'Update';
    if (isReceivedStep(str(row.key), event_label)) return [];
    return [
      {
        time: str(row.time),
        event_label,
        location_code: str(row.location_code),
        location_name: str(row.location_name),
        flight: str(row.flight),
      },
    ];
  });
}

export function normalizeFound(body: unknown, fallbackAwb: string): AwbFound | null {
  if (!body || typeof body !== 'object') return null;
  const row = body as Record<string, unknown>;
  const status = str(row.status) ?? '';
  const statusLabel = str(row.status_label) ?? (status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Status');
  return {
    found: true,
    awb: str(row.awb) ?? fallbackAwb,
    status,
    status_label: statusLabel,
    origin: place(row.origin),
    destination: place(row.destination),
    final_destination: place(row.final_destination),
    flight: str(row.flight),
    pieces: num(row.pieces),
    pieces_text: str(row.pieces_text),
    weight_kg: num(row.weight_kg),
    shipper_name: str(row.shipper_name),
    consignee_name: str(row.consignee_name),
    omg_ref: str(row.omg_ref),
    milestones: milestones(row.milestones),
    history: history(row.history),
    last_synced_at: str(row.last_synced_at),
  };
}

function bodyMessage(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  return str((body as Record<string, unknown>).message) ?? '';
}

/** Retry-After is seconds on this API. An HTTP-date is accepted too. */
export function parseRetryAfter(header: string | null | undefined): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const when = Date.parse(header);
  if (Number.isNaN(when)) return null;
  return Math.max(0, Math.ceil((when - Date.now()) / 1000));
}

export function rateLimitMessage(retryAfter: number | null, apiMessage: string): string {
  if (retryAfter != null && retryAfter > 0) {
    const unit = retryAfter === 1 ? 'second' : 'seconds';
    return `Too many tracking requests. Please try again in ${retryAfter} ${unit}.`;
  }
  return apiMessage || 'Too many tracking requests. Please wait a moment and try again.';
}

export function classifyAwbResponse(
  awb: string,
  status: number,
  body: unknown,
  retryAfterHeader?: string | null,
): AwbLookup {
  if (status === 404) return { kind: 'not_found', awb, message: bodyMessage(body) };
  if (status === 400) return { kind: 'invalid', awb };
  if (status === 429) {
    return {
      kind: 'rate_limited',
      awb,
      retryAfter: parseRetryAfter(retryAfterHeader),
      message: bodyMessage(body),
    };
  }
  if (status !== 200) return { kind: 'error', awb };
  if (!body || typeof body !== 'object') return { kind: 'error', awb };
  const row = body as Record<string, unknown>;
  if (row.found === false) {
    return { kind: 'not_found', awb, message: str(row.message) ?? '' };
  }
  const data = normalizeFound(body, awb);
  if (!data) return { kind: 'error', awb };
  return { kind: 'found', awb, data };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Common airports on this network. The API often sends a code with name: null. */
const AIRPORT_CITIES: Record<string, string> = {
  BKK: 'Bangkok',
  ZRH: 'Zurich',
  PRG: 'Prague',
  FRA: 'Frankfurt',
  MUC: 'Munich',
  DOH: 'Doha',
  MEL: 'Melbourne',
  SYD: 'Sydney',
  AKL: 'Auckland',
  WAW: 'Warsaw',
  SKP: 'Skopje',
  LIS: 'Lisbon',
  DXB: 'Dubai',
};

const AIRPORT_ZONES: Record<string, string> = {
  BKK: 'Asia/Bangkok',
  ZRH: 'Europe/Zurich',
  PRG: 'Europe/Prague',
  FRA: 'Europe/Berlin',
  MUC: 'Europe/Berlin',
  DOH: 'Asia/Qatar',
  MEL: 'Australia/Melbourne',
  SYD: 'Australia/Sydney',
  AKL: 'Pacific/Auckland',
  WAW: 'Europe/Warsaw',
  SKP: 'Europe/Skopje',
  LIS: 'Europe/Lisbon',
  DXB: 'Asia/Dubai',
};

function cityForCode(code: string | null | undefined): string {
  if (!code) return '';
  return AIRPORT_CITIES[code.toUpperCase()] ?? '';
}

/** Stored label wins. Otherwise "Bangkok (BKK)", or the bare code when it is not in the map. */
export function displayPlace(name: string | null | undefined, code: string | null | undefined): string {
  const label = name?.trim() || cityForCode(code);
  if (label && code) return `${label} (${code})`;
  return label || code || '';
}

/** Line under the big IATA code. */
export function placeSubtitle(place: AwbPlace | null): string {
  if (!place) return '';
  return place.name || cityForCode(place.code);
}

/**
 * Zoned timestamps are shown in the event airport's local time.
 * History rows have no station, so those fall back to Asia/Bangkok (the sync clock).
 * A clock with no zone, or an already-written label, is left as-is.
 */
export function formatEventTime(value: string | null, locationCode?: string | null): string {
  if (!value) return '';
  const zoned = /(?:Z|[+-]\d{2}:\d{2})$/.test(value);
  if (!zoned) {
    const iso = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(value);
    if (!iso) return value;
    return `${iso[3]} ${MONTHS[Number(iso[2]) - 1]} ${iso[1]}, ${iso[4]}:${iso[5]}`;
  }
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return value;
  const zone = (locationCode && AIRPORT_ZONES[locationCode.toUpperCase()]) || 'Asia/Bangkok';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(dt);
}

export function formatSyncedBangkok(iso: string | null): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  const formatted = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(dt);
  return `${formatted.replace(',', '')} (Bangkok time)`;
}

export function lastUpdatedLabel(iso: string | null): string {
  const formatted = formatSyncedBangkok(iso);
  return formatted ? `Last updated: ${formatted}` : 'Last updated: Not yet synced';
}

export function onwardNote(destination: AwbPlace | null, finalDestination: AwbPlace | null): string | null {
  if (!finalDestination) return null;
  if (destination?.code && finalDestination.code && destination.code === finalDestination.code) return null;
  const label = displayPlace(finalDestination.name, finalDestination.code);
  if (!label) return null;
  return `Onward to ${label}`;
}

export type BadgeTone = 'delivered' | 'attention' | 'transit';

/** Badge text is always status_label. Exception is amber; only Delivered is green. */
export function badgeTone(status: string, statusLabel: string): BadgeTone {
  if (status === 'exception' || /exception/i.test(statusLabel)) return 'attention';
  if (status === 'delivered') return 'delivered';
  return 'transit';
}

/** History stations are null on the live API. Only append a place or flight when one was actually sent. */
export function historyDetail(event: AwbHistoryEvent): string {
  const where = displayPlace(event.location_name, event.location_code);
  const flight = event.flight && !event.event_label.includes(event.flight) ? event.flight : '';
  return [event.event_label, flight, where].filter(Boolean).join(' · ');
}

export function piecesWeightLines(data: AwbFound): { pieces: string; weight: string } {
  const pieces = data.pieces_text
    ? data.pieces_text
    : data.pieces != null
      ? `${data.pieces} ${data.pieces === 1 ? 'piece' : 'pieces'}`
      : '';
  const weight =
    data.weight_kg != null
      ? `${Number.isInteger(data.weight_kg) ? data.weight_kg : data.weight_kg} kg gross`
      : '';
  return {
    pieces: pieces || (weight ? '' : '—'),
    weight,
  };
}

export function planePercent(steps: AwbMilestone[]): number {
  if (!steps.length) return 10;
  const span = Math.max(steps.length - 1, 1);
  let last = -1;
  steps.forEach((step, index) => {
    if (step.done) last = index;
  });
  if (last < 0) return 8;
  return 10 + (last / span) * 80;
}

export function stepState(steps: AwbMilestone[], index: number): 'done' | 'skipped' | 'current' | 'pending' {
  if (steps[index]?.done) return 'done';
  const laterDone = steps.slice(index + 1).some((step) => step.done);
  if (laterDone) return 'skipped';
  const firstOpen = steps.findIndex((step, i) => !step.done && !steps.slice(i + 1).some((later) => later.done));
  return index === firstOpen ? 'current' : 'pending';
}

function demoShipment(partial: {
  awb: string;
  weight_kg: number;
  booked: string;
  delivered: string;
  shipper_name: string;
  consignee_name: string;
  omg_ref: string;
}): AwbFound {
  return {
    found: true,
    awb: partial.awb,
    status: 'delivered',
    status_label: 'Delivered',
    origin: { code: 'BKK', name: 'Bangkok' },
    destination: { code: 'ZRH', name: 'Zurich' },
    final_destination: { code: 'PRG', name: 'Prague' },
    flight: 'TG970',
    pieces: 72,
    pieces_text: '72 cartons / 5 pallets',
    weight_kg: partial.weight_kg,
    shipper_name: partial.shipper_name,
    consignee_name: partial.consignee_name,
    omg_ref: partial.omg_ref,
    milestones: [
      { key: 'booked', label: 'Booked', done: true, time: partial.booked, location_code: 'BKK', location_name: 'Bangkok' },
      { key: 'departed', label: 'Departed', done: true, time: '14 Dec 2026, 23:55', location_code: 'BKK', location_name: 'Bangkok' },
      { key: 'arrived', label: 'Arrived', done: true, time: '15 Dec 2026, 06:40', location_code: 'ZRH', location_name: 'Zurich' },
      { key: 'delivered', label: 'Delivered', done: true, time: partial.delivered, location_code: 'ZRH', location_name: 'Zurich' },
    ],
    history: [
      { time: partial.delivered, event_label: 'Delivered', location_code: 'ZRH', location_name: 'Zurich', flight: null },
      { time: '15 Dec 2026, 06:40', event_label: 'Arrived', location_code: 'ZRH', location_name: 'Zurich', flight: null },
      { time: '14 Dec 2026, 23:55', event_label: 'Departed on TG970', location_code: 'BKK', location_name: 'Bangkok', flight: 'TG970' },
      { time: partial.booked, event_label: 'Booked', location_code: 'BKK', location_name: 'Bangkok', flight: null },
    ],
    last_synced_at: '2026-12-16T02:00:00+07:00',
  };
}

/** Sample rows for design review. Prefix 000 is not a carrier; unknown AWBs are "not found". */
const DEMO_SHIPMENTS: Record<string, AwbFound> = {
  '000-00000000': demoShipment({
    awb: '000-00000000',
    weight_kg: 746,
    booked: '02 Dec 2026, 11:20',
    delivered: '15 Dec 2026, 16:39',
    shipper_name: 'Example Shipper Ltd',
    consignee_name: 'Example Consignee GmbH',
    omg_ref: 'OMG000001',
  }),
  '000-00000103': demoShipment({
    awb: '000-00000103',
    weight_kg: 716,
    booked: '28 Nov 2026, 09:45',
    delivered: '15 Dec 2026, 16:41',
    shipper_name: 'Sample Export Co',
    consignee_name: 'Sample Import AG',
    omg_ref: 'OMG000002',
  }),
};

export function demoLookup(awb: string): AwbLookup {
  const row = DEMO_SHIPMENTS[awb];
  if (!row) {
    return {
      kind: 'not_found',
      awb,
      message: 'No shipment found for this AWB yet.',
    };
  }
  return { kind: 'found', awb, data: structuredClone(row) };
}

export interface LookupOptions {
  demo?: boolean;
  apiBase?: string | null;
  /** Test hook. Live UI uses the default pause only in demo mode. */
  delayMs?: number;
  fetchImpl?: typeof fetch;
}

export async function lookupAwb(awb: string, options: LookupOptions = {}): Promise<AwbLookup> {
  if (options.demo) {
    const wait = options.delayMs ?? 280;
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    return demoLookup(awb);
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(awbStatusUrl(awb, options.apiBase), {
      headers: { Accept: 'application/json' },
    });
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    return classifyAwbResponse(awb, response.status, body, response.headers.get('Retry-After'));
  } catch {
    return { kind: 'error', awb };
  }
}
