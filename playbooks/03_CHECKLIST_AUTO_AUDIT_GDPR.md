# Checklist Operativa Auto-Audit, Sicurezza, GDPR & TypeScript

Prima di dichiarare completato qualsiasi passo di sviluppo (Passo 1A, Passo 1B e feature successive), l'agente AI deve verificare tutti i controlli elencati qui sotto.

---

## 1. Gate TypeScript e Qualità Codice

- [ ] `"strict": true` attivo in `client/tsconfig.json` e `server/tsconfig.json`.
- [ ] `npx tsc --noEmit` eseguito in `client/` -> **0 errori**.
- [ ] `npx tsc --noEmit` eseguito in `server/` -> **0 errori**.
- [ ] Ricerca su tutto il codice di `any` e `@ts-ignore` / `@ts-expect-error` -> **0 occorrenze**.
- [ ] Tutti gli endpoint client/server usano i tipi condivisi da `shared/types.ts`.

---

## 2. Gate Architettura Core-First

- [ ] `server/core/` non importa librerie web (`express`), Supabase (`@supabase/supabase-js`) o SDK esterni (`@google/genai`, ecc.).
- [ ] Il Core comunica con l'esterno solo tramite interfacce astratte (Porte) e DTO immutabili.
- [ ] Nessuna logica di prompt o segreto applicativo è presente in `client/`.
- [ ] Per app AI: macchina a stati (`idle`, `running`, `rescheduling`, `terminated`) ed eventi Log-Append rispettati.

---

## 3. Gate Sicurezza, Supabase & Vault

- [ ] `SUPABASE_SERVICE_ROLE_KEY` presente **esclusivamente** lato server (`server/.env` / Vault) e mai nel codice client o nei log.
- [ ] Row Level Security (RLS) attiva su tutte le tabelle PostgreSQL di Supabase con policy verificate.
- [ ] Script SQL per Supabase consegnato all'utente in modo chiaro e completo.
- [ ] Nessuna API key, password o token segreto in chiaro nel codice sorgente, nei log o nelle risposte HTTP.
- [ ] Ogni rotta protetta verifica autenticazione e ruolo (`SUPERADMIN` / `ADMIN` / `USER`) lato server, non solo nascondendo bottoni nella UI.
- [ ] Eventuali richieste verso URL esterni o tool passano da una allowlist esplicita.
- [ ] Per app AI: il Kill-Switch globale e per-utente blocca immediatamente l'esecuzione nel Core Engine lato server.

---

## 4. Gate Privacy, GDPR & Cookie

- [ ] Banner Cookie visibile alla prima visita prima di attivare qualsiasi tracciamento non necessario.
- [ ] Scelta consenso salvata su Supabase con stato granulare (`necessaryCookies: true`, `analyticsCookies`, `marketingCookies`) e possibilità di modifica/revoca.
- [ ] Filtro PII attivo prima dell'invio di messaggi all'LLM e prima della scrittura degli Audit Log (mascheramento email, telefoni, codici fiscali, IBAN/carte).
- [ ] Audit Log immutabile per azioni sensibili (login, cambi ruolo, blocchi sicurezza, modifiche playbook, attivazione kill-switch).

---

## 5. Gate Comunicazione & Passi Piccoli

- [ ] Prima delle modifiche importanti è stata data una spiegazione semplice in massimo 3 righe.
- [ ] È stato costruito **un solo micro-step alla volta** (Passo 1A -> stop -> Passo 1B -> stop -> una feature alla volta).
- [ ] L'agente si è fermato chiedendo all'utente di testare l'app nel browser prima di proseguire.
