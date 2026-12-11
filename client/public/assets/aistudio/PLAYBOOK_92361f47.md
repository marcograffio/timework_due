# Playbook Operativo di Avvio e Sviluppo Progetto

Questo playbook guida passo dopo passo qualsiasi agente AI nella creazione di una nuova applicazione conforme all'architettura Core-First, dalla preparazione iniziale fino al rilascio delle funzionalità.

---

## Prima di Iniziare: Domande Iniziali all'Utente

Lo stack **Database & Autenticazione** è fissato su **Supabase (Auth + PostgreSQL)**. Prima di scrivere codice su una nuova idea di app, l'agente deve confermare 2 punti essenziali:
1. **Tipologia App**: È un'app basata su **Agenti AI** (triade completa + LLM + Playbook + Kill-Switch) oppure un'app **non-AI** (Core-First + Ruoli + Auto-Audit + GDPR)?
2. **Metodo Login Supabase & Ruolo Admin**: Quali provider di login attivare su Supabase (es. Email/Password, Google OAuth) e se serve il ruolo intermedio `Admin` oltre a `Superadmin` e `User`?

---

## Fase 0 — Setup Monorepo & Contratti Condivisi

**Obiettivo**: Creare l'ossatura tecnica pulita e tipizzata.

1. Creare la struttura:
   - `client/` (React + Vite + TypeScript, `tsconfig.json` con `"strict": true`)
   - `server/` (Node.js + Express + TypeScript, eseguito via `tsx`, `tsconfig.json` con `"strict": true`)
   - `shared/types.ts` (tutti i tipi condivisi API, ruoli, eventi sessione, audit, GDPR)
   - `playbooks/` (file di regole e istruzioni operative per il dominio)
2. Configurare nella root `package.json` lo script `dev` con `concurrently` per avviare client e server insieme:
   - Client in sviluppo sulla porta `3000` con proxy verso il server (es. `3001`) per `/api`, SSE e WebSocket.
   - Server in produzione che serve i file statici compilati del client sulla porta `3000`.
3. Verificare la compilazione iniziale:
   - `cd client && npx tsc --noEmit`
   - `cd server && npx tsc --noEmit`

---

## Fase 1A — Fondamenta: Supabase Auth, Ruoli & GDPR (STOP 1 PER TEST BROWSER)

**Obiettivo**: Mettere in piedi l'infrastruttura base funzionante su Supabase con utenti, permessi e consenso privacy.

### Componenti obbligatori del Passo 1A:
1. **Integrazione Supabase (Auth + PostgreSQL)**:
   - Adattatore dedicato in `server/adapters/supabase.adapter.ts` (zero import di `@supabase/supabase-js` dentro `server/core/`).
   - Uso esclusivo di `SUPABASE_SERVICE_ROLE_KEY` lato server; il client usa solo `SUPABASE_URL` e `SUPABASE_ANON_KEY` (o passa interamente dalle API `/api/*` del server).
   - Fornire all'utente lo **script SQL completo** (tabelle `profiles`, `gdpr_consents`, trigger su `auth.users` e policy Row Level Security) da eseguire nel SQL Editor di Supabase.
2. **Autenticazione e Ruoli (RBAC)**:
   - Login / Registrazione / Logout reali collegati a Supabase Auth.
   - Enforcement lato server dei ruoli (`SUPERADMIN`, `ADMIN` opzionale, `USER`).
   - Protezione esplicita di tutte le rotte riservate in base al ruolo.
3. **GDPR & Cookie Consent Nativi**:
   - Banner cookie prima di qualsiasi script/cookie non essenziale.
   - Salvataggio persistente della scelta su Supabase (`gdpr_consents`) con consenso granulare (necessari vs analisi/marketing).
   - Pagina/sezione informativa privacy e gestione revoca consenso.

### Gate di Uscita Passo 1A:
- [ ] Script SQL per Supabase consegnato e chiaro per l'utente.
- [ ] `npx tsc --noEmit` in `client/` -> **0 errori**
- [ ] `npx tsc --noEmit` in `server/` -> **0 errori**
- [ ] Zero `any` e zero `@ts-ignore`
- [ ] **STOP 1**: Presentare il Passo 1A all'utente in linguaggio semplice e attendere il test nel browser (registrazione, login, banner cookie) prima di passare al Passo 1B.

---

## Fase 1B — Governance & Superadmin Dashboard (STOP 2 PER TEST BROWSER)

**Obiettivo**: Aggiungere i controlli di sicurezza, tracciamento e amministrazione sopra le fondamenta del Passo 1A.

