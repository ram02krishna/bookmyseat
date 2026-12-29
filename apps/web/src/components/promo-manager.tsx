'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Tag, Trash2 } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { formatINR } from '@/lib/format';
import { ModernSelect } from '@/components/modern-select';
import { ModernDateTimeField } from '@/components/modern-datetime';

interface PromoItem {
  id: string;
  code: string;
  discountType: 'PERCENT' | 'FLAT';
  discountValue: number;
  maxDiscountCents: number | null;
  minOrderCents: number;
  maxUses: number | null;
  usedCount: number;
  expiresAt: string | null;
  isActive: boolean;
  eventId: string | null;
  event?: { id: string; title: string } | null;
}

export function PromoManager({ events }: { events: Array<{ id: string; title: string }> }) {
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [code, setCode] = useState('');
  const [discountType, setDiscountType] = useState<'PERCENT' | 'FLAT'>('PERCENT');
  const [discountValue, setDiscountValue] = useState('10');
  const [maxDiscountRupees, setMaxDiscountRupees] = useState('');
  const [minOrderRupees, setMinOrderRupees] = useState('');
  const [maxUses, setMaxUses] = useState('');
  const [eventId, setEventId] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [error, setError] = useState<string | null>(null);

  const { data, isLoading } = useQuery<{ promos: PromoItem[] }>({
    queryKey: ['organizer', 'promos'],
    queryFn: () => apiFetch('/api/organizer/promos'),
  });

  const createPromo = useMutation({
    mutationFn: async () => {
      setError(null);
      const val = Number(discountValue);
      if (!Number.isFinite(val) || val <= 0) {
        throw new Error('Enter a valid discount amount');
      }
      const encodedValue = discountType === 'PERCENT' ? Math.round(val) : Math.round(val * 100);
      if (discountType === 'PERCENT' && encodedValue > 100) {
        throw new Error('Percentage discount cannot exceed 100%');
      }

      let maxDisc: number | null = null;
      if (discountType === 'PERCENT' && maxDiscountRupees.trim()) {
        const parsedMax = Number(maxDiscountRupees);
        if (!Number.isFinite(parsedMax) || parsedMax <= 0) {
          throw new Error('Enter a valid max discount amount');
        }
        maxDisc = Math.round(parsedMax * 100);
      }

      let minOrd = 0;
      if (minOrderRupees.trim()) {
        const parsedMin = Number(minOrderRupees);
        if (!Number.isFinite(parsedMin) || parsedMin < 0) {
          throw new Error('Enter a valid minimum order amount');
        }
        minOrd = Math.round(parsedMin * 100);
      }

      let uses: number | null = null;
      if (maxUses.trim()) {
        const parsedUses = Number(maxUses);
        if (!Number.isInteger(parsedUses) || parsedUses < 1) {
          throw new Error('Usage limit must be a whole number of at least 1');
        }
        uses = parsedUses;
      }

      return apiFetch('/api/organizer/promos', {
        method: 'POST',
        body: JSON.stringify({
          code: code.trim().toUpperCase(),
          discountType,
          discountValue: encodedValue,
          maxDiscountCents: maxDisc,
          minOrderCents: minOrd,
          maxUses: uses,
          eventId: eventId || null,
          expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
        }),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['organizer', 'promos'] });
      setCode('');
      setDiscountValue('10');
      setMaxDiscountRupees('');
      setMinOrderRupees('');
      setMaxUses('');
      setEventId('');
      setExpiresAt('');
      setCreating(false);
    },
    onError: (err: any) => setError(err?.message || 'Could not create promo code'),
  });

  const togglePromo = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      apiFetch(`/api/organizer/promos/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['organizer', 'promos'] }),
  });

  const deletePromo = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/organizer/promos/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['organizer', 'promos'] }),
  });

  const promos = data?.promos ?? [];

  return (
    <section className="space-y-4" aria-labelledby="promos-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="promos-heading" className="font-display text-xl sm:text-2xl font-semibold">
            Promo &amp; discount codes
          </h2>
          <p className="text-xs sm:text-sm text-ink-3">
            Create percentage or flat ₹ coupons for customers to apply at checkout.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setCreating((v) => !v);
            setError(null);
          }}
          className="btn btn-secondary btn-sm"
        >
          <Plus className="h-4 w-4" />
          {creating ? 'Close' : 'New promo code'}
        </button>
      </div>

      {creating && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createPromo.mutate();
          }}
          className="card space-y-4 p-4 sm:p-5"
        >
          {error && (
            <p className="notice notice-error" role="alert">
              {error}
            </p>
          )}

          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="field-label" htmlFor="promo-code">
                Code
              </label>
              <input
                id="promo-code"
                required
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))}
                placeholder="FIRST10"
                maxLength={24}
                className="field font-mono uppercase"
              />
            </div>

            <div>
              <span className="field-label">Discount type</span>
              <div
                className="grid grid-cols-2 gap-1 rounded-lg border border-line-strong bg-sunken/70 p-1"
                role="group"
                aria-label="Discount type"
              >
                {([
                  ['PERCENT', 'Percentage (%)'],
                  ['FLAT', 'Flat (₹)'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setDiscountType(key)}
                    aria-pressed={discountType === key}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      discountType === key
                        ? 'bg-surface text-ink shadow-card'
                        : 'text-ink-3 hover:text-ink'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="field-label" htmlFor="promo-value">
                {discountType === 'PERCENT' ? 'Discount %' : 'Discount amount (₹)'}
              </label>
              <input
                id="promo-value"
                type="number"
                min={1}
                max={discountType === 'PERCENT' ? 100 : 100000}
                step={discountType === 'PERCENT' ? 1 : '0.01'}
                required
                value={discountValue}
                onChange={(e) => setDiscountValue(e.target.value)}
                className="field tabular-nums"
              />
            </div>

            <div>
              <label className="field-label" htmlFor="promo-max-uses">
                Usage limit <span className="font-normal text-ink-3">(optional)</span>
              </label>
              <input
                id="promo-max-uses"
                type="number"
                min={1}
                step={1}
                value={maxUses}
                onChange={(e) => setMaxUses(e.target.value)}
                placeholder="Unlimited"
                className="field tabular-nums"
              />
            </div>

            <div>
              <label className="field-label" htmlFor="promo-event">
                Applies to
              </label>
              <ModernSelect
                id="promo-event"
                value={eventId}
                onChange={setEventId}
                ariaLabel="Applies to"
                options={[
                  { value: '', label: 'All my events' },
                  ...events.map((ev) => ({ value: ev.id, label: ev.title })),
                ]}
              />
            </div>

            <div>
              <label className="field-label" htmlFor="promo-min-order">
                Min order (₹) <span className="font-normal text-ink-3">(optional)</span>
              </label>
              <input
                id="promo-min-order"
                type="number"
                min={0}
                step="1"
                value={minOrderRupees}
                onChange={(e) => setMinOrderRupees(e.target.value)}
                placeholder="0"
                className="field tabular-nums"
              />
            </div>

            {discountType === 'PERCENT' && (
              <div>
                <label className="field-label" htmlFor="promo-max-discount">
                  Max discount (₹) <span className="font-normal text-ink-3">(optional)</span>
                </label>
                <input
                  id="promo-max-discount"
                  type="number"
                  min={1}
                  step="1"
                  value={maxDiscountRupees}
                  onChange={(e) => setMaxDiscountRupees(e.target.value)}
                  placeholder="No cap"
                  className="field tabular-nums"
                />
              </div>
            )}

            <div>
              <label className="field-label" htmlFor="promo-expires">
                Expires at <span className="font-normal text-ink-3">(optional)</span>
              </label>
              <ModernDateTimeField
                id="promo-expires"
                value={expiresAt}
                onChange={setExpiresAt}
                allowClear
                align="right"
                placeholder="No expiry"
                ariaLabel="Promo expiry date and time"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCreating(false)} className="btn btn-secondary btn-sm">
              Cancel
            </button>
            <button type="submit" disabled={createPromo.isPending} className="btn btn-primary btn-sm">
              {createPromo.isPending ? 'Creating…' : 'Create code'}
            </button>
          </div>
        </form>
      )}

      {isLoading ? (
        <div className="skeleton h-24" />
      ) : promos.length === 0 ? (
        <div className="card p-6 text-center text-sm text-ink-3">
          No promo codes yet. Create one like <span className="font-mono font-semibold text-ink">FIRST10</span> to
          offer discounts at checkout.
        </div>
      ) : (
        <div className="card divide-y divide-line">
          {promos.map((p) => {
            const expired = p.expiresAt ? new Date(p.expiresAt).getTime() <= Date.now() : false;
            const exhausted = p.maxUses !== null && p.usedCount >= p.maxUses;
            const discountSummary =
              p.discountType === 'PERCENT'
                ? `${p.discountValue}% off${p.maxDiscountCents ? ` (up to ${formatINR(p.maxDiscountCents)})` : ''}`
                : `${formatINR(p.discountValue)} flat off`;

            return (
              <div
                key={p.id}
                className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-md border border-accent/30 bg-accent-soft/60 px-2 py-0.5 font-mono text-xs font-bold text-accent">
                      <Tag className="h-3 w-3" />
                      {p.code}
                    </span>
                    <span className="text-sm font-semibold text-ink">{discountSummary}</span>
                    {!p.isActive ? (
                      <span className="tag">Paused</span>
                    ) : expired ? (
                      <span className="tag text-danger">Expired</span>
                    ) : exhausted ? (
                      <span className="tag text-warn">Limit reached</span>
                    ) : (
                      <span className="tag bg-ok-soft text-ok">Active</span>
                    )}
                  </div>
                  <p className="text-xs text-ink-3 tabular-nums">
                    {p.event ? p.event.title : 'All events'} · Used {p.usedCount}
                    {p.maxUses !== null ? ` / ${p.maxUses}` : ' (unlimited)'}
                    {p.minOrderCents > 0 ? ` · Min ${formatINR(p.minOrderCents)}` : ''}
                    {p.expiresAt
                      ? ` · Expires ${new Date(p.expiresAt).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}`
                      : ''}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={togglePromo.isPending}
                    onClick={() => togglePromo.mutate({ id: p.id, isActive: !p.isActive })}
                    className="btn btn-secondary btn-xs"
                  >
                    {p.isActive ? 'Pause' : 'Activate'}
                  </button>
                  <button
                    type="button"
                    disabled={deletePromo.isPending}
                    onClick={() => deletePromo.mutate(p.id)}
                    className="btn btn-delete btn-xs"
                    aria-label={`Delete promo ${p.code}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
