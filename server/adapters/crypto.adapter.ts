import crypto from 'node:crypto';
import type {
  CryptoTotpPort,
  TokenSignerPort,
  TotpVerificationCheck,
} from '../core/ports.ts';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_DIGITS = 6;

export class NodeCryptoAdapter implements CryptoTotpPort, TokenSignerPort {
  private readonly signingKey: string;

  constructor(signingKey: string) {
    this.signingKey = signingKey;
  }

  private decodeBase32(input: string): Buffer {
    const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
    let bits = 0;
    let value = 0;
    const bytes: number[] = [];

    for (let i = 0; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (!ch) continue;
      const idx = BASE32_ALPHABET.indexOf(ch);
      if (idx === -1) continue;
      value = (value << 5) | idx;
      bits += 5;
      if (bits >= 8) {
        bytes.push((value >>> (bits - 8)) & 0xff);
        bits -= 8;
      }
    }
    return Buffer.from(bytes);
  }

  generateBase32Secret(byteLength = 20): string {
    const bytes = crypto.randomBytes(byteLength);
    let bits = 0;
    let value = 0;
    let output = '';
    for (let i = 0; i < bytes.length; i++) {
      const byteVal = bytes[i] ?? 0;
      value = (value << 8) | byteVal;
      bits += 8;
      while (bits >= 5) {
        output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31] ?? '';
        bits -= 5;
      }
    }
    if (bits > 0) {
      output += BASE32_ALPHABET[(value << (5 - bits)) & 31] ?? '';
    }
    return output;
  }

  computeTotpAtStep(seed: string, step: number): string {
    const key = this.decodeBase32(seed);
    if (key.length === 0) {
      throw new Error('Seed TOTP non valido');
    }
    const counterBuf = Buffer.alloc(8);
    const high = Math.floor(step / 0x100000000);
    const low = step >>> 0;
    counterBuf.writeUInt32BE(high, 0);
    counterBuf.writeUInt32BE(low, 4);

    const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
    const lastByte = hmac[hmac.length - 1] ?? 0;
    const offset = lastByte & 0x0f;
    const b0 = hmac[offset] ?? 0;
    const b1 = hmac[offset + 1] ?? 0;
    const b2 = hmac[offset + 2] ?? 0;
    const b3 = hmac[offset + 3] ?? 0;

    const binary =
      ((b0 & 0x7f) << 24) |
      ((b1 & 0xff) << 16) |
      ((b2 & 0xff) << 8) |
      (b3 & 0xff);

    const otp = binary % 10 ** TOTP_DIGITS;
    return String(otp).padStart(TOTP_DIGITS, '0');
  }

  verifyTotpWithTolerance(
    seed: string,
    code: string,
    timestampMs: number,
    periodSeconds: number,
    windowRadius = 1
  ): TotpVerificationCheck {
    const expectedStep = Math.floor(timestampMs / 1000 / periodSeconds);
    const normalized = code.trim();
    if (!/^\d{6}$/.test(normalized)) {
      return { valid: false, matchedStep: null, expectedStep };
    }

    for (let delta = -windowRadius; delta <= windowRadius; delta++) {
      const candidateStep = expectedStep + delta;
      if (candidateStep < 0) continue;
      const expected = this.computeTotpAtStep(seed, candidateStep);
      if (
        expected.length === normalized.length &&
        crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(normalized))
      ) {
        return { valid: true, matchedStep: candidateStep, expectedStep };
      }
    }

    return { valid: false, matchedStep: null, expectedStep };
  }

  signPayload(payloadObj: Record<string, unknown>): string {
    const encoded = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.signingKey)
      .update(encoded)
      .digest('base64url');
    return `${encoded}.${sig}`;
  }

  verifySignedPayload(token: string): Record<string, unknown> | null {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const encoded = parts[0];
    const sig = parts[1];
    if (!encoded || !sig) return null;

    const expectedSig = crypto
      .createHmac('sha256', this.signingKey)
      .update(encoded)
      .digest('base64url');
    const sigBuf = Buffer.from(sig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }

    try {
      const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Record<
        string,
        unknown
      >;
      if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }
}
