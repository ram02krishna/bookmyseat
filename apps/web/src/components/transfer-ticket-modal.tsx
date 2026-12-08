'use client';

import { useState } from 'react';
import { Send, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';

export function TransferTicketModal({
  ticketId,
  eventTitle,
  seatLabel,
  onClose,
  onDone,
}: {
  ticketId: string;
  eventTitle: string;
  seatLabel: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSending(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/tickets/${ticketId}/transfer`, {
        method: 'POST',
        body: JSON.stringify({ email: email.trim() }),
      });
      setDoneMessage(res.message || 'Ticket sent');
      onDone();
    } catch (err: any) {
      setError(err.message || 'Could not transfer the ticket.');
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="transfer-dialog-title"
      className="fixed inset-0 z-50 !mt-0 flex items-center justify-center bg-ink/60 p-4 backdrop-blur-sm"
    >
      <div className="card w-full max-w-md animate-rise space-y-5 p-6 shadow-lift">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="transfer-dialog-title" className="font-display text-lg font-bold text-ink">
              Transfer ticket
            </h2>
            <p className="text-xs text-ink-3">
              {eventTitle} · {seatLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-ink-3 transition-colors hover:bg-sunken hover:text-ink"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {doneMessage ? (
          <div className="space-y-4">
            <p className="notice notice-ok">{doneMessage}</p>
            <button type="button" onClick={onClose} className="btn btn-primary btn-sm w-full">
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <p role="alert" className="notice notice-error">
                {error}
              </p>
            )}
            <div>
              <label htmlFor="transfer-email" className="field-label">
                Send to this email
              </label>
              <input
                id="transfer-email"
                type="email"
                required
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="field"
                placeholder="friend@example.com"
              />
            </div>
            <p className="notice notice-warn text-xs">
              The ticket gets a new QR code and your current one stops working straight away. If this email has no account
              yet, the ticket appears for them when they sign up with it. You can take it back until they do.
            </p>
            <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
              <button type="button" onClick={onClose} disabled={sending} className="btn btn-secondary btn-sm">
                Cancel
              </button>
              <button type="submit" disabled={sending || !email.trim()} className="btn btn-primary btn-sm">
                <Send className="h-4 w-4" />
                {sending ? 'Sending…' : 'Send ticket'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
