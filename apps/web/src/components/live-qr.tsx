'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiError, apiFetch } from '@/lib/api';

// Shows the live QR of a ticket for events with secure entry.
// The code is only good for about a minute, so it is fetched again before the old one runs out.
export function LiveQr({
  ticketId,
  active = true,
  imgClassName = 'h-full w-full',
}: {
  ticketId: string;
  active?: boolean;
  imgClassName?: string;
}) {
  const [qr, setQr] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'used' | 'error'>('loading');
  const [cycle, setCycle] = useState({ key: 0, seconds: 25 });
  const busy = useRef(false);

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function load() {
      if (busy.current) return;
      busy.current = true;
      try {
        const res = await apiFetch<{ qrDataUrl: string; refreshInSeconds: number }>(`/api/tickets/${ticketId}/qr`);
        if (stopped) return;
        setQr(res.qrDataUrl);
        setState('ok');
        setCycle((c) => ({ key: c.key + 1, seconds: res.refreshInSeconds }));
        timer = setTimeout(load, res.refreshInSeconds * 1000);
      } catch (err) {
        if (stopped) return;
        // 409 = already scanned or waiting to be transferred, so there is nothing more to show
        if (err instanceof ApiError && err.status === 409) {
          setState('used');
          return;
        }
        setState('error');
        timer = setTimeout(load, 5000);
      } finally {
        busy.current = false;
      }
    }

    load();

    // coming back to this tab: ask for a fresh code straight away
    function onVisible() {
      if (document.visibilityState === 'visible') {
        clearTimeout(timer);
        load();
      }
    }
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [ticketId, active]);

  if (state === 'used') {
    return <p className="p-2 text-center text-[11px] font-medium text-ink-3">No code needed</p>;
  }

  if (!qr) {
    return <div className="skeleton h-full w-full" aria-busy="true" />;
  }

  return (
    <div className="flex h-full w-full flex-col gap-1">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={qr} alt="Live ticket QR code" className={`${imgClassName} ${state === 'error' ? 'opacity-30' : ''}`} />
      {state === 'error' ? (
        <p className="text-center text-[10px] font-medium text-danger">Can’t refresh. Check your connection.</p>
      ) : (
        <div className="h-1 w-full overflow-hidden rounded-full bg-line" aria-hidden="true">
          <div
            key={cycle.key}
            className="h-full rounded-full bg-accent"
            style={{ animation: `live-qr-countdown ${cycle.seconds}s linear forwards` }}
          />
        </div>
      )}
    </div>
  );
}