### Componenti obbligatori del Passo 1B:
1. **Auto-Audit Engine Minimale**:
   - Middleware/intercettore lato server che registra su Supabase (`audit_logs`) eventi critici (login, cambi ruolo, accessi negati, azioni admin, chiamate bloccate).
   - Filtro base anti-esposizione segreti (nessuna chiave API o token nei log o nelle risposte) e mascheramento dati sensibili (PII).
2. **Superadmin Dashboard Minimale**:
   - Visualizzazione utenti e assegnazione ruoli.
   - Consultazione Audit Log filtrabili.
   - *Se l'app è basata su Agenti AI, includere già da subito*:
     - Pannello **Kill-Switch** (blocco immediato globale o per singolo utente/sessione).
     - Contatore **Token & Costi** per sessione/utente.
     - Visualizzatore/Editor base dei **Playbook** di sistema.
   - Fornire l'eventuale script SQL aggiuntivo per le tabelle di governance (`audit_logs`, `playbooks`, `token_usage`, `kill_switch`).

### Gate di Uscita Passo 1B:
- [ ] `npx tsc --noEmit` in `client/` -> **0 errori**
- [ ] `npx tsc --noEmit` in `server/` -> **0 errori**
- [ ] Zero `any` e zero `@ts-ignore`
- [ ] **STOP 2**: Presentare il Passo 1B all'utente in linguaggio semplice e attendere il test nel browser della dashboard Superadmin prima di passare alla Fase 2.

---

## Fase 2 — Core Engine & Ports/Adapters (Una Funzionalità alla Volta)

Quando l'utente approva lo scheletro completo (1A + 1B), si costruisce la logica applicativa mantenendo isolato il `server/core/`:

1. **Definire le Porte (`server/core/ports.ts`)**:
   - Interfacce astratte per Persistenza (implementata da `supabase.adapter.ts`), LLM, RAG/Ricerca, Media/Audio, Sandbox Tool Execution ("Le Mani"), Playbook Loader, Vault.
   - Nessuna importazione di Express, SDK LLM o Supabase dentro `server/core/`.
2. **Implementare la Macchina a Stati (se Agente AI)**:
   - Stati rigidi: `idle` -> `running` -> `rescheduling` -> `terminated`.
   - Registro eventi **Log-Append**: `UserMessageEvent`, `AgentToolCallEvent`, `ToolResultEvent`, `AgentResponseChunkEvent`.
   - Streaming verso il client via SSE o WebSocket.
3. **Collegare gli Adattatori (`server/adapters/`)**:
   - Adattatore LLM (es. Gemini lato server con chiave in Vault/env).
   - Adattatore Supabase (`supabase.adapter.ts`) per persistenza e auth.
   - Adattatore Sandbox ("Le Mani") isolato con allowlist comandi/URL e senza accesso alle credenziali in chiaro.
   - Adattatore Playbook dinamico (lettura da `playbooks/*.md` o Supabase senza riavviare/ricompilare il Core).

---

## Fase 3 — Rafforzamento Auto-Audit, Playbook & Funzionalità Enterprise

Implementate progressivamente, **una funzionalità per turno**:
1. **Pipeline Auto-Audit completa**:
   - Scansione PII in ingresso/uscita prima dell'invio all'LLM.
   - Blocco immediato se vengono rilevate chiavi/password in chiaro.
   - Allowlist di rete e verifica policy cookie per eventuali ricerche esterne.
2. **Funzionalità Enterprise (se richieste dal progetto)**:
   - **Sub-Agent Orchestration**: agente coordinatore + sotto-agenti specializzati con contesti isolati.
   - **Outcomes su Rubriche**: verifica dei risultati contro criteri espliciti prima di chiudere il task.
   - **Memory & Dreaming Service**: estrazione preferenze/errori dai log storici nei momenti di inattività.
   - **Test di regressione automatici** sul Core Engine.

---

## Ciclo Standard per Ogni Nuova Richiesta (Dopo la v1)

Ogni volta che l'utente chiede una nuova funzionalità:
1. **Spiega in 3 righe** semplici cosa stai per fare.
2. **Aggiorna prima `shared/types.ts`** (e fornisci lo script SQL Supabase se servono nuove tabelle/colonne).
3. **Implementa la singola funzionalità** rispettando Core-First (Porte nel Core, Adattatori fuori).
4. **Esegui `npx tsc --noEmit`** in `client/` e `server/` (zero errori, zero `any`, zero `@ts-ignore`).
5. **Fermati e chiedi all'utente di testare** nel browser prima di procedere alla feature successiva.
