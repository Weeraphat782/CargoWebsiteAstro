'use client';

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { prepareAwbQuery } from '@/lib/awb';
import {
  badgeTone,
  displayPlace,
  formatEventTime,
  historyDetail,
  lastUpdatedLabel,
  lookupAwb,
  onwardNote,
  piecesWeightLines,
  placeSubtitle,
  planePercent,
  rateLimitMessage,
  stepState,
  type AwbFound,
  type AwbLookup,
} from '@/lib/awb-tracking';
import './AwbTracker.css';

const SAMPLES = [
  { label: '217-11300004', value: '217-11300004' },
  { label: '2 AWBs', value: '217-11300004, 217-11508766' },
];

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface Props {
  /** True only when PUBLIC_AWB_TRACKING_DEMO is "true" or "1" at build time. */
  demo?: boolean;
  apiBase?: string;
}

export default function AwbTracker({ demo = false, apiBase }: Props) {
  const titleId = useId();
  const errorId = useId();
  const hintId = useId();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const booted = useRef(false);

  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<AwbLookup[]>([]);
  const [tab, setTab] = useState(0);
  const [mounted, setMounted] = useState(false);

  const flashAndFocus = useCallback(() => {
    const root = rootRef.current;
    inputRef.current?.focus({ preventScroll: true });
    if (!root) return;
    root.classList.remove('is-flash');
    void root.offsetWidth;
    root.classList.add('is-flash');
  }, []);

  const run = useCallback(
    async (raw: string) => {
      const prepared = prepareAwbQuery(raw);
      if (!prepared.ok) {
        setQuery(raw);
        setError(prepared.error);
        inputRef.current?.focus();
        return;
      }
      setError(null);
      setQuery(prepared.awbs.join(', '));
      setBusy(true);
      try {
        const next = await Promise.all(
          prepared.awbs.map((awb) => lookupAwb(awb, { demo, apiBase })),
        );
        setResults(next);
        setTab(0);
        returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setOpen(true);
        const url = new URL(window.location.href);
        url.searchParams.delete('awb');
        url.searchParams.set('awb', prepared.awbs.join(','));
        history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      } finally {
        setBusy(false);
      }
    },
    [apiBase, demo],
  );

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [query]);

  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    const params = new URLSearchParams(window.location.search);
    const raw = params.getAll('awb').filter(Boolean).join(',');
    if (raw.trim()) {
      setQuery(raw);
      void run(raw);
      return;
    }
    if (window.location.hash === '#track-awb') flashAndFocus();
  }, [flashAndFocus, run]);

  useEffect(() => {
    function onFocus() {
      rootRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      flashAndFocus();
    }
    window.addEventListener('omgexp:track-focus', onFocus);
    return () => window.removeEventListener('omgexp:track-focus', onFocus);
  }, [flashAndFocus]);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previous = returnFocus.current;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const hidden: HTMLElement[] = [];
    document.querySelectorAll('body > *').forEach((node) => {
      if (!(node instanceof HTMLElement)) return;
      if (node === dialog || node.contains(dialog)) return;
      if (node.getAttribute('aria-hidden') === 'true') return;
      node.setAttribute('aria-hidden', 'true');
      node.setAttribute('data-awb-inert', '1');
      hidden.push(node);
    });

    closeRef.current?.focus();

    function focusable() {
      return [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) => !el.closest('[hidden]') && el.getAttribute('aria-hidden') !== 'true',
      );
    }

    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialog.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      hidden.forEach((el) => {
        if (el.getAttribute('data-awb-inert') === '1') {
          el.removeAttribute('aria-hidden');
          el.removeAttribute('data-awb-inert');
        }
      });
      previous?.focus({ preventScroll: true });
    };
  }, [open]);

  function close() {
    setOpen(false);
  }

  function onTabKey(event: KeyboardEvent<HTMLDivElement>) {
    if (results.length < 2) return;
    const order = [...results.map((_, index) => index), -1];
    const at = order.indexOf(tab);
    let next = tab;
    if (event.key === 'ArrowRight') next = order[(at + 1) % order.length];
    else if (event.key === 'ArrowLeft') next = order[(at - 1 + order.length) % order.length];
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = -1;
    else return;
    event.preventDefault();
    setTab(next);
    const id = next === -1 ? 'awb-tab-all' : `awb-tab-${next}`;
    requestAnimationFrame(() => document.getElementById(id)?.focus());
  }

  const showTabs = results.length > 1;
  const visible = tab === -1 ? results : results.slice(tab, tab + 1);

  return (
    <div className="awb-tracker" id="track-awb" ref={rootRef}>
      <div className="awb-tracker-head">
        <h2 id={titleId}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
            <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
            <path d="m3.3 7 8.7 5 8.7-5M12 22V12" />
          </svg>
          Track Your AWB
        </h2>
        <span className="awb-tracker-fmt">Air Waybill · e.g. 217-11300004</span>
      </div>

      <form
        className={error ? 'awb-form is-invalid' : 'awb-form'}
        method="get"
        action="/#track-awb"
        noValidate
        aria-labelledby={titleId}
        aria-busy={busy}
        onSubmit={(event) => {
          event.preventDefault();
          void run(query);
        }}
      >
        <div className="awb-input-wrap">
          <svg className="awb-mag" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <label htmlFor="awb-input" className="awb-sr">
            Air Waybill number(s)
          </label>
          <textarea
            id="awb-input"
            ref={inputRef}
            className="awb-input"
            rows={1}
            placeholder="Enter AWB number(s), e.g. 217-1130 0004"
            autoComplete="off"
            spellCheck={false}
            inputMode="text"
            aria-describedby={error ? `${hintId} ${errorId}` : hintId}
            aria-invalid={error ? true : false}
            name="awb"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                void run(query);
              }
            }}
          />
        </div>
        <button type="submit" className="awb-track-btn" disabled={busy}>
          {busy ? 'Tracking…' : 'Track'}
          {!busy && (
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden="true">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          )}
        </button>
      </form>

      {error && (
        <p className="awb-error" id={errorId} role="alert">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <path d="M12 8v4M12 16h.01" />
          </svg>
          <span>{error}</span>
        </p>
      )}

      <div className="awb-foot" id={hintId}>
        <span className="awb-lbl">Separate multiple AWBs with commas. Try:</span>
        {SAMPLES.map((sample) => (
          <button
            key={sample.label}
            type="button"
            className="awb-chip"
            onClick={() => {
              setQuery(sample.value);
              void run(sample.value);
            }}
          >
            {sample.label}
          </button>
        ))}
      </div>

      <p className="awb-sync-hint">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 6v6l4 2" />
        </svg>
        <span>Status is synced from airline systems once a day, so the latest movement may take up to 24 hours to appear.</span>
      </p>

      {mounted && open &&
        createPortal(
          <div
            className="awb-modal-backdrop"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) close();
            }}
          >
            <div
              className="awb-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="awb-result-title"
              ref={dialogRef}
            >
              <div className="awb-modal-head">
                <h2 id="awb-result-title">
                  AWB Tracking Result
                  {demo && (
                    <span className="awb-demo-badge" title="Sample data for design review">
                      Demo data
                    </span>
                  )}
                </h2>
                <button
                  type="button"
                  className="awb-modal-close"
                  ref={closeRef}
                  aria-label="Close tracking result"
                  onClick={close}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
              </div>
              <div className="awb-modal-body">
                {demo && (
                  <p className="awb-demo-note">
                    <b>Demo data:</b> these tracking results are sample data for design review. Live status will appear here once the tracking API is connected.
                  </p>
                )}
                {showTabs && (
                  <div className="awb-tabs" role="tablist" aria-label="Tracked AWBs" onKeyDown={onTabKey}>
                    {results.map((result, index) => (
                      <button
                        key={result.awb}
                        type="button"
                        className="awb-tab"
                        role="tab"
                        id={`awb-tab-${index}`}
                        aria-selected={tab === index}
                        aria-controls="awb-tabpanel"
                        tabIndex={tab === index ? 0 : -1}
                        onClick={() => setTab(index)}
                      >
                        {result.awb}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="awb-tab"
                      role="tab"
                      id="awb-tab-all"
                      aria-selected={tab === -1}
                      aria-controls="awb-tabpanel"
                      tabIndex={tab === -1 ? 0 : -1}
                      onClick={() => setTab(-1)}
                    >
                      Show all
                    </button>
                  </div>
                )}
                <div
                  role={showTabs ? 'tabpanel' : undefined}
                  id={showTabs ? 'awb-tabpanel' : undefined}
                  aria-labelledby={showTabs ? (tab === -1 ? 'awb-tab-all' : `awb-tab-${tab}`) : undefined}
                >
                  <div style={{ display: 'grid', gap: 18 }}>
                    {visible.map((result) => (
                      <ResultCard key={`${result.kind}-${result.awb}`} result={result} />
                    ))}
                  </div>
                </div>
              </div>
              <div className="awb-modal-foot">
                <span>
                  Questions about a shipment? <a href="/contact">Contact our logistics team</a>
                </span>
                <span>Times shown in local time of each event location.</span>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

function ResultCard({ result }: { result: AwbLookup }) {
  if (result.kind !== 'found') return <LookupNotice result={result} />;
  return <FoundCard data={result.data} />;
}

function LookupNotice({ result }: { result: Exclude<AwbLookup, { kind: 'found' }> }) {
  const copy =
    result.kind === 'not_found'
      ? {
          pill: 'Not found yet',
          pillClass: 'is-missing',
          body: result.message || "We don't have a status for this air waybill yet.",
          hint: /sync|24 hour/i.test(result.message)
            ? ''
            : 'New bookings may appear after the next daily sync from the airline.',
        }
      : result.kind === 'invalid'
        ? {
            pill: 'Check number',
            pillClass: 'is-problem',
            body: 'This air waybill number was rejected. Check the 11 digits and try again.',
            hint: '',
          }
        : result.kind === 'rate_limited'
          ? {
              pill: 'Please wait',
              pillClass: 'is-problem',
              body: rateLimitMessage(result.retryAfter, result.message),
              hint: '',
            }
          : {
              pill: 'Unavailable',
              pillClass: 'is-problem',
              body: 'Tracking is temporarily unavailable. Please try again in a few minutes.',
              hint: '',
            };

  return (
    <article className="awb-card" aria-label={`Tracking details for AWB ${result.awb}`}>
      <div className="awb-top">
        <div className="awb-no">
          {result.awb}
          <small>Air Waybill</small>
        </div>
        <span className={`awb-pill ${copy.pillClass}`}>{copy.pill}</span>
      </div>
      <div className="awb-missing">
        <p>{copy.body}</p>
        {copy.hint && <p className="awb-hint">{copy.hint}</p>}
        <p>
          <a href="/contact">Contact our logistics team</a>
        </p>
      </div>
    </article>
  );
}

function FoundCard({ data }: { data: AwbFound }) {
  const tone = badgeTone(data.status, data.status_label);
  const note = onwardNote(data.destination, data.final_destination);
  const cargo = piecesWeightLines(data);
  const percent = planePercent(data.milestones);
  const destSubtitle = placeSubtitle(data.destination);

  return (
    <article className="awb-card" aria-label={`Tracking details for AWB ${data.awb}`}>
      <div className="awb-top">
        <div className="awb-no">
          {data.awb}
          <small>Air Waybill</small>
        </div>
        <div className="awb-status">
          <span className={tone === 'delivered' ? 'awb-pill' : tone === 'attention' ? 'awb-pill is-attention' : 'awb-pill is-transit'}>
            {data.status_label}
          </span>
          <span className="awb-updated">{lastUpdatedLabel(data.last_synced_at)}</span>
        </div>
      </div>

      <div className="awb-route">
        <div className="awb-apt">
          <b>{data.origin?.code || '—'}</b>
          <span>{placeSubtitle(data.origin)}</span>
        </div>
        <div className="awb-line">
          <span className="awb-plane" style={{ ['--p' as string]: `${percent}%` }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z" />
            </svg>
          </span>
          {data.flight && <span className="awb-fl">{data.flight}</span>}
        </div>
        <div className="awb-apt is-end">
          <b>{data.destination?.code || '—'}</b>
          <span>
            {destSubtitle}
            {note ? `${destSubtitle ? ' · ' : ''}${note}` : ''}
          </span>
        </div>
      </div>

      <p className="awb-sync-note">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 6v6l4 2" />
        </svg>
        <span>Status is synced from airline systems once a day, so the latest movement may take up to 24 hours to appear.</span>
      </p>

      {data.milestones.length > 0 && (
        <ol className="awb-timeline" aria-label="Shipment progress" style={{ ['--awb-steps' as string]: data.milestones.length }}>
          {data.milestones.map((step, index) => {
            const state = stepState(data.milestones, index);
            const when = formatEventTime(step.time, step.location_code);
            const where = when ? displayPlace(step.location_name, step.location_code) : '';
            return (
              <li key={step.key} className={state === 'pending' ? 'is-pending' : `is-${state}`} aria-current={state === 'current' ? 'step' : undefined}>
                <div className="awb-node">
                  {state === 'done' && (
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" aria-hidden="true">
                      <path d="m5 12 5 5L20 7" />
                    </svg>
                  )}
                </div>
                <div className="awb-step-label">{step.label}</div>
                <div className="awb-step-detail">
                  {when ? (
                    <>
                      {when}
                      {where && (
                        <>
                          <br />
                          {where}
                        </>
                      )}
                    </>
                  ) : state === 'skipped' ? (
                    'Not yet'
                  ) : (
                    'Pending'
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}

      <dl className="awb-facts">
        <div>
          <dt>Origin</dt>
          <dd>{displayPlace(data.origin?.name, data.origin?.code) || '—'}</dd>
        </div>
        <div>
          <dt>Destination</dt>
          <dd>{displayPlace(data.destination?.name, data.destination?.code) || '—'}</dd>
        </div>
        <div>
          <dt>Flight</dt>
          <dd>{data.flight || '—'}</dd>
        </div>
        <div>
          <dt>Pieces / Weight</dt>
          <dd>
            {cargo.pieces || '—'}
            {cargo.weight && (
              <>
                <br />
                {cargo.weight}
              </>
            )}
          </dd>
        </div>
      </dl>

      <div className="awb-history">
        <h3>Shipment history</h3>
        {data.history.length === 0 ? (
          <p className="awb-hint" style={{ margin: 0, color: 'var(--muted)', fontSize: '13.5px' }}>
            No movements recorded yet.
          </p>
        ) : (
          <ol>
            {data.history.map((event, index) => (
              <HistoryRow key={`${event.time}-${event.event_label}-${index}`} event={event} />
            ))}
          </ol>
        )}
      </div>
    </article>
  );
}

function HistoryRow({ event }: { event: { time: string | null; event_label: string; location_code: string | null; location_name: string | null; flight: string | null } }) {
  const detail = historyDetail(event);
  const label = event.event_label;
  const extra = detail.startsWith(label) ? detail.slice(label.length) : '';
  return (
    <li>
      <time>{formatEventTime(event.time) || '—'}</time>
      <span>
        <b>{label}</b>
        {extra}
      </span>
    </li>
  );
}
