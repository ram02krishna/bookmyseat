'use client';

import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Calendar } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { formatINR } from '@/lib/format';
import { ModernSelect } from '@/components/modern-select';

interface Analytics {
  range: { days: number; from: string; to: string };
  totals: { tickets: number; revenueCents: number };
  salesOverTime: Array<{ date: string; tickets: number; revenueCents: number }>;
  revenueByTier: Array<{ tier: string; tickets: number; revenueCents: number }>;
}

interface Bar {
  from: string;
  to: string;
  tickets: number;
  revenueCents: number;
}

const RANGES = [
  { days: 7, label: 'Last 7 days' },
  { days: 30, label: 'Last 30 days' },
  { days: 90, label: 'Last 90 days' },
  { days: 365, label: 'Last year' },
];

const TIER_BAR: Record<string, string> = {
  VIP: 'bg-accent',
  PREMIUM: 'bg-accent/60',
  STANDARD: 'bg-accent/30',
};

// a year of daily bars is too thin to read, so long ranges are added up per week
function makeBars(series: Analytics['salesOverTime'], days: number): Bar[] {
  const size = days > 90 ? 7 : 1;
  const bars: Bar[] = [];
  for (let i = 0; i < series.length; i += size) {
    const chunk = series.slice(i, i + size);
    bars.push({
      from: chunk[0]!.date,
      to: chunk[chunk.length - 1]!.date,
      tickets: chunk.reduce((sum, d) => sum + d.tickets, 0),
      revenueCents: chunk.reduce((sum, d) => sum + d.revenueCents, 0),
    });
  }
  return bars;
}

// '2026-12-02' -> '2 Dec'
function shortDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

function barLabel(bar: Bar): string {
  return bar.from === bar.to ? shortDate(bar.from) : `${shortDate(bar.from)} to ${shortDate(bar.to)}`;
}

const WIDTH = 720;
const HEIGHT = 220;
const PAD = { left: 6, right: 6, top: 18, bottom: 24 };

function SalesChart({ bars, metric }: { bars: Bar[]; metric: 'revenue' | 'tickets' }) {
  const [hover, setHover] = useState<number | null>(null);

  const valueOf = (b: Bar) => (metric === 'revenue' ? b.revenueCents : b.tickets);
  const max = Math.max(1, ...bars.map(valueOf));
  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const slot = plotW / bars.length;
  const barW = Math.max(1, slot * 0.7);

  const maxLabel = metric === 'revenue' ? `₹${Math.round(max / 100).toLocaleString('en-IN')}` : `${max} tickets`;
  const active = hover !== null ? bars[hover] : null;

  return (
    <div>
      <p className="mb-2 h-5 text-sm tabular-nums text-ink-2" aria-live="polite">
        {active ? (
          <>
            <span className="font-medium text-ink">{barLabel(active)}</span>
            {' · '}
            {formatINR(active.revenueCents)}
            {' · '}
            {active.tickets} ticket{active.tickets === 1 ? '' : 's'}
          </>
        ) : (
          <span className="text-ink-3">Hover or tap a bar for details</span>
        )}
      </p>

      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="h-auto w-full"
        role="img"
        aria-label={`Bar chart of ${metric === 'revenue' ? 'revenue' : 'tickets sold'} over time`}
      >
        {/* guide lines at the top, middle and bottom of the plot */}
        {[0, 0.5, 1].map((f) => (
          <line
            key={f}
            x1={PAD.left}
            x2={WIDTH - PAD.right}
            y1={PAD.top + plotH * f}
            y2={PAD.top + plotH * f}
            stroke="currentColor"
            className="text-line"
            strokeWidth={1}
          />
        ))}
        <text x={PAD.left + 2} y={PAD.top - 5} fontSize={10} fill="currentColor" className="text-ink-3">
          {maxLabel}
        </text>

        {bars.map((bar, i) => {
          const h = (valueOf(bar) / max) * plotH;
          const x = PAD.left + i * slot + (slot - barW) / 2;
          return (
            <g key={bar.from}>
              <rect
                x={x}
                y={PAD.top + plotH - h}
                width={barW}
                height={Math.max(h, valueOf(bar) > 0 ? 1.5 : 0)}
                rx={Math.min(2, barW / 2)}
                fill="currentColor"
                className={hover === i ? 'text-accent-hover' : 'text-accent'}
                opacity={hover === null || hover === i ? 1 : 0.55}
              />
              {/* wide invisible area so thin bars are easy to hover or tap */}
              <rect
                x={PAD.left + i * slot}
                y={PAD.top}
                width={slot}
                height={plotH}
                fill="transparent"
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onClick={() => setHover(i)}
              >
                <title>{`${barLabel(bar)}: ${formatINR(bar.revenueCents)}, ${bar.tickets} tickets`}</title>
              </rect>
            </g>
          );
        })}

        <text x={PAD.left} y={HEIGHT - 6} fontSize={10} fill="currentColor" className="text-ink-3">
          {shortDate(bars[0]!.from)}
        </text>
        <text x={WIDTH - PAD.right} y={HEIGHT - 6} fontSize={10} textAnchor="end" fill="currentColor" className="text-ink-3">
          {shortDate(bars[bars.length - 1]!.to)}
        </text>
      </svg>
    </div>
  );
}

