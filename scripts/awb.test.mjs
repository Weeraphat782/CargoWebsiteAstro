#!/usr/bin/env node
/** Assert-based self-check for AWB validation and the public tracking contract. */
import assert from 'node:assert/strict';
import { parseAwb, prepareAwbQuery } from '../src/lib/awb.ts';
import {
  awbStatusUrl,
  badgeTone,
  classifyAwbResponse,
  demoLookup,
  displayPlace,
  formatEventTime,
  formatSyncedBangkok,
  historyDetail,
  isReceivedStep,
  lastUpdatedLabel,
  lookupAwb,
  normalizeFound,
  onwardNote,
  piecesWeightLines,
  planePercent,
  rateLimitMessage,
  stepState,
} from '../src/lib/awb-tracking.ts';

const delivered = '000-00000000';
const second = '000-00000103';

assert.equal(parseAwb(delivered).ok, true);
assert.equal(parseAwb(delivered).normalized, delivered);
assert.equal(parseAwb('000-0000 0000').normalized, delivered);
assert.equal(parseAwb('000 00000000').normalized, delivered);
assert.equal(parseAwb(second).ok, true);

const badCheck = parseAwb('000-00000001');
assert.equal(badCheck.ok, false);
assert.match(badCheck.msg, /check digit/i);

assert.equal(parseAwb('000-0000000A').ok, false);
assert.equal(parseAwb('000-0000000').ok, false);
assert.equal(parseAwb('').ok, false);

{
  const seven = '1234567';
  const check = String(parseInt(seven, 10) % 7);
  const parsed = parseAwb(`020-${seven}${check}`);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.normalized, `020-${seven}${check}`);
}

{
  const empty = prepareAwbQuery('  ');
  assert.equal(empty.ok, false);
  const tooMany = prepareAwbQuery(Array.from({ length: 11 }, () => delivered).join(','));
  assert.equal(tooMany.ok, false);
  assert.match(tooMany.error, /10/);
  const mixed = prepareAwbQuery(`${delivered}, 000-00000001`);
  assert.equal(mixed.ok, false);
  assert.match(mixed.error, /000-00000001/);
  const ok = prepareAwbQuery(`${delivered}, ${delivered}, ${second}`);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.awbs, [delivered, second]);
}

assert.equal(
  awbStatusUrl(delivered, 'https://cargo.omgexp.com/'),
  `https://cargo.omgexp.com/api/public/awb-status?awb=${delivered}`,
);

{
  const found = classifyAwbResponse(delivered, 200, {
    found: true,
    awb: delivered,
    status: 'delivered',
    status_label: 'Delivered',
    origin: { code: 'BKK', name: 'Bangkok' },
    destination: { code: 'ZRH', name: 'Zurich' },
    final_destination: { code: 'PRG', name: 'Prague' },
    flight: 'TG970',
    pieces: null,
    pieces_text: '72 cartons / 5 pallets',
    weight_kg: 746,
    milestones: [
      { key: 'booked', label: 'Booked', done: true, time: '2026-12-02T11:20:00', location_code: 'BKK', location_name: 'Bangkok' },
      { key: 'received', label: 'Received at BKK', done: false, time: null, location_code: null, location_name: null },
    ],
    history: [
      { time: '2026-12-11T14:05:00', event_label: 'Received at BKK', location_code: 'BKK', location_name: 'Bangkok', flight: null },
      { time: '2026-12-02T11:20:00', event_label: 'Booked', location_code: 'BKK', location_name: 'Bangkok', flight: null },
    ],
    last_synced_at: '2026-12-16T02:00:00+07:00',
  });
  assert.equal(found.kind, 'found');
  assert.equal(found.data.flight, 'TG970');
  assert.equal(found.data.shipper_name, null);
  assert.equal(found.data.consignee_name, null);
  assert.equal(found.data.omg_ref, null);
  assert.equal(found.data.pieces, null);
  assert.deepEqual(found.data.milestones.map((step) => step.key), ['booked']);
  assert.deepEqual(found.data.history.map((event) => event.event_label), ['Booked']);
  assert.equal(formatEventTime(found.data.milestones[0].time), '02 Dec 2026, 11:20');
  assert.equal(formatSyncedBangkok(found.data.last_synced_at), '16 Dec 2026 02:00 (Bangkok time)');
  assert.equal(onwardNote(found.data.destination, found.data.final_destination), 'Onward to Prague (PRG)');
  assert.deepEqual(piecesWeightLines(found.data), { pieces: '72 cartons / 5 pallets', weight: '746 kg gross' });
  assert.equal(stepState(found.data.milestones, 0), 'done');
  assert.equal(planePercent(found.data.milestones), 10);
}

{
  const sparse = normalizeFound(
    {
      found: true,
      awb: delivered,
      status: 'booked',
      status_label: 'Booked',
      origin: null,
      destination: null,
      final_destination: null,
      flight: null,
      pieces: null,
      pieces_text: null,
      weight_kg: null,
      milestones: null,
      history: null,
      last_synced_at: null,
    },
    delivered,
  );
  assert.equal(sparse.origin, null);
  assert.equal(sparse.shipper_name, null);
  assert.equal(sparse.consignee_name, null);
  assert.equal(sparse.omg_ref, null);
  assert.deepEqual(sparse.milestones, []);
  assert.deepEqual(piecesWeightLines(sparse), { pieces: '—', weight: '' });
  assert.equal(onwardNote(sparse.destination, sparse.final_destination), null);
}

{
  const named = normalizeFound(
    {
      found: true,
      awb: delivered,
      status: 'delivered',
      shipper_name: '  Example Shipper Ltd  ',
      consignee_name: '',
      omg_ref: 'OMG000001',
    },
    delivered,
  );
  assert.equal(named.shipper_name, 'Example Shipper Ltd');
  assert.equal(named.consignee_name, null);
  assert.equal(named.omg_ref, 'OMG000001');
}

