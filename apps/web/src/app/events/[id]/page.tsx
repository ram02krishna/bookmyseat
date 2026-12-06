'use client';

import { use, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Calendar, ExternalLink, MapPin, Play, RefreshCw, X } from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { formatEventDateTime } from '@/lib/format';
import { SeatMap, SeatData } from '@/components/seat-map/SeatMap';
import { CartPanel } from '@/components/seat-map/CartPanel';
import { CinemaShowSelector, ShowWithStats } from '@/components/CinemaShowSelector';
import { useCartStore } from '@/store/cartStore';
import { useEventSocket } from '@/hooks/useEventSocket';
import { VenueBadge } from '@/components/venue-badge';

interface EventPageProps {
  params: Promise<{ id: string }>;
}

interface SeatsResponse {
  eventId: string;
  showId?: string | null;
  show?: { id: string; startsAt: string; pricing?: any } | null;
  shows?: ShowWithStats[];
  event?: {
    id: string;
    title: string;
    description?: string;
    location?: string | null;
    trailerUrl?: string | null;
    startsAt: string;
    capacity?: number;
    category?: string | null;
  };
  venue: { id: string; name: string; layout: any };
  seats: SeatData[];
}

type TrailerSource =
  | { kind: 'iframe'; embedUrl: string; href: string }
  | { kind: 'video'; embedUrl: string; href: string }
  | { kind: 'link'; href: string };

function parseTrailerSource(raw?: string | null): TrailerSource | null {
  const trimmed = raw?.trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();

    if (host === 'youtu.be') {
      const id = parsed.pathname.slice(1).split('/')[0];
      if (id && /^[a-zA-Z0-9_-]{6,}$/.test(id)) {
        return { kind: 'iframe', embedUrl: `https://www.youtube.com/embed/${id}?autoplay=1&rel=0`, href: trimmed };
      }
    }

    if (
      host === 'youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtube-nocookie.com' ||
      host === 'www.youtube-nocookie.com'
    ) {
      let id = parsed.searchParams.get('v');
      if (!id) {
        const parts = parsed.pathname.split('/').filter(Boolean);
        if (parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live') {
          id = parts[1] ?? null;
        }
      }
      if (id && /^[a-zA-Z0-9_-]{6,}$/.test(id)) {
        return { kind: 'iframe', embedUrl: `https://www.youtube.com/embed/${id}?autoplay=1&rel=0`, href: trimmed };
      }
    }

    if (host === 'vimeo.com' || host === 'www.vimeo.com' || host === 'player.vimeo.com') {
      const parts = parsed.pathname.split('/').filter(Boolean);
      const id = host === 'player.vimeo.com' && parts[0] === 'video' ? parts[1] : parts[0];
      if (id && /^\d+$/.test(id)) {
        return { kind: 'iframe', embedUrl: `https://player.vimeo.com/video/${id}?autoplay=1`, href: trimmed };
      }
    }

    if (/\.(mp4|webm|ogg)$/i.test(parsed.pathname)) {
      return { kind: 'video', embedUrl: trimmed, href: trimmed };
    }

    return { kind: 'link', href: trimmed };
  } catch {
    return null;
  }
}

