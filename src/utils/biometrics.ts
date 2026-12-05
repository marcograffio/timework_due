export interface BiometricEnrollment {
  uid: string;
  email: string;
  displayName: string;
  credentialIdB64: string;
  createdAtMs: number;
}

const STORAGE_KEY = 'presenzaqr_biometric_v1';

function bufferToBase64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBuffer(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') +
    '==='.slice((b64url.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function getBiometricEnrollment(): BiometricEnrollment | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BiometricEnrollment>;
    if (
      typeof parsed.uid === 'string' &&
      typeof parsed.email === 'string' &&
      typeof parsed.credentialIdB64 === 'string'
    ) {
      return {
        uid: parsed.uid,
        email: parsed.email,
        displayName: parsed.displayName || parsed.email,
        credentialIdB64: parsed.credentialIdB64,
        createdAtMs: parsed.createdAtMs || Date.now(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearBiometricEnrollment(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function isBiometricIframeBlocked(): boolean {
  if (typeof window === 'undefined') return false;
  let inIframe = false;
  try {
    inIframe = window.self !== window.top;
  } catch {
    inIframe = true;
  }

  const docPolicy = (
    document as Document & {
      permissionsPolicy?: { allowsFeature?: (feature: string) => boolean };
      featurePolicy?: { allowsFeature?: (feature: string) => boolean };
    }
  ).permissionsPolicy ||
    (
      document as Document & {
        featurePolicy?: { allowsFeature?: (feature: string) => boolean };
      }
    ).featurePolicy;

  if (docPolicy && typeof docPolicy.allowsFeature === 'function') {
    try {
      const canCreate = docPolicy.allowsFeature('publickey-credentials-create');
      const canGet = docPolicy.allowsFeature('publickey-credentials-get');
      if (!canCreate || !canGet) {
        return true;
      }
    } catch {
      // ignore PermissionsPolicy read errors
    }
  }

  return inIframe;
}

export async function isPlatformBiometricSupported(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (!window.isSecureContext || !window.PublicKeyCredential) return false;
  if (
    typeof window.PublicKeyCredential
      .isUserVerifyingPlatformAuthenticatorAvailable !== 'function'
  ) {
    return false;
  }
  try {
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export async function getBiometricEnvironment(): Promise<{
  supported: boolean;
  blockedByIframe: boolean;
}> {
  const blockedByIframe = isBiometricIframeBlocked();
  const supported = await isPlatformBiometricSupported();
  return { supported, blockedByIframe };
}

function mapWebAuthnError(err: unknown): Error {
  const blockedByIframe = isBiometricIframeBlocked();
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError') {
      if (blockedByIframe) {
        return new Error(
          'Face ID / Impronta non può essere attivato dentro il riquadro di anteprima: usa "Apri nel browser (Safari / Chrome)" qui sotto.'
        );
      }
      return new Error(
        'Verifica biometrica annullata o non consentita su questo dispositivo/browser.'
      );
    }
    if (err.name === 'SecurityError') {
      return new Error(
        'Accesso biometrico non disponibile in questo riquadro: apri il sito direttamente in Safari o Chrome.'
      );
    }
    if (err.name === 'InvalidStateError') {
      return new Error(
        'Credenziale biometrica già registrata su questo dispositivo.'
      );
    }
  }
  return new Error(
    err instanceof Error
      ? err.message
      : 'Impossibile completare la verifica con Face ID / Impronta.'
  );
}

export async function enrollBiometricLock(params: {
  uid: string;
  email: string;
  displayName: string;
}): Promise<BiometricEnrollment> {
  if (isBiometricIframeBlocked()) {
    throw new Error(
      'Face ID / Impronta non può essere attivato dentro il riquadro di anteprima: tocca "Apri nel browser (Safari / Chrome)" qui sotto.'
    );
  }
  const supported = await isPlatformBiometricSupported();
  if (!supported) {
    throw new Error(
      'Face ID o Impronta non disponibili su questo browser/dispositivo.'
    );
  }

  const challenge = window.crypto.getRandomValues(new Uint8Array(32));
  const userId = new TextEncoder().encode(params.uid);

  try {
    const credential = (await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: {
          name: 'PresenzeQR',
          id: window.location.hostname,
        },
        user: {
          id: userId,
          name: params.email,
          displayName: params.displayName || params.email,
        },
        pubKeyCredParams: [
          { alg: -7, type: 'public-key' },
          { alg: -257, type: 'public-key' },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred',
        },
        timeout: 60000,
        attestation: 'none',
      },
    })) as PublicKeyCredential | null;

    if (!credential) {
      throw new Error('Registrazione biometrica non completata.');
    }

    const enrollment: BiometricEnrollment = {
      uid: params.uid,
      email: params.email,
      displayName: params.displayName || params.email,
      credentialIdB64: bufferToBase64Url(credential.rawId),
      createdAtMs: Date.now(),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(enrollment));
    return enrollment;
  } catch (err) {
    throw mapWebAuthnError(err);
  }
}

export async function verifyBiometricUnlock(
  enrollment: BiometricEnrollment
): Promise<boolean> {
  if (isBiometricIframeBlocked()) {
    throw new Error(
      'Verifica biometrica bloccata nel riquadro di anteprima: apri l’app direttamente in Safari o Chrome oppure esci e accedi con Email.'
    );
  }
  const supported = await isPlatformBiometricSupported();
  if (!supported) {
    throw new Error(
      'Verifica biometrica non disponibile su questo dispositivo.'
    );
  }

  const challenge = window.crypto.getRandomValues(new Uint8Array(32));
  const credentialId = base64UrlToBuffer(enrollment.credentialIdB64);

  try {
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge,
        rpId: window.location.hostname,
        allowCredentials: [
          {
            id: credentialId as unknown as BufferSource,
            type: 'public-key',
            transports: ['internal'],
          },
        ],
        userVerification: 'required',
        timeout: 60000,
      },
    });
    return Boolean(assertion);
  } catch (err) {
    throw mapWebAuthnError(err);
  }
}