export function SalesAnalytics({ events }: { events: Array<{ id: string; title: string }> }) {
  const [days, setDays] = useState(30);
  const [eventId, setEventId] = useState('');
  const [metric, setMetric] = useState<'revenue' | 'tickets'>('revenue');

  const { data, isLoading, isError, refetch } = useQuery<Analytics>({
    queryKey: ['organizer', 'analytics', days, eventId],
    queryFn: () => apiFetch(`/api/organizer/analytics?days=${days}${eventId ? `&eventId=${eventId}` : ''}`),
    placeholderData: keepPreviousData,
  });

  const bars = data ? makeBars(data.salesOverTime, data.range.days) : [];
  const tierTotal = data?.revenueByTier.reduce((sum, t) => sum + t.revenueCents, 0) ?? 0;

  return (
    <section className="space-y-4" aria-labelledby="analytics-heading">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="analytics-heading" className="font-display text-xl sm:text-2xl font-semibold">
            Sales analytics
          </h2>
          <p className="text-sm text-ink-2">Tickets and revenue by the day they were bought (India time).</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ModernSelect
            value={eventId}
            onChange={setEventId}
            ariaLabel="Event"
            compact
            align="right"
            className="min-w-[160px] max-w-[240px]"
            options={[
              { value: '', label: 'All events' },
              ...events.map((ev) => ({ value: ev.id, label: ev.title })),
            ]}
          />
          <ModernSelect
            value={String(days)}
            onChange={(v) => setDays(Number(v))}
            ariaLabel="Time range"
            compact
            align="right"
            icon={<Calendar className="h-3.5 w-3.5" />}
            options={RANGES.map((r) => ({ value: String(r.days), label: r.label }))}
          />
        </div>
      </div>

      {isLoading ? (
        <div className="skeleton h-72" aria-busy="true" />
      ) : isError || !data ? (
        <div className="card space-y-3 p-8 text-center">
          <p className="font-display text-lg font-semibold">We couldn’t load the analytics</p>
          <button type="button" onClick={() => refetch()} className="btn btn-secondary btn-sm">
            Try again
          </button>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
          <div className="card space-y-4 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex gap-6">
                <div>
                  <p className="eyebrow">Revenue</p>
                  <p className="text-xl font-semibold tabular-nums">{formatINR(data.totals.revenueCents)}</p>
                </div>
                <div>
                  <p className="eyebrow">Tickets</p>
                  <p className="text-xl font-semibold tabular-nums">{data.totals.tickets}</p>
                </div>
              </div>
              <div className="inline-flex rounded-lg border border-line p-0.5 text-xs font-medium" role="group" aria-label="Chart shows">
                {(['revenue', 'tickets'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMetric(m)}
                    aria-pressed={metric === m}
                    className={`rounded-md px-3 py-1 capitalize ${metric === m ? 'bg-accent text-accent-fg' : 'text-ink-2 hover:text-ink'}`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            {data.totals.tickets === 0 ? (
              <p className="py-12 text-center text-sm text-ink-3">No tickets were sold in this period.</p>
            ) : (
              <SalesChart bars={bars} metric={metric} />
            )}
            {data.range.days > 90 && data.totals.tickets > 0 && (
              <p className="text-xs text-ink-3">Each bar is one week.</p>
            )}
          </div>

          <div className="card space-y-4 p-4 sm:p-5">
            <h3 className="font-display text-base font-semibold">Revenue by tier</h3>
            <ul className="space-y-4">
              {data.revenueByTier.map((t) => {
                const share = tierTotal > 0 ? Math.round((t.revenueCents / tierTotal) * 100) : 0;
                return (
                  <li key={t.tier} className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="font-medium capitalize">{t.tier.toLowerCase()}</span>
                      <span className="tabular-nums">{formatINR(t.revenueCents)}</span>
                    </div>
                    <div
                      className="h-2 overflow-hidden rounded-full bg-line"
                      role="img"
                      aria-label={`${share}% of revenue`}
                    >
                      <div className={`h-full ${TIER_BAR[t.tier] ?? 'bg-accent/40'}`} style={{ width: `${share}%` }} />
                    </div>
                    <p className="text-xs tabular-nums text-ink-3">
                      {t.tickets} ticket{t.tickets === 1 ? '' : 's'} · {share}% of revenue
                    </p>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
