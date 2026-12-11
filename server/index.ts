import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { NodeCryptoAdapter } from './adapters/crypto.adapter.ts';
import {
  recordAuditLogServer,
  supabasePersistenceAdapter,
} from './adapters/supabase.adapter.ts';
import { AutoAuditLogger } from './audit/audit-logger.ts';
import { CoreDomainError, PresenzaCoreEngine } from './core/engine.ts';

export interface StartServerOptions {
  readonly port?: number;
  readonly mountViteDevMiddleware?: boolean;
}

function getSigningKey(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  return crypto.randomBytes(32).toString('hex');
}

function extractBearerToken(req: Request): string {
  const authHeader = req.headers.authorization || '';
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader);
  return bearerMatch?.[1]?.trim() || '';
}

function handleDomainError(res: Response, err: unknown, fallbackMessage: string): void {
  if (err instanceof CoreDomainError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  const message = err instanceof Error ? err.message : fallbackMessage;
  const statusCode =
    message.includes('Sessione') || message.includes('Permessi')
      ? 403
      : message.includes('esiste già')
        ? 409
        : message.includes('autorizzato')
          ? 403
          : 400;
  res.status(statusCode).json({ error: message });
}

export async function startServer(options?: StartServerOptions): Promise<void> {
  const isProd = process.env.NODE_ENV === 'production';
  const port = options?.port ?? (Number(process.env.PORT) || (isProd ? 3000 : 3001));
  const mountVite = options?.mountViteDevMiddleware ?? false;

  const cryptoAdapter = new NodeCryptoAdapter(getSigningKey());
  const autoAudit = new AutoAuditLogger(recordAuditLogServer);
  const core = new PresenzaCoreEngine({
    clock: { nowMs: () => Date.now() },
    crypto: cryptoAdapter,
    tokenSigner: cryptoAdapter,
    auditSink: autoAudit,
    persistence: supabasePersistenceAdapter,
  });

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ status: 'ok', timeMs: Date.now() });
  });

  app.get('/api/time', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(core.getAuthoritativeTime());
  });

  app.post('/api/auth/2fa/setup', (req: Request, res: Response) => {
    try {
      const body = req.body as { uid?: unknown; email?: unknown };
      const outcome = core.setupTwoFactor(body?.uid, body?.email);
      res.setHeader('Cache-Control', 'no-store');
      res.json(outcome);
    } catch (err) {
      handleDomainError(res, err, 'Errore configurazione 2FA.');
    }
  });

  app.post('/api/auth/2fa/verify', async (req: Request, res: Response) => {
    try {
      const body = req.body as { setupToken?: unknown; code?: unknown; uid?: unknown };
      const outcome = await core.verifyTwoFactor(body?.setupToken, body?.code, body?.uid);
      res.setHeader('Cache-Control', 'no-store');
      res.json(outcome);
    } catch (err) {
      handleDomainError(res, err, 'Errore verifica codice 2FA.');
    }
  });

  app.post('/api/totp/code', (req: Request, res: Response) => {
    try {
      const body = req.body as { seed?: unknown; timestampMs?: unknown };
      const outcome = core.generateTerminalTotp(body?.seed, body?.timestampMs);
      res.setHeader('Cache-Control', 'no-store');
      res.json(outcome);
    } catch (err) {
      handleDomainError(res, err, 'Seed TOTP non valido.');
    }
  });

  app.post('/api/attendance/validate-sync', async (req: Request, res: Response) => {
    try {
      const body = req.body as { punches?: unknown };
      const outcome = await core.validateAttendanceSyncBatch(body?.punches);
      res.setHeader('Cache-Control', 'no-store');
      res.json(outcome);
    } catch (err) {
      handleDomainError(res, err, 'Lista timbrature non valida.');
    }
  });

  app.post('/api/admin/provision-employee', async (req: Request, res: Response) => {
    try {
      const bearerToken = extractBearerToken(req);
      if (!bearerToken) {
        res.status(401).json({ error: 'Autenticazione richiesta per creare account dipendente.' });
        return;
      }

      const body = req.body as {
        email?: unknown;
        tempPassword?: unknown;
        displayName?: unknown;
        companyId?: unknown;
      };
      const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
      const tempPassword = typeof body?.tempPassword === 'string' ? body.tempPassword : '';
      const displayName =
        typeof body?.displayName === 'string' ? body.displayName.trim().slice(0, 120) : '';
      const companyId =
        typeof body?.companyId === 'string' ? body.companyId.trim().slice(0, 128) : undefined;

      const outcome = await core.provisionEmployeeAccount({
        bearerToken,
        email,
        tempPassword,
        displayName,
        companyId,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.json(outcome);
    } catch (err) {
      handleDomainError(res, err, 'Errore nella creazione dell’account dipendente.');
    }
  });

  app.post('/api/auth/bootstrap-superadmin', async (req: Request, res: Response) => {
    try {
      const body = req.body as { email?: unknown; password?: unknown };
      const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body?.password === 'string' ? body.password : '';
      const outcome = await core.bootstrapSuperadminAccount({ email, password });
      res.setHeader('Cache-Control', 'no-store');
      res.json(outcome);
    } catch (err) {
      handleDomainError(res, err, 'Errore attivazione account Superadmin.');
    }
  });

  app.post('/api/employee/link-history', async (req: Request, res: Response) => {
    try {
      const bearerToken = extractBearerToken(req);
      if (!bearerToken) {
        res.status(401).json({ error: 'Autenticazione richiesta.' });
        return;
      }
      const outcome = await core.linkEmployeeHistory(bearerToken);
      res.setHeader('Cache-Control', 'no-store');
      res.json(outcome);
    } catch (err) {
      handleDomainError(res, err, 'Errore collegamento storico dipendente.');
    }
  });

  app.post('/api/gdpr/consent', async (req: Request, res: Response) => {
    try {
      const bearerToken = extractBearerToken(req);
      if (!bearerToken) {
        res.status(401).json({ error: 'Autenticazione richiesta.' });
        return;
      }
      const body = req.body as {
        analyticsCookies?: unknown;
        marketingCookies?: unknown;
        policyVersion?: unknown;
      };
      const outcome = await core.saveAuthenticatedGdprConsent(bearerToken, {
        analyticsCookies: Boolean(body?.analyticsCookies),
        marketingCookies: Boolean(body?.marketingCookies),
        policyVersion:
          typeof body?.policyVersion === 'string' ? body.policyVersion : '2026.1',
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json(outcome);
    } catch (err) {
      handleDomainError(res, err, 'Errore salvataggio consenso GDPR.');
    }
  });

  app.post('/api/audit/log', async (req: Request, res: Response) => {
    try {
      const bearerToken = extractBearerToken(req);
      if (!bearerToken) {
        res.status(401).json({ error: 'Autenticazione richiesta.' });
        return;
      }
      const body = req.body as {
        action?: unknown;
        severity?: unknown;
        resource?: unknown;
        details?: unknown;
        companyId?: unknown;
      };
      const action = typeof body?.action === 'string' ? body.action : 'EVENT';
      const severity =
        body?.severity === 'WARNING' || body?.severity === 'BLOCKED'
          ? body.severity
          : 'INFO';
      const resource = typeof body?.resource === 'string' ? body.resource : 'system';
      const details = typeof body?.details === 'string' ? body.details : '-';
      const companyId = typeof body?.companyId === 'string' ? body.companyId : null;

      await core.recordAuthenticatedAuditEvent(bearerToken, {
        action,
        severity,
        resource,
        details,
        companyId,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true });
    } catch (err) {
      handleDomainError(res, err, 'Errore registrazione audit log.');
    }
  });

  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Errore interno del server';
    res.status(500).json({ error: message });
  });

  const isStaticAssetRequest = (reqPath: string): boolean => {
    const cleanPath = reqPath.split('?')[0]?.toLowerCase() ?? '';
    if (cleanPath.startsWith('/assets/')) return true;
    return /\.(?:css|js|mjs|map|png|jpg|jpeg|gif|webp|svg|ico|json|webmanifest|woff|woff2|ttf|txt|xml)$/.test(
      cleanPath
    );
  };

  const rootDir = path.resolve(import.meta.dirname, '..');
  const distDir = path.resolve(rootDir, 'dist');

  if (isProd) {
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
  } else if (mountVite) {
    const clientConfigPath = path.resolve(rootDir, 'client/vite.config.ts');
    const vite = await createViteServer({
      configFile: clientConfigPath,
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
        const indexPath = path.resolve(rootDir, 'client/index.html');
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

  app.listen(port, '0.0.0.0', () => {
    console.log(`PresenzaQR API server listening on http://0.0.0.0:${port}`);
  });
}

const isMainModule =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (isMainModule) {
  void startServer();
}