export default function EventSeatMapPage({ params }: EventPageProps) {
  const { id: eventId } = use(params);
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialShowId = searchParams.get('showId');

  const [activeShowId, setActiveShowId] = useState<string | null>(initialShowId);
  const [trailerOpen, setTrailerOpen] = useState(false);

  useEventSocket(eventId, activeShowId);

  const {
    eventId: cartEventId,
    showId: cartShowId,
    heldSeatIds,
    restoreHold,
    clearHold,
    setEventId,
    setShowId,
  } = useCartStore();

  useEffect(() => {
    setEventId(eventId);
  }, [eventId, setEventId]);

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery<SeatsResponse>({
    queryKey: ['events', eventId, 'seats', activeShowId || 'default'],
    queryFn: () => apiFetch(`/api/events/${eventId}/seats${activeShowId ? `?showId=${activeShowId}` : ''}`),
    staleTime: 10000,
  });

  const trailer = useMemo(() => parseTrailerSource(data?.event?.trailerUrl), [data?.event?.trailerUrl]);

  useEffect(() => {
    if (!trailerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTrailerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [trailerOpen]);

  // Sync activeShowId from response if server assigned default show
  useEffect(() => {
    if (data?.showId && !activeShowId) {
      setActiveShowId(data.showId);
      setShowId(data.showId, data.show?.startsAt || null);
    }
  }, [data?.showId, data?.show?.startsAt, activeShowId, setShowId]);

  // Mirror the server's view of *our* holds into the cart (covers reloads and other tabs)
  useEffect(() => {
    if (!data?.seats || isFetching) return;

    const now = Date.now();
    const mine = data.seats.filter(
      (s) => s.status === 'HELD' && s.isHeldByMe && s.holdExpiresAt && new Date(s.holdExpiresAt).getTime() > now,
    );

    if (mine.length > 0) {
      const earliest = mine.reduce((min, s) => (s.holdExpiresAt! < min ? s.holdExpiresAt! : min), mine[0]!.holdExpiresAt!);
      restoreHold(
        eventId,
        mine.map((s) => ({
          id: s.id,
          seatId: s.seatId,
          section: s.section,
          row: s.row,
          number: s.number,
          tier: s.tier,
          price: s.price,
        })),
        earliest,
        activeShowId || data.showId || undefined,
        data.show?.startsAt,
      );
    } else if (cartEventId === eventId && heldSeatIds.length > 0 && (!cartShowId || cartShowId === activeShowId)) {
      // We think we hold seats but the server disagrees (expired, or released elsewhere)
      clearHold();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.seats, isFetching, eventId, activeShowId]);

  if (isLoading) {
    return (
      <main className="page max-w-7xl space-y-5 py-8" aria-busy="true">
        <div className="skeleton h-24" />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="skeleton h-[520px]" />
          <div className="skeleton hidden h-64 lg:block" />
        </div>
      </main>
    );
  }

  if (isError || !data) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <main className="page max-w-md space-y-4 py-24 text-center">
        <h1 className="font-display text-2xl font-semibold">
          {notFound ? 'We can’t find that event' : 'Couldn’t load the seat map'}
        </h1>
        <p className="text-sm text-ink-2">
          {notFound ? 'It may have been deleted or the link is out of date.' : 'Check your connection and try again.'}
        </p>
        <div className="flex justify-center gap-2">
          {!notFound && (
            <button type="button" onClick={() => refetch()} className="btn btn-secondary btn-sm">
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          )}
          <Link href="/" className="btn btn-primary btn-sm">
            All events
          </Link>
        </div>
      </main>
    );
  }

  const { venue, seats, event, show, shows } = data;
  const availableCount = seats.filter((s) => s.status === 'AVAILABLE').length;
  const currentStartsAt = show?.startsAt || event?.startsAt;
  const started = currentStartsAt ? new Date(currentStartsAt).getTime() < Date.now() : false;
  const hasMultipleShows = shows && shows.length > 0;

  const trailerTrigger = (label: string) => {
    if (!trailer) return null;
    if (trailer.kind === 'link') {
      return (
        <a href={trailer.href} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">
          <Play className="h-3.5 w-3.5 text-accent" />
          {label}
        </a>
      );
    }
    return (
      <button type="button" onClick={() => setTrailerOpen(true)} className="btn btn-secondary btn-sm">
        <Play className="h-3.5 w-3.5 text-accent" />
        {label}
      </button>
    );
  };

  return (
    <main className="page max-w-7xl space-y-5 sm:space-y-6 py-5 pb-cart-mobile sm:py-8 lg:pb-8">
      <header className="space-y-2.5 sm:space-y-3">
        <div className="flex items-center justify-between gap-2">
          <Link href="/" className="inline-flex items-center gap-1.5 text-[13px] text-ink-3 transition-colors hover:text-ink">
            <ArrowLeft className="h-3.5 w-3.5" />
            All events
          </Link>
          <div className="flex items-center gap-2 sm:hidden">
            {trailerTrigger('Trailer')}
            <button type="button" onClick={() => refetch()} disabled={isFetching} className="btn btn-secondary btn-sm">
              <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
          <div className="space-y-1.5 sm:space-y-2">
            <VenueBadge type={venue?.layout?.type} />
            <h1 className="break-words font-display text-2xl font-bold tracking-tight sm:text-4xl">
              {event?.title || 'Choose your seats'}
            </h1>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] sm:text-[13px] text-ink-2">
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-ink-3 shrink-0" />
                <span className="font-medium">{venue.name}</span>
                {event?.location && <span className="text-ink-3">· {event.location}</span>}
              </span>
              {currentStartsAt && (
                <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                  <Calendar className="h-3.5 w-3.5 text-accent shrink-0" />
                  {hasMultipleShows ? `Showtime: ${formatEventDateTime(currentStartsAt)}` : formatEventDateTime(currentStartsAt)}
                </span>
              )}
              <span className="tabular-nums">
                {availableCount} of {seats.length} seats open
              </span>
              <span className="inline-flex items-center gap-1.5 text-ok font-medium">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-ok opacity-50" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-ok" />
                </span>
                Updating live
              </span>
            </p>
          </div>

          <div className="hidden sm:flex items-center gap-2 shrink-0">
            {trailerTrigger('Watch trailer')}
            <button type="button" onClick={() => refetch()} disabled={isFetching} className="btn btn-secondary btn-sm">
              <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>
      </header>

      {/* BookMyShow Cinema Show Selector */}
      {hasMultipleShows && (
        <CinemaShowSelector
          shows={shows}
          selectedShowId={activeShowId || data.showId || null}
          onSelectShow={(selected) => {
            setActiveShowId(selected.id);
            setShowId(selected.id, selected.startsAt);
            router.replace(`/events/${eventId}?showId=${selected.id}`, { scroll: false });
          }}
        />
      )}

      {event?.description && <p className="max-w-3xl text-sm text-ink-2">{event.description}</p>}

      {started && (
        <p className="notice notice-warn">This show has already started, so seats can no longer be booked.</p>
      )}

      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 w-full">
          <SeatMap seats={seats} venueLayout={venue.layout} />
        </div>
        <CartPanel
          eventId={eventId}
          showId={activeShowId || data.showId || null}
          showStartsAt={currentStartsAt}
          onHoldSuccess={() => refetch()}
          onReleaseSuccess={() => refetch()}
        />
      </div>

      {trailerOpen && trailer && trailer.kind !== 'link' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="trailer-dialog-title"
          className="fixed inset-0 z-50 !mt-0 flex items-center justify-center bg-black/75 p-3 sm:p-6 backdrop-blur-sm"
          onClick={() => setTrailerOpen(false)}
        >
          <div
            className="card w-full max-w-4xl overflow-hidden border-line-strong bg-surface shadow-lift animate-rise"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
              <div className="min-w-0">
                <p className="eyebrow text-[10px]">Trailer</p>
                <h2 id="trailer-dialog-title" className="truncate font-display text-base sm:text-lg font-semibold text-ink">
                  {event?.title || 'Movie trailer'}
                </h2>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={trailer.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-secondary btn-xs"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Open link</span>
                </a>
                <button
                  type="button"
                  onClick={() => setTrailerOpen(false)}
                  className="rounded-lg p-1.5 text-ink-3 hover:bg-sunken hover:text-ink transition-colors"
                  aria-label="Close trailer"
                  autoFocus
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="aspect-video w-full bg-black">
              {trailer.kind === 'iframe' ? (
                <iframe
                  src={trailer.embedUrl}
                  title={`${event?.title || 'Cinema'} trailer`}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                  allowFullScreen
                  className="h-full w-full border-0"
                />
              ) : (
                <video src={trailer.embedUrl} controls autoPlay playsInline className="h-full w-full" />
              )}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
