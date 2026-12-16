/** IATA air waybill: 3-digit prefix + 8-digit serial. Check digit is mod-7 of the first 7 serial digits. */

export const AWB_MAX = 10;

export type AwbParse =
  | { ok: true; raw: string; normalized: string }
  | { ok: false; raw: string; msg: string };

const DIGITS_ONLY = /^\d+$/;

export function parseAwb(raw: string): AwbParse {
  const cleaned = String(raw).replace(/[\s\-\u2010-\u2015]/g, '');
  if (!cleaned) return { ok: false, raw, msg: 'empty' };
  if (!DIGITS_ONLY.test(cleaned)) {
    return { ok: false, raw, msg: 'An AWB contains digits only (3-digit airline prefix + 8 digits).' };
  }
  if (cleaned.length !== 11) {
    return { ok: false, raw, msg: 'An AWB has 11 digits: 3-digit airline prefix + 8 digits.' };
  }
  const prefix = cleaned.slice(0, 3);
  const serial = cleaned.slice(3);
  const expected = parseInt(serial.slice(0, 7), 10) % 7;
  if (parseInt(serial[7], 10) !== expected) {
    return {
      ok: false,
      raw,
      msg: "The check digit doesn't match (mod-7). Please re-check the number.",
    };
  }
  return { ok: true, raw, normalized: `${prefix}-${serial}` };
}

export function splitAwbs(text: string): string[] {
  return String(text)
    .split(/[,\n;\r]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export type PreparedAwbs = { ok: true; awbs: string[] } | { ok: false; error: string };

/** Client-side gate. Invalid input must not reach the API. */
export function prepareAwbQuery(text: string): PreparedAwbs {
  const parts = splitAwbs(text);
  if (!parts.length) {
    return { ok: false, error: 'Please enter an AWB number, e.g. 217-1130 0004.' };
  }
  if (parts.length > AWB_MAX) {
    return { ok: false, error: `You can track up to ${AWB_MAX} AWBs at a time.` };
  }
  const parsed = parts.map(parseAwb);
  const bad = parsed.filter((p) => !p.ok);
  if (bad.length) {
    const list = bad
      .map((b) => `“${b.raw}”${b.msg && b.msg !== 'empty' ? ` – ${b.msg}` : ''}`)
      .join('  ');
    const lead = bad.length > 1 ? 'Please check these AWB numbers: ' : 'Please check this AWB number: ';
    return { ok: false, error: lead + list };
  }
  const awbs = [...new Set(parsed.filter((p) => p.ok).map((p) => p.normalized))];
  return { ok: true, awbs };
}
