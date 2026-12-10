'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

const QUICK_TIMES = [
  { label: '10:00 AM', hour24: 10, minute: 0 },
  { label: '1:30 PM', hour24: 13, minute: 30 },
  { label: '6:30 PM', hour24: 18, minute: 30 },
  { label: '9:30 PM', hour24: 21, minute: 30 },
];

const displayFmt = new Intl.DateTimeFormat('en-IN', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function parseLocal(value: string): { year: number; month: number; day: number; hour24: number; minute: number } | null {
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  return {
    year: Number(m[1]),
    month: Number(m[2]) - 1,
    day: Number(m[3]),
    hour24: Number(m[4]),
    minute: Number(m[5]),
  };
}

function formatLocal(year: number, month: number, day: number, hour24: number, minute: number): string {
  return `${year}-${pad(month + 1)}-${pad(day)}T${pad(hour24)}:${pad(minute)}`;
}

export function ModernDateTimeField({
  id,
  value,
  onChange,
  min,
  placeholder = 'Select date and time',
  allowClear = false,
  disabled = false,
  ariaLabel,
  align = 'left',
}: {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  min?: string;
  placeholder?: string;
  allowClear?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  align?: 'left' | 'right';
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const parsed = useMemo(() => parseLocal(value), [value]);
  const parsedMin = useMemo(() => (min ? parseLocal(min) : null), [min]);

  const now = new Date();
  const initialYear = parsed?.year ?? now.getFullYear();
  const initialMonth = parsed?.month ?? now.getMonth();

  const [viewYear, setViewYear] = useState(initialYear);
  const [viewMonth, setViewMonth] = useState(initialMonth);

  useEffect(() => {
    if (open) {
      setViewYear(parsed?.year ?? now.getFullYear());
      setViewMonth(parsed?.month ?? now.getMonth());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const currentYear = parsed?.year ?? now.getFullYear();
  const currentMonth = parsed?.month ?? now.getMonth();
  const currentDay = parsed?.day ?? now.getDate();
  const currentHour24 = parsed?.hour24 ?? 19;
  const currentMinute = parsed?.minute ?? 0;

  const isPm = currentHour24 >= 12;
  const hour12 = currentHour24 % 12 === 0 ? 12 : currentHour24 % 12;

  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const firstDow = new Date(viewYear, viewMonth, 1).getDay();

  const minDayStart = parsedMin ? new Date(parsedMin.year, parsedMin.month, parsedMin.day).getTime() : null;
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  function prevMonth() {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  }

  function nextMonth() {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  }

  function selectDay(day: number) {
    onChange(formatLocal(viewYear, viewMonth, day, currentHour24, currentMinute));
  }

  function setTime(nextHour24: number, nextMinute: number) {
    const h = Math.max(0, Math.min(23, nextHour24));
    const m = Math.max(0, Math.min(59, nextMinute));
    onChange(formatLocal(currentYear, currentMonth, currentDay, h, m));
  }

  const displayLabel = useMemo(() => {
    if (!parsed) return null;
    const d = new Date(parsed.year, parsed.month, parsed.day, parsed.hour24, parsed.minute);
    return Number.isNaN(d.getTime()) ? null : displayFmt.format(d);
  }, [parsed]);

  return (
    <div ref={rootRef} className="relative">
      <button
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel}
        className="field flex items-center justify-between gap-2 text-left"
      >
        <span className="flex min-w-0 items-center gap-2">
          <Calendar className="h-4 w-4 shrink-0 text-ink-3" aria-hidden="true" />
          <span className={`truncate tabular-nums ${displayLabel ? 'text-ink' : 'text-ink-3/80'}`}>
            {displayLabel ?? placeholder}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {allowClear && value && !disabled ? (
            <span
              role="button"
              tabIndex={0}
              aria-label="Clear date"
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  onChange('');
                }
              }}
              className="rounded p-0.5 text-ink-3 hover:text-ink"
            >
              <X className="h-3.5 w-3.5" />
            </span>
          ) : (
            <ChevronDown
              className={`h-4 w-4 text-ink-3 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          )}
        </span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={ariaLabel ?? 'Choose date and time'}
          className={`absolute z-50 mt-1.5 w-full min-w-[280px] sm:w-80 rounded-xl border border-line-strong bg-surface p-3.5 shadow-lift ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="mb-2.5 flex items-center justify-between">
            <button
              type="button"
              onClick={prevMonth}
              aria-label="Previous month"
              className="rounded-md p-1 text-ink-2 hover:bg-sunken hover:text-ink"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-xs font-semibold text-ink">
              {MONTHS[viewMonth]} {viewYear}
            </span>
            <button
              type="button"
              onClick={nextMonth}
              aria-label="Next month"
              className="rounded-md p-1 text-ink-2 hover:bg-sunken hover:text-ink"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-ink-3">
            {WEEKDAYS.map((w) => (
              <span key={w} className="py-1">
                {w}
              </span>
            ))}
          </div>

          <div className="mt-1 grid grid-cols-7 gap-1 text-center text-xs tabular-nums">
            {Array.from({ length: firstDow }).map((_, i) => (
              <span key={`empty-${i}`} />
            ))}
            {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => {
              const cellTime = new Date(viewYear, viewMonth, day).getTime();
              const disabledDay = minDayStart !== null && cellTime < minDayStart;
              const isSelected = !!parsed && parsed.year === viewYear && parsed.month === viewMonth && parsed.day === day;
              const isToday = cellTime === todayStart;

              return (
                <button
                  key={day}
                  type="button"
                  disabled={disabledDay}
                  onClick={() => selectDay(day)}
                  className={`h-8 rounded-lg font-medium transition-colors ${
                    isSelected
                      ? 'bg-accent text-accent-fg font-semibold'
                      : disabledDay
                        ? 'text-ink-3/35 cursor-not-allowed'
                        : isToday
                          ? 'border border-accent/40 text-accent hover:bg-accent-soft/60'
                          : 'text-ink-2 hover:bg-sunken hover:text-ink'
                  }`}
                >
                  {day}
                </button>
              );
            })}
          </div>

          <div className="mt-3 space-y-2.5 border-t border-line pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-2">
                <Clock className="h-3.5 w-3.5 text-ink-3" />
                Time
              </span>
              <div className="flex items-center gap-1.5 tabular-nums">
                <input
                  type="number"
                  min={1}
                  max={12}
                  aria-label="Hour"
                  value={hour12}
                  onChange={(e) => {
                    const raw = Number(e.target.value);
                    if (!Number.isFinite(raw)) return;
                    const clamped = Math.max(1, Math.min(12, Math.trunc(raw)));
                    const h24 = isPm ? (clamped === 12 ? 12 : clamped + 12) : clamped === 12 ? 0 : clamped;
                    setTime(h24, currentMinute);
                  }}
                  className="field !w-12 !px-1.5 !py-1 text-center text-xs"
                />
                <span className="text-xs font-bold text-ink-3">:</span>
                <input
                  type="number"
                  min={0}
                  max={59}
                  aria-label="Minute"
                  value={pad(currentMinute)}
                  onChange={(e) => {
                    const raw = Number(e.target.value);
                    if (!Number.isFinite(raw)) return;
                    setTime(currentHour24, Math.max(0, Math.min(59, Math.trunc(raw))));
                  }}
                  className="field !w-12 !px-1.5 !py-1 text-center text-xs"
                />
                <div className="grid grid-cols-2 rounded-lg border border-line-strong bg-sunken/70 p-0.5 text-[11px]">
                  {(['AM', 'PM'] as const).map((period) => {
                    const active = period === 'PM' ? isPm : !isPm;
                    return (
                      <button
                        key={period}
                        type="button"
                        onClick={() => {
                          if (period === 'PM' && !isPm) setTime(currentHour24 + 12, currentMinute);
                          if (period === 'AM' && isPm) setTime(currentHour24 - 12, currentMinute);
                        }}
                        className={`rounded-md px-2 py-0.5 font-semibold transition-colors ${
                          active ? 'bg-surface text-ink shadow-card' : 'text-ink-3 hover:text-ink'
                        }`}
                      >
                        {period}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-1">
              {QUICK_TIMES.map((qt) => {
                const active = currentHour24 === qt.hour24 && currentMinute === qt.minute;
                return (
                  <button
                    key={qt.label}
                    type="button"
                    onClick={() => setTime(qt.hour24, qt.minute)}
                    className={`rounded-md border px-2 py-1 text-[11px] font-medium tabular-nums transition-colors ${
                      active
                        ? 'border-accent bg-accent-soft/70 text-accent'
                        : 'border-line text-ink-3 hover:border-line-strong hover:text-ink'
                    }`}
                  >
                    {qt.label}
                  </button>
                );
              })}
            </div>

            <div className="flex justify-end pt-0.5">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="btn btn-primary btn-xs px-3"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
