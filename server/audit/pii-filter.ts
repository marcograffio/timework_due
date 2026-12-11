export function maskEmailAddress(email: string | null | undefined): string {
  if (!email) return 'utente-anonimo';
  const cleaned = email.trim().toLowerCase();
  const atIdx = cleaned.indexOf('@');
  if (atIdx <= 0) return '***';
  const local = cleaned.slice(0, atIdx);
  const domain = cleaned.slice(atIdx + 1);
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`.slice(0, 150);
}

export function sanitizePiiText(raw: string, maxLength = 480): string {
  let out = raw;

  // Email addresses
  out = out.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, (match) =>
    maskEmailAddress(match)
  );

  // Italian Codice Fiscale (16 alphanumeric chars)
  out = out.replace(/\b[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]\b/gi, '[CF_OSCURATO]');

  // IBAN
  out = out.replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/gi, '[IBAN_OSCURATO]');

  // International/Italian phone numbers (preserving short numeric codes/counts)
  out = out.replace(/(?:\+39\s?|0039\s?)(?:3\d{2}|0\d{1,3})[\s.-]?\d{3,4}[\s.-]?\d{3,4}/g, '[TEL_OSCURATO]');

  return out.trim().slice(0, maxLength);
}
