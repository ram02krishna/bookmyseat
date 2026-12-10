'use client';

import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ImagePlus, Link2, Trash2, Upload } from 'lucide-react';
import { apiFetch } from '@/lib/api';

const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];

interface SignatureResponse {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  folder: string;
  signature: string;
}

export function PosterUpload({
  value,
  onChange,
  label = 'Poster image',
  disabled = false,
  id = 'poster-upload',
}: {
  value: string;
  onChange: (url: string) => void;
  label?: string;
  disabled?: boolean;
  id?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showUrlInput, setShowUrlInput] = useState(false);

  const { data: statusData } = useQuery<{ configured: boolean }>({
    queryKey: ['organizer', 'cloudinary-status'],
    queryFn: () => apiFetch('/api/organizer/uploads/cloudinary-status'),
    staleTime: 5 * 60 * 1000,
  });

  const cloudinaryReady = statusData?.configured ?? true;

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setError(null);

    if (!ACCEPTED_TYPES.includes(file.type)) {
      setError('Choose a JPG, PNG, WebP, or AVIF image.');
      return;
    }
    if (file.size > MAX_BYTES) {
      setError('Image must be 5 MB or smaller.');
      return;
    }

    setUploading(true);
    try {
      const sig = await apiFetch<SignatureResponse>('/api/organizer/uploads/poster-signature', {
        method: 'POST',
      });

      const body = new FormData();
      body.append('file', file);
      body.append('api_key', sig.apiKey);
      body.append('timestamp', String(sig.timestamp));
      body.append('folder', sig.folder);
      body.append('signature', sig.signature);

      const uploadRes = await fetch(`https://api.cloudinary.com/v1_1/${sig.cloudName}/image/upload`, {
        method: 'POST',
        body,
      });
      const payload = await uploadRes.json().catch(() => ({}));
      if (!uploadRes.ok || !payload.secure_url) {
        throw new Error(payload?.error?.message || 'Cloudinary upload failed');
      }

      onChange(String(payload.secure_url));
      setShowUrlInput(false);
    } catch (err: any) {
      setError(err?.message || 'Could not upload image.');
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="field-label mb-0" htmlFor={id}>
          {label} <span className="font-normal text-ink-3">(optional)</span>
        </label>
        <button
          type="button"
          disabled={disabled}
          onClick={() => setShowUrlInput((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline disabled:opacity-50"
        >
          <Link2 className="h-3 w-3" />
          {showUrlInput ? 'Hide URL field' : 'Or paste URL'}
        </button>
      </div>

      <input
        ref={inputRef}
        id={id}
        type="file"
        accept={ACCEPTED_TYPES.join(',')}
        disabled={disabled || uploading}
        onChange={(e) => handleFile(e.target.files?.[0])}
        className="sr-only"
      />

      <div className="flex items-center gap-3 rounded-lg border border-dashed border-line-strong bg-sunken/40 p-3">
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={value}
            alt="Poster preview"
            className="h-20 w-14 shrink-0 rounded-md border border-line object-cover bg-surface"
          />
        ) : (
          <div className="flex h-20 w-14 shrink-0 items-center justify-center rounded-md border border-line bg-surface text-ink-3">
            <ImagePlus className="h-5 w-5" />
          </div>
        )}

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={disabled || uploading}
              onClick={() => inputRef.current?.click()}
              className="btn btn-secondary btn-xs"
            >
              <Upload className="h-3.5 w-3.5" />
              {uploading ? 'Uploading…' : value ? 'Replace poster' : 'Upload to Cloudinary'}
            </button>
            {value && (
              <button
                type="button"
                disabled={disabled || uploading}
                onClick={() => onChange('')}
                className="btn btn-ghost btn-xs text-danger hover:bg-danger-soft/50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove
              </button>
            )}
          </div>
          <p className="text-[11px] text-ink-3">
            {cloudinaryReady
              ? 'JPG, PNG, WebP, or AVIF up to 5 MB · Hosted on Cloudinary.'
              : 'Cloudinary keys are not set in .env yet — configure them or click "Or paste URL".'}
          </p>
        </div>
      </div>

      {showUrlInput && (
        <input
          type="url"
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="https://res.cloudinary.com/..."
          aria-label="Poster image URL"
          className="field text-sm"
        />
      )}

      {error && (
        <p className="text-xs text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
