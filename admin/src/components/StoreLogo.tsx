import { useState } from 'react';

import { mediaVariant } from '@/lib/media';

import { ImageUpload } from './ImageUpload';

/**
 * Round store badge as customers see it: the logo whole on white (never cropped or stretched —
 * fitted in the circle's inner square), else the written name (or its first letter when small).
 * A broken logo link falls back to the name.
 */
export function StoreBadge({ logoUrl, logoText, size = 40 }: { logoUrl?: string | null; logoText: string; size?: number }) {
  const [failed, setFailed] = useState<string | null>(null);
  const src = logoUrl && logoUrl !== failed ? mediaVariant(logoUrl, 320) : null;
  const word = size < 52 ? logoText.charAt(0) : logoText;
  return (
    <span
      className={`store-badge${src ? ' has-logo' : ''}`}
      style={{ width: size, height: size, fontSize: size < 52 ? size * 0.42 : Math.min(size * 0.22, (size * 0.72) / (logoText.length * 0.9)) }}
      aria-hidden
    >
      {src ? <img src={src} alt="" onError={() => setFailed(logoUrl ?? null)} /> : <span dir="ltr">{word}</span>}
    </span>
  );
}

/**
 * «شعار المتجر» in the store forms: upload (or paste a link), preview on a white square and as the
 * round badge customers see. Optional — without it the written name keeps showing.
 */
export function StoreLogoField({
  value,
  onChange,
  logoText,
}: {
  value: string;
  onChange: (url: string) => void;
  logoText: string;
}) {
  return (
    <div className="logo-field">
      <ImageUpload
        purpose="logo"
        shape="logo"
        value={value}
        onChange={onChange}
        hint="PNG بخلفية شفافة أو JPG"
      />
      <div className="logo-preview">
        <StoreBadge logoUrl={value || null} logoText={logoText || '—'} size={84} />
        <StoreBadge logoUrl={value || null} logoText={logoText || '—'} size={40} />
        <span className="muted small">كما يظهر للزبائن</span>
      </div>
    </div>
  );
}
