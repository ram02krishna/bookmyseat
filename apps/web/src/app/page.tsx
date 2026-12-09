'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Calendar, MapPin, RefreshCw, Search, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { formatINR } from '@/lib/format';
import { ActiveHoldBanner, ActiveHoldInfo } from '@/components/ActiveHoldBanner';
import { VenueBadge, VENUE_LABELS, normalizeVenueType, VenueTypeKey } from '@/components/venue-badge';

interface EventItem {
  id: string;
  title: string;
  description: string | null;
  location?: string | null;
  imageUrl?: string | null;
  startsAt: string;
  status: string;
  venue: { id: string; name: string; layout?: { type?: string } };
  totalSeats: number;
  availableSeats: number;
  minPrice?: number;
  shows?: Array<{ id: string; startsAt: string; pricing?: any }>;
}

const dayFmt = new Intl.DateTimeFormat('en-IN', { day: 'numeric' });
const monthFmt = new Intl.DateTimeFormat('en-IN', { month: 'short' });
const weekdayFmt = new Intl.DateTimeFormat('en-IN', { weekday: 'short' });
const timeFmt = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });

type DateFilterKey = 'ALL' | 'TODAY' | 'TOMORROW' | 'WEEKEND' | 'MONTH';

function extractCity(location?: string | null): string | null {
  if (!location) return null;
  const parts = location
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const clean = parts[parts.length - 1]!.replace(/\s+\d{5,6}$/, '').trim();
  return clean || null;
}

function startOfLocalDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function matchesDateFilter(event: EventItem, dateFilter: DateFilterKey, now: Date): boolean {
  if (dateFilter === 'ALL') return true;
  const dates = (event.shows && event.shows.length > 0 ? event.shows.map((s) => s.startsAt) : [event.startsAt])
    .map((d) => new Date(d))
    .filter((d) => !Number.isNaN(d.getTime()));

  const today = startOfLocalDay(now);
  const oneDay = 24 * 60 * 60 * 1000;

  if (dateFilter === 'TODAY') {
    return dates.some((d) => startOfLocalDay(d) === today);
  }
  if (dateFilter === 'TOMORROW') {
    return dates.some((d) => startOfLocalDay(d) === today + oneDay);
  }
  if (dateFilter === 'WEEKEND') {
    const dow = now.getDay(); // 0 = Sun, 6 = Sat
    const satStart = dow === 0 ? today - oneDay : today + (6 - dow) * oneDay;
    const sunStart = satStart + oneDay;
    const windowStart = Math.max(today, satStart);
    return dates.some((d) => {
      const day = startOfLocalDay(d);
      return day >= windowStart && day <= sunStart;
    });
  }
  // MONTH = next 30 days
  const cutoff = now.getTime() + 30 * oneDay;
  return dates.some((d) => d.getTime() >= now.getTime() && d.getTime() <= cutoff);
}

