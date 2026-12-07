import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';

const PORT = 3000;
const TERMINAL_TOTP_PERIOD_SECONDS = 20;
const AUTH_2FA_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;
const MAX_CLOCK_DRIFT_MS = 120_000; // 2 minutes tolerance
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const EPHEMERAL_SIGNING_KEY =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

function decodeBase32(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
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

function generateBase32Secret(byteLength = 20): string {
  const bytes = crypto.randomBytes(byteLength);
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function signPayload(payloadObj: Record<string, unknown>): string {
  const encoded = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', EPHEMERAL_SIGNING_KEY)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySignedPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', EPHEMERAL_SIGNING_KEY)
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

function computeTotpAtStep(seed: string, step: number): string {
  const key = decodeBase32(seed);
  if (key.length === 0) {
    throw new Error('Seed TOTP non valido');
  }
  const counterBuf = Buffer.alloc(8);
  const high = Math.floor(step / 0x100000000);
  const low = step >>> 0;
  counterBuf.writeUInt32BE(high, 0);
  counterBuf.writeUInt32BE(low, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const otp = binary % 10 ** TOTP_DIGITS;
  return String(otp).padStart(TOTP_DIGITS, '0');
}

function verifyTotpWithTolerance(
  seed: string,
  code: string,
  timestampMs: number,
  periodSeconds: number,
  windowRadius = 1
): { valid: boolean; matchedStep: number | null; expectedStep: number } {
  const expectedStep = Math.floor(timestampMs / 1000 / periodSeconds);
  const normalized = code.trim();
  if (!/^\d{6}$/.test(normalized)) {
    return { valid: false, matchedStep: null, expectedStep };
  }

  for (let delta = -windowRadius; delta <= windowRadius; delta++) {
    const candidateStep = expectedStep + delta;
    if (candidateStep < 0) continue;
    const expected = computeTotpAtStep(seed, candidateStep);
    if (
      expected.length === normalized.length &&
      crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(normalized))
    ) {
      return { valid: true, matchedStep: candidateStep, expectedStep };
    }
  }

  return { valid: false, matchedStep: null, expectedStep };
}

interface SyncPunchPayload {
  id: string;
  employeeId: string;
  terminalId: string;
  timestampMs: number;
  rawDeviceTimestampMs?: number;
  anchoredServerOffsetMs?: number;
  lastKnownServerTimeMs?: number;
  totpCode: string;
  totpSeed: string;
  totpVerifiedLocally?: boolean;
  totpRequired?: boolean;
  isMockGps?: boolean;
  clockTamperedLocally?: boolean;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  // Authoritative server time endpoint for clock anchoring
  app.get('/api/time', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const now = Date.now();
    res.json({
      serverTimeMs: now,
      iso: new Date(now).toISOString(),
      totpPeriodSeconds: TERMINAL_TOTP_PERIOD_SECONDS,
    });
  });

  // Registration 2FA (Doppia Verifica) setup endpoint: issues Base32 secret + otpauth URI + signed setup token
  app.post('/api/auth/2fa/setup', (req: Request, res: Response) => {
    const body = req.body as { uid?: unknown; email?: unknown };
    const uid = typeof body?.uid === 'string' ? body.uid.trim().slice(0, 128) : '';
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase().slice(0, 150) : '';
    if (!uid || !email || !email.includes('@')) {
      res.status(400).json({ error: 'Dati utente non validi per configurare la doppia verifica 2FA.' });
      return;
    }

    const secret = generateBase32Secret(20);
    const label = encodeURIComponent(`PresenzaQR:${email}`);
    const issuer = encodeURIComponent('PresenzaQR');
    const otpauthUri = `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=${AUTH_2FA_PERIOD_SECONDS}`;
    const setupToken = signPayload({
      uid,
      email,
      secret,
      exp: Date.now() + 15 * 60 * 1000,
    });

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      secret,
      otpauthUri,
      setupToken,
      periodSeconds: AUTH_2FA_PERIOD_SECONDS,
    });
  });

  // Registration 2FA (Doppia Verifica) verification endpoint
  app.post('/api/auth/2fa/verify', (req: Request, res: Response) => {
    const body = req.body as { setupToken?: unknown; code?: unknown; uid?: unknown };
    const setupToken = typeof body?.setupToken === 'string' ? body.setupToken.trim() : '';
    const code = typeof body?.code === 'string' ? body.code.replace(/\D/g, '').slice(0, 6) : '';
    const uid = typeof body?.uid === 'string' ? body.uid.trim() : '';

    if (!setupToken || code.length !== 6) {
      res.status(400).json({ error: 'Inserisci un codice di verifica a 6 cifre valido.' });
      return;
    }

    const payload = verifySignedPayload(setupToken);
    if (!payload || typeof payload.secret !== 'string' || typeof payload.uid !== 'string') {
      res.status(400).json({ error: 'Sessione di verifica 2FA scaduta o non valida. Genera un nuovo codice.' });
      return;
    }

    if (uid && payload.uid !== uid) {
      res.status(403).json({ error: 'Token 2FA non corrispondente all’utente autenticato.' });
      return;
    }

    const check = verifyTotpWithTolerance(
      payload.secret,
      code,
      Date.now(),
      AUTH_2FA_PERIOD_SECONDS,
      1
    );

    if (!check.valid) {
      res.status(400).json({ error: 'Codice 2FA a 6 cifre errato o scaduto. Riprova.' });
      return;
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      verified: true,
      verifiedAtIso: new Date().toISOString(),
    });
  });

  // Generate current 6-digit TOTP code for a terminal/employee seed
  app.post('/api/totp/code', (req: Request, res: Response) => {
    const body = req.body as { seed?: unknown; timestampMs?: unknown };
    if (
      typeof body?.seed !== 'string' ||
      body.seed.length < 8 ||
      body.seed.length > 128 ||
      !/^[A-Za-z2-7]+$/.test(body.seed.trim().toUpperCase())
    ) {
      res.status(400).json({ error: 'Seed TOTP non valido' });
      return;
    }

    const nowMs =
      typeof body.timestampMs === 'number' && Number.isFinite(body.timestampMs) && body.timestampMs > 0
        ? body.timestampMs
        : Date.now();

    const step = Math.floor(nowMs / 1000 / TERMINAL_TOTP_PERIOD_SECONDS);
    const elapsedInStep = Math.floor(nowMs / 1000) % TERMINAL_TOTP_PERIOD_SECONDS;
    const remainingSeconds = TERMINAL_TOTP_PERIOD_SECONDS - elapsedInStep;
    const code = computeTotpAtStep(body.seed.trim().toUpperCase(), step);

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      code,
      step,
      remainingSeconds,
      periodSeconds: TERMINAL_TOTP_PERIOD_SECONDS,
      serverTimeMs: Date.now(),
    });
  });

  // Validate online/offline queued punches on server sync
  app.post('/api/attendance/validate-sync', (req: Request, res: Response) => {
    const body = req.body as { punches?: unknown };
    if (!Array.isArray(body?.punches) || body.punches.length === 0 || body.punches.length > 100) {
      res.status(400).json({ error: 'Lista timbrature non valida' });
      return;
    }

    const serverNowMs = Date.now();
    const results = body.punches.map((rawItem: unknown) => {
      const item = rawItem as Partial<SyncPunchPayload>;
      const id = typeof item.id === 'string' ? item.id.slice(0, 128) : '';
      const timestampMs =
        typeof item.timestampMs === 'number' && Number.isFinite(item.timestampMs)
          ? item.timestampMs
          : 0;
      const totpCode = typeof item.totpCode === 'string' ? item.totpCode.trim() : '';
      const totpSeed = typeof item.totpSeed === 'string' ? item.totpSeed.trim().toUpperCase() : '';
      const totpRequired = typeof item.totpRequired === 'boolean' ? item.totpRequired : true;

      if (
        !id ||
        timestampMs <= 0 ||
        (totpRequired && (!/^\d{6}$/.test(totpCode) || !/^[A-Z2-7]{8,128}$/.test(totpSeed)))
      ) {
        return {
          id,
          accepted: false,
          blocked: true,
          validationStatus: 'anomalous' as const,
          anomalyReasons: [
            totpRequired
              ? 'Payload timbratura o codice TOTP incompleto'
              : 'Payload timbratura incompleto',
          ],
          clockTampered: false,
          totpVerified: false,
        };
      }

      if (item.isMockGps === true) {
        return {
          id,
          accepted: false,
          blocked: true,
          validationStatus: 'anomalous' as const,
          anomalyReasons: ['Posizione GPS simulata (Mock/Fake GPS) rilevata e bloccata'],
          clockTampered: false,
          totpVerified: false,
        };
      }

      const anomalyReasons: string[] = [];
      let clockTampered = Boolean(item.clockTamperedLocally);

      if (timestampMs > serverNowMs + MAX_CLOCK_DRIFT_MS) {
        clockTampered = true;
        anomalyReasons.push("Orario dispositivo nel futuro rispetto all'ora server");
      }

      if (
        typeof item.lastKnownServerTimeMs === 'number' &&
        Number.isFinite(item.lastKnownServerTimeMs) &&
        item.lastKnownServerTimeMs > 0 &&
        timestampMs < item.lastKnownServerTimeMs - 30_000
      ) {
        clockTampered = true;
        anomalyReasons.push("Orario dispositivo retrodatato rispetto all'ultima ora server nota");
      }

      if (
        typeof item.anchoredServerOffsetMs === 'number' &&
        Number.isFinite(item.anchoredServerOffsetMs) &&
        Math.abs(item.anchoredServerOffsetMs) > MAX_CLOCK_DRIFT_MS
      ) {
        clockTampered = true;
        anomalyReasons.push(
          `Scostamento orologio dispositivo sospetto (${Math.round(item.anchoredServerOffsetMs / 1000)}s rispetto al server)`
        );
      }

      let totpVerified = false;
      if (totpRequired) {
        const totpCheck = verifyTotpWithTolerance(
          totpSeed,
          totpCode,
          timestampMs,
          TERMINAL_TOTP_PERIOD_SECONDS,
          1
        );
        if (!totpCheck.valid && !item.totpVerifiedLocally) {
          return {
            id,
            accepted: false,
            blocked: true,
            validationStatus: 'anomalous' as const,
            anomalyReasons: ['Codice a 6 cifre non valido per il timestamp originale'],
            clockTampered,
            totpVerified: false,
          };
        }
        if (!totpCheck.valid && item.totpVerifiedLocally) {
          anomalyReasons.push('Verifica TOTP locale non coerente con l’ora server ancorata');
        }
        totpVerified = totpCheck.valid;
      }

      const validationStatus = anomalyReasons.length > 0 ? 'anomalous' : 'valid';
      return {
        id,
        accepted: true,
        blocked: false,
        validationStatus,
        anomalyReasons,
        clockTampered,
        totpVerified,
        serverVerifiedAtMs: serverNowMs,
      };
    });

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      serverTimeMs: serverNowMs,
      results,
    });
  });

  // API error handler
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Errore interno del server';
    res.status(500).json({ error: message });
  });

  const isStaticAssetRequest = (reqPath: string): boolean => {
    const cleanPath = reqPath.split('?')[0].toLowerCase();
    if (cleanPath.startsWith('/assets/')) return true;
    return /\.(?:css|js|mjs|map|png|jpg|jpeg|gif|webp|svg|ico|json|webmanifest|woff|woff2|ttf|txt|xml)$/.test(
      cleanPath
    );
  };

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(import.meta.dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath).toLowerCase();
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'registersw.js' ||
            base === 'manifest.webmanifest'
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('/{*splat}', (req: Request, res: Response) => {
      if (isStaticAssetRequest(req.path)) {
        res.status(404).type('text/plain').send('Asset not found');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);

    app.use(async (req: Request, res: Response, next: NextFunction) => {
      if (
        req.method !== 'GET' ||
        req.originalUrl.startsWith('/api') ||
        isStaticAssetRequest(req.path)
      ) {
        next();
        return;
      }
      try {
        const indexPath = path.resolve(import.meta.dirname, 'index.html');
        const rawHtml = await fs.promises.readFile(indexPath, 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
        res
          .status(200)
          .set({
            'Content-Type': 'text/html',
            'Cache-Control': 'no-cache, no-store, must-revalidate',
          })
          .end(transformed);
      } catch (e) {
        next(e);
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PresenzaQR server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
