'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Copy, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { ModernDateTimeField } from '@/components/modern-datetime';
import { localNowForInput } from '@/lib/shows';

// Copies an event (seat map, prices, showtimes) to a new date, then opens the copy so it can be edited
export function DuplicateEventModal({
  eventId,
  eventTitle,
  onClose,
}: {
  eventId: string;
  eventTitle: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(`Copy of ${eventTitle}`.slice(0, 150));
  const [startsAt, setStartsAt] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const when = new Date(startsAt);
    if (!startsAt || Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) {
      setError('Pick a start date and time in the future.');
      return;
    }

    setSaving(true);
    try {
      const res = await apiFetch(`/api/organizer/events/${eventId}/duplicate`, {
        method: 'POST',
        body: JSON.stringify({ title: title.trim() || undefined, startsAt: when.toISOString() }),
      });
      queryClient.invalidateQueries({ queryKey: ['organizer'] });
      queryClient.invalidateQueries({ queryKey: ['events'] });
      router.push(`/organizer/events/${res.event.id}/edit`);
    } catch (err: any) {
      setError(err.message || 'Could not duplicate the event.');
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="duplicate-dialog-title"
      className="fixed inset-0 z-50 !mt-0 flex items-center justify-center bg-ink/60 p-4 backdrop-blur-sm"
    >
      <div className="card w-full max-w-md animate-rise space-y-5 p-6 shadow-lift">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="duplicate-dialog-title" className="font-display text-lg font-bold text-ink">
              Duplicate event
            </h2>
            <p className="text-xs text-ink-3">Copies the seat map, tier prices and details of “{eventTitle}”.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg p-1 text-ink-3 transition-colors hover:bg-sunken hover:text-ink"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <p role="alert" className="notice notice-error">
              {error}
            </p>
          )}
          <div>
            <label htmlFor="dup-title" className="field-label">
              Title
            </label>
            <input
              id="dup-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={150}
              className="field"
            />
          </div>
          <div>
            <label htmlFor="dup-start" className="field-label">
              New start date and time
            </label>
            <ModernDateTimeField
              id="dup-start"
              min={localNowForInput()}
              value={startsAt}
              onChange={setStartsAt}
              ariaLabel="New start date and time"
            />
            <p className="mt-1.5 text-xs text-ink-3">
              For a cinema with several showtimes, every show moves by the same amount, so the first show starts at this time.
            </p>
          </div>
          <p className="text-xs text-ink-3">The copy is published straight away with every seat free and no bookings.</p>
          <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
            <button type="button" onClick={onClose} disabled={saving} className="btn btn-secondary btn-sm">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn btn-primary btn-sm">
              <Copy className="h-4 w-4" />
              {saving ? 'Copying…' : 'Create copy'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
