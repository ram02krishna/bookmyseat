'use client';

import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';

const API_URL = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').trim().replace(/\/+$/, '');
const SLOW_THRESHOLD_MS = 2500;
const GIVE_UP_MS = 90_000;
const REQUEST_TIMEOUT_MS = 12_000;
const RETRY_DELAYS_MS = [4000, 6000, 10_000, 15_000];

type BannerState = 'ok' | 'waking' | 'unavailable';

// shows a wake-up notice if the free-tier API takes >2.5s to respond, and stops
// polling with a clear error state if it stays unreachable past GIVE_UP_MS
export function BackendBanner() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<BannerState>('ok');
  const [elapsed, setElapsed] = useState(0);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let wasSlow = false;
    const startedAt = Date.now();

    let clock: NodeJS.Timeout | null = null;
    const slowTimer = setTimeout(() => {
      if (cancelled) return;
      wasSlow = true;
      setStatus('waking');
      setElapsed(Math.floor((Date.now() - startedAt) / 1000));
      clock = setInterval(() => {
        setElapsed(Math.floor((Date.now() - startedAt) / 1000));
      }, 1000);
    }, SLOW_THRESHOLD_MS);

    async function ping() {
      let retryIndex = 0;
      while (!cancelled) {
        const controller = new AbortController();
        const abort = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        try {
          const res = await fetch(`${API_URL}/health`, { signal: controller.signal, cache: 'no-store' });
          clearTimeout(abort);
          if (res.ok) {
            if (wasSlow) queryClient.invalidateQueries();
            return 'ok' as const;
          }
        } catch {
          clearTimeout(abort);
        }

        if (Date.now() - startedAt >= GIVE_UP_MS) {
          return 'unavailable' as const;
        }

        const delay = RETRY_DELAYS_MS[Math.min(retryIndex, RETRY_DELAYS_MS.length - 1)];
        retryIndex += 1;
        await new Promise((r) => setTimeout(r, delay));
      }
      return 'ok' as const;
    }

    ping().then((result) => {
      if (cancelled) return;
      clearTimeout(slowTimer);
      if (clock) clearInterval(clock);
      setStatus(result);
    });

    return () => {
      cancelled = true;
      clearTimeout(slowTimer);
      if (clock) clearInterval(clock);
    };
  }, [queryClient, attempt]);

  if (status === 'ok') return null;

  if (status === 'unavailable') {
    return (
      <div role="alert" className="border-b border-line bg-danger-soft text-danger">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2 text-[13px] sm:px-6">
          <p>
            Unable to reach the server right now. Please try again in a moment.
          </p>
          <button
            type="button"
            onClick={() => {
              setStatus('waking');
              setElapsed(0);
              setAttempt((n) => n + 1);
            }}
            className="shrink-0 font-semibold underline hover:opacity-80"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div role="status" className="border-b border-line bg-warn-soft text-warn">
      <div className="mx-auto flex max-w-6xl items-center gap-2.5 px-4 py-2 text-[13px] sm:px-6">
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
        <p>
          The server is waking up after being idle. This can take up to a minute on the first visit
          <span className="tabular-nums"> ({elapsed}s)</span>.
        </p>
      </div>
    </div>
  );
}