assert.equal(classifyAwbResponse(delivered, 404, { found: false, awb: delivered, message: 'Missing' }).kind, 'not_found');
assert.equal(classifyAwbResponse(delivered, 400, { error: 'invalid_awb' }).kind, 'invalid');
{
  const limited = classifyAwbResponse(
    delivered,
    429,
    { error: 'rate_limited', message: 'Too many tracking requests. Try again in a minute.' },
    '45',
  );
  assert.equal(limited.kind, 'rate_limited');
  assert.equal(limited.retryAfter, 45);
  assert.match(rateLimitMessage(limited.retryAfter, limited.message), /45 seconds/);
}
assert.equal(classifyAwbResponse(delivered, 500, null).kind, 'error');
assert.equal(classifyAwbResponse(delivered, 503, { error: 'unavailable' }).kind, 'error');
assert.equal(classifyAwbResponse(delivered, 200, { found: false, message: 'Not yet' }).kind, 'not_found');

{
  const live = normalizeFound(
    {
      found: true,
      awb: delivered,
      status: 'departed',
      status_label: 'In transit',
      origin: { code: 'BKK', name: null },
      destination: { code: 'ZRH', name: null },
      final_destination: { code: 'PRG', name: null },
      flight: 'TG970',
      pieces: 77,
      pieces_text: '72 cartons / 5 pallets',
      weight_kg: 1000,
      milestones: [
        { key: 'booked', label: 'Booked', done: true, time: '2026-12-14T02:00:00.000Z', location_code: 'BKK', location_name: null },
        { key: 'received', label: 'Received', done: false, time: null, location_code: 'BKK', location_name: null },
        { key: 'departed', label: 'Departed', done: true, time: '2026-12-14T18:00:00.000Z', location_code: 'BKK', location_name: null },
        { key: 'arrived', label: 'Arrived', done: false, time: null, location_code: 'ZRH', location_name: null },
        { key: 'delivered', label: 'Delivered', done: false, time: null, location_code: 'ZRH', location_name: null },
      ],
      history: [
        { time: '2026-12-15T01:00:00.000Z', event_label: 'In transit', location_code: null, location_name: null, flight: null },
      ],
      last_synced_at: '2026-12-15T01:00:00.000Z',
    },
    delivered,
  );
  assert.equal(displayPlace(live.origin.name, live.origin.code), 'Bangkok (BKK)');
  assert.equal(displayPlace(live.destination.name, live.destination.code), 'Zurich (ZRH)');
  assert.equal(onwardNote(live.destination, live.final_destination), 'Onward to Prague (PRG)');
  assert.deepEqual(
    live.milestones.map((step) => step.key),
    ['booked', 'departed', 'arrived', 'delivered'],
  );
  assert.equal(live.milestones.some((step) => isReceivedStep(step.key, step.label)), false);
  assert.equal(stepState(live.milestones, 0), 'done');
  assert.equal(stepState(live.milestones, 1), 'done');
  assert.equal(stepState(live.milestones, 2), 'current');
  assert.equal(stepState(live.milestones, 3), 'pending');
  assert.equal(formatEventTime(live.milestones[1].time, 'BKK'), '15 Dec 2026, 01:00');
  assert.equal(historyDetail(live.history[0]), 'In transit');
  assert.equal(formatEventTime(live.history[0].time), '15 Dec 2026, 08:00');
  assert.equal(badgeTone(live.status, live.status_label), 'transit');
  assert.equal(badgeTone('departed', 'Exception'), 'attention');
  assert.equal(badgeTone('delivered', 'Delivered'), 'delivered');
  assert.equal(lastUpdatedLabel(null), 'Last updated: Not yet synced');
  assert.equal(formatSyncedBangkok(live.last_synced_at), '15 Dec 2026 08:00 (Bangkok time)');
}

{
  const demo = demoLookup(delivered);
  assert.equal(demo.kind, 'found');
  assert.equal(demo.data.status, 'delivered');
  assert.equal(demo.data.shipper_name, 'Example Shipper Ltd');
  assert.equal(demo.data.consignee_name, 'Example Consignee GmbH');
  assert.equal(demo.data.omg_ref, 'OMG000001');
  assert.equal(demo.data.history[0].event_label, 'Delivered');
  assert.equal(demo.data.milestones.some((step) => isReceivedStep(step.key, step.label)), false);
  assert.equal(demo.data.history.some((event) => isReceivedStep(null, event.event_label)), false);
  assert.equal(demo.data.milestones.length, 4);
  assert.equal(demoLookup('000-00000070').kind, 'not_found');
}

{
  let calls = 0;
  const fetchImpl = async (url) => {
    calls += 1;
    assert.match(String(url), /api\/public\/awb-status\?awb=000-00000000/);
    return new Response(JSON.stringify({ found: false, awb: delivered, message: 'No shipment found for this AWB yet.' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  };
  const missed = await lookupAwb(delivered, { demo: false, apiBase: 'https://cargo.omgexp.com', fetchImpl });
  assert.equal(missed.kind, 'not_found');
  assert.equal(calls, 1);

  calls = 0;
  const offline = await lookupAwb(delivered, {
    demo: false,
    fetchImpl: async () => {
      calls += 1;
      throw new Error('network');
    },
  });
  assert.equal(offline.kind, 'error');
  assert.equal(calls, 1);

  const sample = await lookupAwb(delivered, { demo: true, delayMs: 0, fetchImpl });
  assert.equal(sample.kind, 'found');
  assert.equal(calls, 1, 'demo mode must not call the API');
}

console.log('awb tests ok');
