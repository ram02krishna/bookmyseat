import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';

function SeatMark({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={className} aria-hidden="true">
      <rect x="4" y="1.5" width="12" height="8" rx="3.2" fill="currentColor" />
      <rect x="2" y="9" width="16" height="8.5" rx="3" fill="currentColor" opacity="0.55" />
    </svg>
  );
}

const wordmarkTextStyle = {
  fontFamily: 'Manrope, "Instrument Sans", ui-sans-serif, system-ui, sans-serif',
  fontWeight: 800,
  fontSize: '184px',
  letterSpacing: '-0.04em',
} as const;

const exploreLinks = [
  { href: '/', label: 'Browse shows' },
  { href: '/my-tickets', label: 'My tickets' },
  { href: '/login', label: 'Sign in' },
  { href: '/login?mode=signup', label: 'Create account' },
];

const partnerLinks = [
  { href: '/organizer', label: 'Host an event' },
  { href: '/staff/scanner', label: 'Gate check-in' },
];

export function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="mt-14 border-t border-line-strong/80 bg-sunken dark:bg-[#05070b] no-print">
      <div className="mx-auto max-w-6xl px-3.5 pt-10 sm:px-6 sm:pt-12">
        <div className="flex flex-col justify-between gap-10 pb-8 sm:flex-row sm:items-start sm:pb-10">
          <div className="max-w-sm space-y-3">
            <Link href="/" className="group inline-flex items-center gap-2.5" aria-label="BookMySeat home">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-line-strong bg-surface dark:bg-[#0b0f17] text-accent transition-transform duration-200 group-hover:-translate-y-0.5">
                <SeatMark className="h-[17px] w-[17px]" />
              </span>
              <span className="font-display text-xl font-extrabold leading-none tracking-tight text-ink">
                BookMySeat
              </span>
            </Link>
            <p className="text-[13px] leading-relaxed text-ink-2">
              Book tickets for movies, concerts, and live events near you. Pick your exact seats and get instant mobile passes.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-10 text-[13px] sm:gap-16">
            <div className="space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink">Discover</p>
              <ul className="space-y-2.5 text-ink-2">
                {exploreLinks.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="group inline-flex items-center gap-1 transition-colors hover:text-ink"
                    >
                      <span>{link.label}</span>
                      <ArrowUpRight className="h-3 w-3 opacity-0 -translate-x-0.5 transition-all group-hover:opacity-80 group-hover:translate-x-0" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink">Organizers</p>
              <ul className="space-y-2.5 text-ink-2">
                {partnerLinks.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="group inline-flex items-center gap-1 transition-colors hover:text-ink"
                    >
                      <span>{link.label}</span>
                      <ArrowUpRight className="h-3 w-3 opacity-0 -translate-x-0.5 transition-all group-hover:opacity-80 group-hover:translate-x-0" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        <div
          className="select-none overflow-hidden pt-2"
          style={{
            maskImage: 'linear-gradient(to bottom, #000 72%, rgba(0,0,0,0.8) 92%, rgba(0,0,0,0.35) 100%)',
            WebkitMaskImage: 'linear-gradient(to bottom, #000 72%, rgba(0,0,0,0.8) 92%, rgba(0,0,0,0.35) 100%)',
          }}
          aria-hidden="true"
        >
          <svg
            viewBox="0 0 1200 245"
            className="block h-auto w-full"
            preserveAspectRatio="xMidYMid meet"
          >
            <defs>
              <linearGradient id="bookmyseat-wordmark-stroke" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="rgb(var(--accent))" stopOpacity="0.95" />
                <stop offset="55%" stopColor="rgb(var(--accent))" stopOpacity="0.68" />
                <stop offset="92%" stopColor="rgb(var(--accent))" stopOpacity="0.3" />
                <stop offset="100%" stopColor="rgb(var(--accent))" stopOpacity="0.14" />
              </linearGradient>
              <linearGradient id="bookmyseat-wordmark-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="rgb(var(--accent))" stopOpacity="0.32" />
                <stop offset="65%" stopColor="rgb(var(--accent))" stopOpacity="0.15" />
                <stop offset="100%" stopColor="rgb(var(--accent))" stopOpacity="0.04" />
              </linearGradient>
            </defs>
            {/* Opaque footer bg fill painted over stroke hides variable-font contour overlaps in 'e' and 'a' */}
            <text
              x="600"
              y="175"
              textAnchor="middle"
              paintOrder="stroke fill"
              className="fill-sunken dark:fill-[#05070b]"
              stroke="url(#bookmyseat-wordmark-stroke)"
              strokeWidth="2.8"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              style={wordmarkTextStyle}
            >
              BookMySeat
            </text>
            <text
              x="600"
              y="175"
              textAnchor="middle"
              fill="url(#bookmyseat-wordmark-fill)"
              stroke="none"
              style={wordmarkTextStyle}
            >
              BookMySeat
            </text>
          </svg>
        </div>
      </div>

      <div className="border-t border-line bg-bg/40 dark:bg-[#030408]">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-3.5 py-4 pb-safe text-xs text-ink-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>© {year} BookMySeat. All rights reserved.</p>
          <p className="inline-flex items-center gap-2 text-ink-2">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
            <span>Movies · Concerts · Live Events</span>
          </p>
        </div>
      </div>
    </footer>
  );
}
