export interface VaultScanResult {
  readonly sanitizedText: string;
  readonly secretDetected: boolean;
  readonly matchedKinds: readonly string[];
}

export function scanAndRedactSecrets(raw: string, maxLength = 480): VaultScanResult {
  let out = raw;
  const matchedKinds: string[] = [];

  if (/AIza[0-9A-Za-z\-_]{20,}/.test(out)) {
    matchedKinds.push('GOOGLE_API_KEY');
    out = out.replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[API_KEY_OSCURATA]');
  }

  if (/sb_(publishable|secret)_[A-Za-z0-9\-_]+/i.test(out)) {
    matchedKinds.push('SUPABASE_KEY');
    out = out.replace(/sb_(publishable|secret)_[A-Za-z0-9\-_]+/gi, '[SUPABASE_KEY_OSCURATA]');
  }

  if (/Bearer\s+[A-Za-z0-9\-._~+/]+=*/i.test(out)) {
    matchedKinds.push('BEARER_TOKEN');
    out = out.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [TOKEN_OSCURATO]');
  }

  if (/eyJ[A-Za-z0-9\-_]{12,}\.[A-Za-z0-9\-_]{12,}\.[A-Za-z0-9\-_]{8,}/.test(out)) {
    matchedKinds.push('JWT_TOKEN');
    out = out.replace(
      /eyJ[A-Za-z0-9\-_]{12,}\.[A-Za-z0-9\-_]{12,}\.[A-Za-z0-9\-_]{8,}/g,
      '[JWT_OSCURATO]'
    );
  }

  if (/(password|pwd|secret|token|service_role_key|api_key)\s*[:=]\s*\S+/i.test(out)) {
    matchedKinds.push('CREDENTIAL_ASSIGNMENT');
    out = out.replace(
      /(password|pwd|secret|token|service_role_key|api_key)\s*[:=]\s*\S+/gi,
      '$1=[OSCURATO]'
    );
  }

  return {
    sanitizedText: out.trim().slice(0, maxLength),
    secretDetected: matchedKinds.length > 0,
    matchedKinds,
  };
}