function EventRow({ event, onPrefetch }: { event: EventItem; onPrefetch: (id: string) => void }) {
  const date = new Date(event.startsAt);
  const [posterError, setPosterError] = useState(false);
  useEffect(() => {
    setPosterError(false);
  }, [event.imageUrl]);

  const soldOut = event.totalSeats > 0 && event.availableSeats === 0;
  const left = event.totalSeats > 0 ? event.availableSeats / event.totalSeats : 1;
  const fillingFast = !soldOut && left <= 0.2;
  const taken = event.totalSeats > 0 ? 1 - left : 0;
  const showPoster = Boolean(event.imageUrl) && !posterError;

  return (
    <li>
      <Link
        href={`/events/${event.id}`}
        onMouseEnter={() => onPrefetch(event.id)}
        onFocus={() => onPrefetch(event.id)}
        onTouchStart={() => onPrefetch(event.id)}
        className="group card flex overflow-hidden transition duration-200 hover:-translate-y-0.5 hover:border-line-strong hover:shadow-lift"
      >
        <div className="flex w-[72px] shrink-0 flex-col items-center justify-center border-r border-dashed border-line-strong bg-sunken/60 px-1 py-4 text-center sm:w-[104px] sm:px-2 sm:py-5">
          <span className="eyebrow text-[10px] sm:text-[11px]">{weekdayFmt.format(date)}</span>
          <span className="font-display text-[28px] font-bold leading-none tracking-tight sm:text-[42px]">
            {dayFmt.format(date)}
          </span>
          <span className="eyebrow mt-1 text-[10px] sm:text-[11px]">{monthFmt.format(date)}</span>
        </div>

        <div className="flex min-w-0 flex-1 flex-col justify-between gap-3 p-3.5 sm:flex-row sm:items-center sm:gap-5 sm:p-4 sm:pr-5">
          <div className="flex min-w-0 items-start gap-3 sm:contents">
            {showPoster && (
              <div className="relative aspect-[3/4] w-20 shrink-0 overflow-hidden rounded-xl border border-line-strong/80 bg-sunken shadow-card sm:w-28 md:w-32">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={event.imageUrl!}
                  alt=""
                  loading="lazy"
                  onError={() => setPosterError(true)}
                  className="h-full w-full object-cover object-center transition-transform duration-300 group-hover:scale-[1.03]"
                />
              </div>
            )}

            <div className="min-w-0 flex-1 overflow-hidden space-y-1.5 sm:space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <VenueBadge type={event.venue?.layout?.type} />
                {event.shows && event.shows.length > 1 && (
                  <span className="tag text-[10px] bg-accent-soft text-accent font-semibold">
                    {event.shows.length} shows
                  </span>
                )}
              </div>
              <h2 className="font-display text-[18px] sm:text-2xl font-bold leading-snug tracking-tight">
                {event.title}
              </h2>
              {event.description && (
                <p className="line-clamp-2 max-w-xl text-xs sm:text-sm text-ink-2">{event.description}</p>
              )}
              <p className="flex min-w-0 max-w-full flex-wrap items-center gap-x-3 gap-y-1 text-[12px] sm:text-[13px] text-ink-3">
                <span
                  className="inline-flex min-w-0 max-w-full items-center gap-1"
                  title={`${event.venue.name}${event.location ? ` · ${event.location}` : ''}`}
                >
                  <MapPin className="h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 truncate">
                    {event.venue.name}
                    {event.location ? ` · ${event.location}` : ''}
                  </span>
                </span>
                <span className="shrink-0">{timeFmt.format(date).toUpperCase()}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-2.5 border-t border-line/60 pt-3 sm:w-48 sm:shrink-0 sm:border-0 sm:pt-0 sm:items-end sm:justify-center sm:gap-3">
            <div className="flex items-baseline justify-between sm:block sm:text-right">
              {event.minPrice && event.minPrice > 0 ? (
                <div>
                  <p className="eyebrow sm:block">From</p>
                  <p className="text-lg sm:text-xl font-semibold tabular-nums">{formatINR(event.minPrice)}</p>
                </div>
              ) : (
                <p className="eyebrow">Pricing on selection</p>
              )}

              <span className="inline-flex items-center gap-1 text-xs font-semibold text-accent md:hidden">
                Pick seats <ArrowRight className="h-3.5 w-3.5" />
              </span>
            </div>

            <div className="w-full space-y-1 sm:max-w-none">
              <div className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden="true">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${fillingFast || soldOut ? 'bg-warn' : 'bg-accent'}`}
                  style={{ width: `${Math.round(taken * 100)}%` }}
                />
              </div>
              <p className={`text-[11px] sm:text-xs sm:text-right ${fillingFast ? 'font-medium text-warn' : 'text-ink-3'}`}>
                {soldOut
                  ? 'Sold out'
                  : fillingFast
                    ? `Selling fast · ${event.availableSeats} left`
                    : `${event.availableSeats} seats left`}
              </p>
            </div>
          </div>
        </div>

        <div className="hidden items-center pr-5 text-ink-3 transition group-hover:translate-x-0.5 group-hover:text-accent md:flex">
          <ArrowRight className="h-5 w-5" />
        </div>
      </Link>
    </li>
  );
}

export default function HomePage() {
  const queryClient = useQueryClient();
  const [venueFilter, setVenueFilter] = useState<'ALL' | VenueTypeKey>('ALL');
  const [search, setSearch] = useState('');
  const [cityFilter, setCityFilter] = useState('ALL');
  const [dateFilter, setDateFilter] = useState<DateFilterKey>('ALL');

  const { data, isLoading, isError, refetch, isFetching } = useQuery<{ events: EventItem[] }>({
    queryKey: ['events'],
    queryFn: () => apiFetch('/api/events'),
  });

  const { data: holdData, refetch: refetchHold } = useQuery<{ hold: ActiveHoldInfo | null }>({
    queryKey: ['active-hold'],
    queryFn: () => apiFetch('/api/events/active-hold'),
    refetchInterval: 15000,
  });

  const events = useMemo(() => data?.events ?? [], [data?.events]);

  // only show venue filters that actually have events
  const filters = useMemo(() => {
    const counts = new Map<VenueTypeKey, number>();
    for (const e of events) {
      const key = normalizeVenueType(e.venue?.layout?.type);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return Array.from(counts.entries());
  }, [events]);

  const cities = useMemo(() => {
    const set = new Set<string>();
    for (const e of events) {
      const city = extractCity(e.location);
      if (city) set.add(city);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [events]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const now = new Date();
    return events.filter((e) => {
      const venueKey = normalizeVenueType(e.venue?.layout?.type);
      if (venueFilter !== 'ALL' && venueKey !== venueFilter) return false;
      if (cityFilter !== 'ALL' && extractCity(e.location) !== cityFilter) return false;
      if (!matchesDateFilter(e, dateFilter, now)) return false;
      if (q) {
        const haystack = [e.title, e.description, e.venue?.name, e.location, VENUE_LABELS[venueKey]]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [events, venueFilter, cityFilter, dateFilter, search]);

  const hasActiveFilters = venueFilter !== 'ALL' || cityFilter !== 'ALL' || dateFilter !== 'ALL' || search.trim() !== '';

  function resetFilters() {
    setVenueFilter('ALL');
    setCityFilter('ALL');
    setDateFilter('ALL');
    setSearch('');
  }

  function prefetch(eventId: string) {
    queryClient.prefetchQuery({
      queryKey: ['events', eventId, 'seats', 'default'],
      queryFn: () => apiFetch(`/api/events/${eventId}/seats`),
      staleTime: 30000,
    });
  }

  return (
    <main className="page max-w-5xl space-y-6 sm:space-y-8 py-6 sm:py-14 pb-safe">
      {holdData?.hold && <ActiveHoldBanner hold={holdData.hold} onReleased={() => refetchHold()} />}

      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1.5 sm:space-y-2">
          <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-4xl md:text-5xl">
            Upcoming events
          </h1>
          <p className="max-w-md text-[13px] sm:text-[15px] text-ink-2 leading-relaxed">
            Choose your own seats from the live map. Seats you pick are held for five minutes while you check out.
          </p>
        </div>

        {filters.length > 1 && (
          <div
            className="no-scrollbar -mx-3.5 flex gap-1.5 overflow-x-auto px-3.5 pb-1 sm:mx-0 sm:flex-wrap sm:px-0 sm:pb-0"
            role="group"
            aria-label="Filter by venue type"
          >
            {[['ALL', 'All'] as const, ...filters.map(([k]) => [k, VENUE_LABELS[k]] as const)].map(
              ([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={venueFilter === value}
                  onClick={() => setVenueFilter(value as 'ALL' | VenueTypeKey)}
                  className={`shrink-0 rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors ${venueFilter === value
                    ? 'border-ink bg-ink text-bg'
                    : 'border-line-strong text-ink-2 hover:border-ink-3 hover:text-ink'
                    }`}
                >
                  {label}
                </button>
              ),
            )}
          </div>
        )}
      </header>

      {!isLoading && !isError && events.length > 0 && (
        <section aria-label="Search and filters" className="space-y-2.5">
          <div className="grid gap-2.5 sm:grid-cols-12">
            <div className="relative sm:col-span-6">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search movies, concerts, venues, cities..."
                aria-label="Search events"
                className="field pl-9 pr-8"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-ink-3 hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="relative sm:col-span-3">
              <MapPin
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3"
                aria-hidden="true"
              />
              <select
                value={cityFilter}
                onChange={(e) => setCityFilter(e.target.value)}
                aria-label="Filter by city"
                className="field pl-9"
              >
                <option value="ALL">All cities</option>
                {cities.map((city) => (
                  <option key={city} value={city}>
                    {city}
                  </option>
                ))}
              </select>
            </div>

            <div className="relative sm:col-span-3">
              <Calendar
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3"
                aria-hidden="true"
              />
              <select
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value as DateFilterKey)}
                aria-label="Filter by date"
                className="field pl-9"
              >
                <option value="ALL">Any date</option>
                <option value="TODAY">Today</option>
                <option value="TOMORROW">Tomorrow</option>
                <option value="WEEKEND">This weekend</option>
                <option value="MONTH">Next 30 days</option>
              </select>
            </div>
          </div>

          {hasActiveFilters && (
            <div className="flex items-center justify-between text-xs text-ink-3">
              <span>
                Showing <strong className="font-semibold text-ink">{visible.length}</strong> of {events.length}{' '}
                {events.length === 1 ? 'event' : 'events'}
              </span>
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
              >
                <X className="h-3.5 w-3.5" />
                Reset filters
              </button>
            </div>
          )}
        </section>
      )}

      {isLoading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading events">
          {[0, 1, 2].map((n) => (
            <div key={n} className="skeleton h-36" />
          ))}
        </div>
      ) : isError ? (
        <div className="card space-y-3 p-8 text-center">
          <p className="font-display text-xl font-semibold">We couldn’t load events</p>
          <p className="mx-auto max-w-sm text-sm text-ink-2">
            The server may still be starting up. Give it a moment and try again.
          </p>
          <button type="button" onClick={() => refetch()} disabled={isFetching} className="btn btn-secondary btn-sm">
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Try again
          </button>
        </div>
      ) : visible.length === 0 ? (
        <div className="card space-y-2 p-10 text-center">
          <p className="font-display text-xl font-semibold">
            {events.length === 0 ? 'Nothing scheduled yet' : 'No events match your filters'}
          </p>
          <p className="text-sm text-ink-2">
            {events.length === 0
              ? 'New events show up here as soon as they are published.'
              : 'Try clearing your search or choosing another city, date, or venue type.'}
          </p>
          {events.length > 0 && hasActiveFilters && (
            <button type="button" onClick={resetFilters} className="btn btn-secondary btn-sm mt-2">
              Show all events
            </button>
          )}
        </div>
      ) : (
        <ul className="space-y-3">
          {visible.map((event) => (
            <EventRow key={event.id} event={event} onPrefetch={prefetch} />
          ))}
        </ul>
      )}
    </main>
  );
}
