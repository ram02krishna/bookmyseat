import Link from 'next/link';

function SeatMark({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={className} aria-hidden="true">
      <rect x="4" y="1.5" width="12" height="8" rx="3.2" fill="currentColor" />
      <rect x="2" y="9" width="16" height="8.5" rx="3" fill="currentColor" opacity="0.55" />
    </svg>
  );
}

export function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="mt-12 border-t border-line bg-bg no-print">
      <div className="mx-auto max-w-6xl px-3.5 pt-10 sm:px-6 sm:pt-14">
        {/* Top info & links */}
        <div className="flex flex-col justify-between gap-8 pb-6 sm:flex-row sm:items-start sm:pb-10">
          <div className="max-w-xs space-y-2.5">
            <Link href="/" className="group inline-flex items-center gap-2" aria-label="SeatLock home">
              <SeatMark className="h-[18px] w-[18px] text-accent transition-transform group-hover:-translate-y-px" />
              <span className="font-display text-[19px] font-extrabold leading-none tracking-tight text-ink">
                SeatLock
              </span>
            </Link>
            <p className="text-[13px] leading-relaxed text-ink-3">
              Pick your exact seats on a live seat map. Selected seats are held for five minutes while you check out.
            </p>
          </div>

          <div className="flex flex-wrap gap-10 sm:gap-14 text-[13px]">
            <div className="space-y-2.5">
              <p className="eyebrow">Explore</p>
              <ul className="space-y-2 text-ink-2">
                <li>
                  <Link href="/" className="transition-colors hover:text-ink">
                    Upcoming events
                  </Link>
                </li>
                <li>
                  <Link href="/my-tickets" className="transition-colors hover:text-ink">
                    My tickets
                  </Link>
                </li>
              </ul>
            </div>

            <div className="space-y-2.5">
              <p className="eyebrow">Account</p>
              <ul className="space-y-2 text-ink-2">
                <li>
                  <Link href="/login" className="transition-colors hover:text-ink">
                    Sign in
                  </Link>
                </li>
                <li>
                  <Link href="/login?mode=signup" className="transition-colors hover:text-ink">
                    Create account
                  </Link>
                </li>
                <li>
                  <Link href="/organizer" className="transition-colors hover:text-ink">
                    Organizer
                  </Link>
                </li>
              </ul>
            </div>
          </div>
        </div>

        {/* Oversized outlined wordmark with vertical fade */}
        <div className="select-none overflow-hidden pt-2 sm:pt-4" aria-hidden="true">
          <svg
            viewBox="0 0 1200 220"
            className="block h-auto w-full -mb-1 sm:-mb-2"
            preserveAspectRatio="xMidYMid meet"
          >
            <defs>
              <linearGradient id="seatlock-wordmark-stroke" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="rgb(var(--accent))" stopOpacity="0.88" />
                <stop offset="45%" stopColor="rgb(var(--accent))" stopOpacity="0.52" />
                <stop offset="84%" stopColor="rgb(var(--accent))" stopOpacity="0.14" />
                <stop offset="100%" stopColor="rgb(var(--accent))" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="seatlock-wordmark-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="rgb(var(--accent))" stopOpacity="0.04" />
                <stop offset="70%" stopColor="rgb(var(--accent))" stopOpacity="0" />
              </linearGradient>
            </defs>
            <text
              x="600"
              y="186"
              textAnchor="middle"
              fill="url(#seatlock-wordmark-fill)"
              stroke="url(#seatlock-wordmark-stroke)"
              strokeWidth="1.4"
              vectorEffect="non-scaling-stroke"
              style={{
                fontFamily: 'Manrope, "Instrument Sans", ui-sans-serif, system-ui, sans-serif',
                fontWeight: 800,
                fontSize: '234px',
                letterSpacing: '-0.04em',
              }}
            >
              SeatLock
            </text>
          </svg>
        </div>
      </div>

      {/* Bottom hairline bar */}
      <div className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-3.5 py-4 pb-safe text-xs text-ink-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>© {year} SeatLock. All rights reserved.</p>
          <p className="flex items-center gap-2">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
            <span>Live seat maps · 5-minute checkout holds</span>
          </p>
        </div>
      </div>
    </footer>
  );
}
