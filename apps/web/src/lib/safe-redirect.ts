// only allow same-site relative paths for post-login redirects (blocks //, backslashes, control chars)
export function safeRedirect(target: string | null | undefined, fallback = '/'): string {
  if (!target) return fallback;

  const value = target.trim();
  if (
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\') ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    return fallback;
  }

  try {
    const parsed = new URL(value, 'https://bookmyseat.invalid');
    if (parsed.origin !== 'https://bookmyseat.invalid') return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}
