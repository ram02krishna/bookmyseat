'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  hint?: string;
}

export function ModernSelect({
  id,
  value,
  onChange,
  options,
  placeholder = 'Select…',
  ariaLabel,
  icon,
  align = 'left',
  compact = false,
  className = '',
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  ariaLabel?: string;
  icon?: React.ReactNode;
  align?: 'left' | 'right';
  compact?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    if (options.length > 6) {
      window.setTimeout(() => searchRef.current?.focus(), 10);
    }

    const onMouseDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false);
        setSearch('');
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setSearch('');
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, options.length]);

  const selected = options.find((o) => o.value === value);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q) || o.hint?.toLowerCase().includes(q));
  }, [options, search]);

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        id={id}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        className={`field flex items-center justify-between gap-2 text-left ${
          compact ? '!py-1.5 !px-3 text-sm' : ''
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          {icon && <span className="shrink-0 text-ink-3">{icon}</span>}
          <span className={`truncate ${selected ? 'font-medium text-ink' : 'text-ink-3'}`}>
            {selected?.label ?? placeholder}
          </span>
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-ink-3 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className={`absolute z-40 mt-1.5 min-w-[210px] w-full sm:w-max sm:max-w-[300px] rounded-xl border border-line-strong bg-surface p-1.5 shadow-lift ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {options.length > 6 && (
            <div className="relative mb-1.5 px-0.5 pt-0.5">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3"
                aria-hidden="true"
              />
              <input
                ref={searchRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter options…"
                className="field !py-1.5 !pl-8 !pr-2.5 text-xs"
              />
            </div>
          )}

          <ul className="max-h-60 space-y-0.5 overflow-y-auto">
            {visible.map((opt) => {
              const active = opt.value === value;
              return (
                <li key={opt.value} role="option" aria-selected={active}>
                  <button
                    type="button"
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                      setSearch('');
                    }}
                    className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors ${
                      active
                        ? 'bg-accent-soft/70 font-semibold text-accent'
                        : 'text-ink-2 hover:bg-sunken hover:text-ink'
                    }`}
                  >
                    <span className="min-w-0 truncate">
                      <span className="block truncate">{opt.label}</span>
                      {opt.hint && <span className="block text-[11px] font-normal text-ink-3">{opt.hint}</span>}
                    </span>
                    {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                  </button>
                </li>
              );
            })}

            {visible.length === 0 && (
              <li className="px-3 py-2 text-center text-xs text-ink-3">No matching options</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
