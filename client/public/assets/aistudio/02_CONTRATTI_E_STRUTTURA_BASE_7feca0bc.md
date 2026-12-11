# Contratti Dati e Struttura Base del Monorepo

Questo documento definisce lo standard di cartelle, configurazione TypeScript e contratti `shared/types.ts` da adottare all'avvio di ogni nuovo progetto con **Supabase (Auth + PostgreSQL)**.

---

## 1. Albero delle Cartelle Standard

```text
progetto-app/
├── package.json              # Script root con "concurrently" per avviare client + server
├── AGENT_RULES.md            # Regole operative dell'agente AI
├── PLAYBOOK.md               # Playbook passo-passo del progetto
├── playbooks/                # Manuali operativi e regole dinamiche di dominio
│   └── system-playbook.md
├── shared/
│   └── types.ts              # Contratti I/O immutabili condivisi tra client e server
├── client/
│   ├── package.json
│   ├── tsconfig.json         # "strict": true
│   ├── vite.config.ts        # Porta 3000 + proxy /api -> http://localhost:3001
│   ├── index.html
│   └── src/
│       ├── main.tsx
│       ├── App.tsx
│       ├── components/       # UI pura, banner GDPR, vista Superadmin, chat/stream
│       └── services/         # Client HTTP/SSE/WS tipizzato con shared/types.ts
└── server/
    ├── package.json
    ├── tsconfig.json         # "strict": true
    ├── index.ts              # Avvio Express (porta 3001 in dev, 3000 in prod)
    ├── core/                 # IL CERVELLO (zero import di Express/Supabase/SDK esterni)
    │   ├── engine.ts         # Macchina a stati + ciclo decisionale
    │   └── ports.ts          # Interfacce astratte (Porte)
    ├── adapters/             # LE MANI & SERVIZI (implementazioni concrete delle Porte)
    │   ├── llm.adapter.ts    # es. Gemini lato server
    │   ├── supabase.adapter.ts # Supabase Auth & PostgreSQL (usa SERVICE_ROLE_KEY solo qui)
    │   ├── sandbox.adapter.ts# Esecuzione tool isolata con allowlist
    │   └── playbook.adapter.ts
    └── audit/                # AUTO-AUDIT ENGINE
        ├── pii-filter.ts     # Mascheramento dati personali (GDPR)
        ├── vault-guard.ts    # Blocco segreti/API key in chiaro
        └── audit-logger.ts   # Scrittura immutabile AuditLogEntry su Supabase
```

---

## 2. Configurazione `tsconfig.json` Obbligatoria

Sia in `client/tsconfig.json` che in `server/tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "noImplicitAny": true,
    "strictNullChecks": true,
    "noUncheckedIndexedAccess": true,
    "skipLibCheck": true,
    "noEmit": true
  }
}
```

---

## 3. Contratti Condivisi di Partenza (`shared/types.ts`)

Ogni nuovo progetto parte da questi contratti base (estendibili senza usare mai `any`):

```typescript
export type UserRole = 'SUPERADMIN' | 'ADMIN' | 'USER';

export interface UserProfile {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: UserRole;
  readonly isSuspended: boolean;
  readonly createdAt: string;
}

export interface GdprConsentRecord {
  readonly userId: string | null;
  readonly necessaryCookies: true;
  readonly analyticsCookies: boolean;
  readonly marketingCookies: boolean;
  readonly updatedAt: string;
  readonly policyVersion: string;
}

export type AuditSeverity = 'INFO' | 'WARNING' | 'BLOCKED';

export interface AuditLogEntry {
  readonly id: string;
  readonly timestamp: string;
  readonly actorId: string | null;
  readonly actorRole: UserRole | 'SYSTEM';
  readonly action: string;
  readonly severity: AuditSeverity;
  readonly resource: string;
  readonly details: string;
}

// --- Sezione specifica per App basate su Agenti AI ---

export type AgentSessionState = 'idle' | 'running' | 'rescheduling' | 'terminated';

export type SessionEvent =
  | {
      readonly type: 'UserMessageEvent';
      readonly sessionId: string;
      readonly timestamp: string;
      readonly content: string;
    }
  | {
      readonly type: 'AgentToolCallEvent';
      readonly sessionId: string;
      readonly timestamp: string;
      readonly toolName: string;
      readonly payloadSummary: string;
    }
  | {
      readonly type: 'ToolResultEvent';
      readonly sessionId: string;
      readonly timestamp: string;
      readonly toolName: string;
      readonly success: boolean;
      readonly outputSummary: string;
    }
  | {
      readonly type: 'AgentResponseChunkEvent';
      readonly sessionId: string;
      readonly timestamp: string;
      readonly chunk: string;
      readonly isFinal: boolean;
    };

export interface TokenUsageRecord {
  readonly sessionId: string;
  readonly userId: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly estimatedCostUsd: number;
  readonly recordedAt: string;
}

export interface KillSwitchConfig {
  readonly globalKilled: boolean;
  readonly killedUserIds: readonly string[];
  readonly updatedBy: string;
  readonly updatedAt: string;
  readonly reason: string;
}

export interface PlaybookDocument {
  readonly id: string;
  readonly name: string;
  readonly format: 'markdown' | 'json';
  readonly content: string;
  readonly updatedAt: string;
  readonly active: boolean;
}
```
