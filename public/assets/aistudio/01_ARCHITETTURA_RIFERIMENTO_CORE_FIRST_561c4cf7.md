# Architettura di Riferimento per Agenti AI Generici: Core-First Engine, Decoupling Modulare e Governance Compliance

Progettare ed eseguire in produzione applicazioni basate su agenti di intelligenza artificiale richiede un netto cambio di paradigma rispetto allo sviluppo di software tradizionale. Le architetture monolitiche o prive di un isolamento rigoroso tra logica di ragionamento dell'LLM ed esecuzione dei componenti accessori tendono a diventare fragili, difficili da sottoporre a manutenzione e vulnerabili sul piano della sicurezza.

Come documentato nell'esperienza di sviluppo dei Claude Managed Agents illustrata da Isabella He di Anthropic, le prime generazioni di software agente (basate su chiamate grezze a API di messaggistica) costringevano gli sviluppatori a gestire manualmente le primitive di ciclo dell'agente, la compattazione del contesto e le chiamate ai tool nello stesso livello applicativo. Questo approccio ha mostrato limiti invalicabili in termini di latenza, sicurezza e scalabilità. Per superare tali criticità, il presente documento definisce una Architettura di Riferimento Core-First, concepita per costruire applicazioni AI generiche, scalabili e sicure per qualsiasi settore industriale.

---

## 1. Principio Architetturale "Core-First" e Modello Hexagonal (Ports & Adapters)

Il pilastro fondamentale di questo progetto è la segregazione assoluta tra il nocciolo computazionale dell'agente (Core Engine) e tutti i servizi o le interfacce periferiche. Il Core Engine racchiude esclusivamente la logica di ragionamento, la macchina a stati finiti della sessione, la gestione delle regole applicative e l'orchestrazione decisionale.

Per garantire che le variazioni nei componenti accessori non incidano mai sul codice sorgente del Core, il sistema adotta l'architettura esagonale (Ports & Adapters).

```text
 +-----------------------------------------------------------------------+
 |                         FRONTEND & SUPERADMIN                         |
 |                    (REST API / WebSocket / SSE)                       |
 +-----------------------------------+-----------------------------------+
                                     |
                                     v
 +-----------------------------------+-----------------------------------+
 |                    CORE ENGINE (IL CERVELLO)                          |
 |                                                                       |
 |   +--------------------+  +------------------+  +-----------------+   |
 |   | Orchestratore LLM  |  | Macchina a Stati |  | Context Engine  |   |
 |   +--------------------+  +------------------+  +-----------------+   |
 |                                                                       |
 |   [ Porta Ricerca ]   [ Porta Media/Audio ]  [ Porta Playbooks ]      |
 +----------+----------------------+--------------------+----------------+
            |                      |                    |
            v                      v                    v
 +----------+----------+ +---------+----------+ +-------+----------------+
 | Adattatore RAG      | | Adattatore Video   | | Adattatore Rules       |
 | (Vector DB / Web)   | | & Audio (MP3/TTS)  | | & Playbook Engine    |
 +---------------------+ +--------------------+ +------------------------+
```

### Regole Rigide di Isolamento del Core

L'isolamento computazionale del Core viene garantito mediante tre direttive di progettazione del codice:

* **Inversione delle Dipendenze**: Il Core definisce soltanto interfacce astratte (Porte). I moduli esterni (Adattatori) implementano tali interfacce. Il Core non importa mai librerie specifiche di terze parti per database, framework web o SDK multimediali.
* **Standardizzazione dei Contratti I/O**: La comunicazione tra il Core e gli Adattatori avviene esclusivamente tramite oggetti DTO (Data Transfer Objects) immutabili e tipizzati.
* **Plug-and-Play dei Servizi Esterni**: La sostituzione di un provider di ricerca vettoriale, di un servizio di generazione video o di un motore TTS (Text-to-Speech) avviene configurando un nuovo Adattatore nel layer periferico, lasciando il codice del Core intatto ed inalterato.

---

## 2. Architettura Tripartita dell'Applicazione (Frontend, Backend, Superadmin)

Un'applicazione professionale basata su agenti si articola su tre livelli applicativi distinti ma interconnessi tramite protocolli di rete sicuri.

### Tabella Comparativa dei Livelli Applicativi

L'organizzazione dei tre livelli applicativi assicura una chiara separazione delle responsabilità tra fruizione dell'utente, orchestrazione dei calcoli e amministrazione di sistema.

| Livello Applicativo | Ruolo Principale | Tecnologie & Interfacce | Responsabilità Chiave |
| :--- | :--- | :--- | :--- |
| **Frontend (User UI)** | Interfaccia utente finale per l'interazione con l'agente. | React / Next.js / Mobile, WebSocket, EventSource (SSE). | Visualizzazione dello streaming di eventi, input utente, resa dei media (audio/video/grafici). |
| **Backend (Core Engine)** | Cuore pulsante dell'applicazione e runtime dell'agente. | Python 3.12 / FastAPI (o Node.js / Express + TypeScript `strict` in monorepo), Redis Event Bus, Docker/K8s. | Ciclo decisionale dell'LLM, gestione sessioni, isolamento sandbox, esecuzione tool. |
| **Superadmin Panel** | Dashboard di governance, monitoraggio e sicurezza. | Vue / React Admin, GraphQL / REST sicure, Audit Log Storage. | Tracciamento token/costi, gestione credenziali nei Vault, ispezione log di compliance, kill-switch sessioni. |

### Dettaglio dei Componenti

L'integrazione fluida tra i tre livelli si basa su una netta divisione delle competenze funzionali:

* **Backend Core Engine**: Gestisce l'intero ciclo di vita dell'agente. Riceve i messaggi dal Frontend, interroga il modello di intelligenza artificiale, valida le chiamate ai tool ed esegue i compiti in ambienti isolati.
* **User UI (Frontend)**: Non contiene alcuna logica di business o di prompt. Riceve uno stream di eventi dal Backend e si occupa esclusivamente di renderizzare la conversazione, le notifiche e i file generati.
* **Superadmin Panel**: Consente agli amministratori di sistema di osservare in tempo reale le sessioni attive, impostare tetti di spesa (budget token), ruotare le chiavi API nei Vault ed analizzare i report di audit generati dal modulo di auto-controllo.

---

## 3. Il Motore dell'Agente: Disaccoppiamento "Cervello" vs "Mani"

Riprendendo l'innovazione architetturale dei Claude Managed Agents presentata da Anthropic, la progettazione del motore dell'agente deve superare il vecchio modello in cui il ciclo dell'agente e l'esecuzione dei tool risiedevano nello stesso container.

### Il Pattern Decoupled Brain & Hands

Nelle architetture tradizionali, avviare un nuovo container di esecuzione ad ogni sessione utente causava una latenza elevata e rischi di sicurezza legati all'accesso in chiaro delle credenziali nel file system. Nel nuovo modello:

1. **Il Cervello (Agent Loop)**: Risiede nell'infrastruttura di Backend gestita. Esegue il ragionamento dell'LLM, la pianificazione e il controllo dello stato.
2. **Le Mani (Environment / Sandbox)**: Container isolati (che possono sfruttare l'approccio BYOC - Bring Your Own Compute) in cui vengono eseguite le azioni pratiche (script Python, comandi bash, query a database).

Come dimostrato dai dati prestazionali dei Managed Agents di Anthropic, questo disaccoppiamento consente di ridurre fino a oltre il 90% la latenza al primo token (Time to First Token - TTFT) sui percentili P95, garantendo al contempo un isolamento totale dei segreti.

```text
       +-------------------------------------------------------+
       |                 BACKEND CORE ENGINE                   |
       |                     (IL CERVELLO)                     |
       |                                                       |
       |  +-------------------------------------------------+  |
       |  |          Loop Decisionale LLM                   |  |
       |  +------------------------+------------------------+  |
       +---------------------------|---------------------------+
                                   |
             Richieste Tool        |    Risultati Esecuzione
             Cifrate e Validate    v    Sanitizzati
       +-------------------------------------------------------+
       |               CONTAINER SANDBOX (BYOC)                |
       |                      (LE MANI)                        |
       |                                                       |
       |  +--------------------+      +---------------------+  |
       |  |  Esecuzione Script |      |  Chiamate API/MCP   |  |
       |  +--------------------+      +---------------------+  |
       +-------------------------------------------------------+
```

### Gestione della Sessione tramite Log-Append ed Event Streaming

La comunicazione tra il cliente e l'agente non avviene tramite semplici scambi di richiesta/risposta in formato testo grezzo, ma mediante un'architettura basata su registro di eventi immutabile (Log-Append Architecture).

Ogni interazione produce eventi standardizzati:

* `UserMessageEvent`: messaggio inviato dall'utente.
* `AgentToolCallEvent`: intenzione dell'agente di invocare uno strumento.
* `ToolResultEvent`: esito restituito dal container di esecuzione.
* `AgentResponseChunkEvent`: frammento di risposta generato dall'LLM.

La macchina a stati finiti della sessione traccia transizioni rigorose tra quattro stati operativi:

1. `idle`: l'agente è in attesa di input.
2. `running`: il meccanismo di ragionamento o l'esecuzione di tool è in corso.
3. `rescheduling`: l'agente sta gestendo un retry o una ripresa dopo un'interruzione di rete o un evento da Webhook.
4. `terminated`: la sessione è stata conclusa e de-allocata in sicurezza.

---

## 4. Modulo Integrato di Auto-Controllo e Beta-Testing Continuo (Auto-Audit Engine)

Per garantire che l'applicazione sia costantemente pronta per l'ambiente di produzione (production-ready) e conforme ai requisiti operativi e di legge, l'architettura integra un modulo nativo di Auto-Controllo e Beta-Testing Continuo.

Questo modulo agisce come un supervisore automatizzato (Compliance & Operations Gatekeeper) che intercetta e analizza le azioni dell'agente prima che producano effetti esterni o risposte verso l'utente.

### Ambiti di Verifica dell'Auto-Controllo

```text
 +-------------------------------------------------------------------+
 |                  AUTO-CONTROL & BETA-TEST ENGINE                  |
 +-------------------------------------------------------------------+
   |                 |                   |                   |
   v                 v                   v                   v
+--------+       +-------+           +-------+           +-------+
| Privacy|       |Secur. |           |Cookie |           |Operat.|
| GDPR   |       |Vault  |           |Consent|           |Check  |
+--------+       +-------+           +-------+           +-------+
```

Il supervisore automatico presidia quattro pilastri della sicurezza e della conformità applicativa:

1. **Sicurezza e Credenziali (Vault Integration)**:
   * Verifica che nessuna API Key, password o token di accesso passi in chiaro nei log di sessione o nelle risposte rivolte all'utente.
   * Cifratura automatica e gestione delle credenziali tramite il servizio Vaults, separando lo storage dei segreti dall'ambiente di esecuzione dei tool.
2. **Protezione dei Dati Sensibili e Privacy (GDPR Compliance)**:
   * Scansione in tempo reale dei messaggi e dei file di contesto tramite filtri PII (Personally Identifiable Information).
   * Anonimizzazione o mascheramento preventivo di nomi, numeri di telefono, indirizzi email, dati bancari e codici fiscali prima dell'invio all'LLM.
3. **Gestione Cookie e Tracciamento Web**:
   * Controllo delle chiamate effettuate dai moduli di ricerca web o dagli scrapers integrati per verificare l'adempimento delle policy di consenso sui cookie e dei file `robots.txt`.
   * Verifica che la UI rispetti le normative relative all'acquisizione del consenso prima di impostare cookie di profilazione o tracciamento.
4. **Verifica Operativa e Test di Funzionalità (Beta-Test Automodulante)**:
   * Esecuzione autonoma di test di regressione sintetici prima del deployment di nuovi aggiornamenti.
   * Monitoraggio costante della finestra di contesto per prevenire fenomeni di degradazione o compattazione errata dei log.

### Algoritmo di Intercettazione del Modulo Auto-Audit

Prima dell'emissione di qualsiasi output o dell'esecuzione di qualsiasi chiamata di rete, l'evento attraversa la pipeline di controllo:

```text
[Evento Generato] 
       │
       ▼
┌─────────────────────────────────────────┐
│ Validazione PII & Privacy Filter        │ ──► (Se rileva dati sensibili: Mascheramento)
└─────────────────────────────────────────┘
       │
       ▼
┌─────────────────────────────────────────┐
│ Controllo Vault & Credenziali Cifrate   │ ──► (Se rilevate API key in chiaro: BLOCCO)
└─────────────────────────────────────────┘
       │
       ▼
┌─────────────────────────────────────────┐
│ Controllo Regole Cookie & Network Policy│ ──► (Se URL non in allowlist: BLOCCO)
└─────────────────────────────────────────┘
       │
       ▼
[Evento Approvato ed Eseguito]
```

---

## 5. Sistema Modulare di Playbook, Manuali e Regole di Progetto

Per mantenere il codice del Core completamente agnostico rispetto ai singoli casi d'uso aziendali, le istruzioni operative, i manuali di processo e i playbook di progetto vengono gestiti come risorse esterne disaccoppiate.

### Architettura dei Playbook e dei Manuali

Come sottolineato nelle dimostrazioni pratiche di Anthropic per gli agenti di Incident Response, l'efficacia di un agente dipende dalla sua capacità di accedere a runbook e guide operative senza che queste siano hard-coded nel prompt di sistema principale.

```text
 +-------------------------------------------------------------------+
 |                   REPOSITORY PLAYBOOK & MANUALI                   |
 +-------------------------------------------------------------------+
 |                                                                   |
 |  +-----------------------+  +----------------------------------+  |
 |  | Playbook Sicurezza.md |  | Manuale Operativo E-Commerce.md  |  |
 |  +-----------------------+  +----------------------------------+  |
 |  | Regole Cookie GDPR.json  |  | Procedure Incident Response.md   |  |
 |  +-----------------------+  +----------------------------------+  |
 +---------------------------------+---------------------------------+
                                   |
                                   | Iniezione Dinamica via API
                                   v
 +---------------------------------+---------------------------------+
 |                    CORE ENGINE (SESSION CONTEXT)                  |
 +-------------------------------------------------------------------+
```

### Caratteristiche del Sistema di Playbook

La gestione disaccoppiata delle regole garantisce flessibilità operativa e modularità:

* **Formato Standardizzato (Markdown / JSON Schema)**: I manuali e i playbook vengono scritti in file Markdown strutturati o definiti tramite schemi JSON rigidi.
* **Binding Dinamico per Progetto**: All'avvio di una sessione, l'applicazione associa all'Agente i Playbook specifici richiesti dal cliente o dal progetto corrente tramite la Files API o l'iniezione dinamica del contesto.
* **Aggiornamento a Caldo (Zero-Downtime)**: La modifica di un manuale procedurale o l'introduzione di una nuova regola di compliance non richiede alcuna ricompilazione o ridistribuzione del Core Engine. L'agente acquisisce immediatamente le nuove direttive alla sessione successiva.

---

## 6. Funzionalità Avanzate per Agenti Enterprise

Per elevare l'applicazione a uno standard di livello enterprise, il sistema eredita e formalizza i componenti avanzati presentati nel modello di gestione gestita di Anthropic.

### Componenti Avanzati dell'Architettura

L'infrastruttura integra quattro servizi avanzati per scalare le capacità operative dell'agente:

* **Sub-Agent Orchestration (Sistemi Multi-Agente)**: Un agente coordinatore (Orchestrator) scompone compiti complessi e li delega a sotto-agenti specializzati (es. sotto-agente per la ricerca web, sotto-agente per l'elaborazione video, sotto-agente per l'analisi dei log). Ogni sotto-agente lavora all'interno di una propria finestra di contesto dedicata, eliminando i colli di bottiglia computazionali.
* **Memory & Dreaming Service**: Integrazione di un servizio di background che analizza i log storici delle sessioni nei momenti di inattività dell'applicazione (dreaming process). Il servizio estrae in modo autonomo le preferenze degli utenti, le correzioni ricorrenti e i modelli di errore, aggiornando la memoria a lungo termine dell'agente.
* **Outcomes (Esecuzione Basata su Rubriche)**: Invece di limitarsi ad eseguire chiamate sequenziali ai tool, l'agente riceve una rubrica di valutazione dell'obiettivo (Outcome Rubric). L'agente pianifica le proprie azioni valutando autonomamente la rispondenza del lavoro svolto rispetto ai criteri fissati dalla rubrica prima di considerare completato il task.
* **MCP Tunnels & Private Networking**: Utilizzo di tunnel MCP (Model Context Protocol) per consentire all'agente di interagire in modo sicuro con server e risorse presenti all'interno di reti private aziendali senza esporre endpoint sulla rete pubblica.

---

## 7. Guida all'Implementazione e Roadmap di Rilascio

Per guidare il team di ingegneria nella realizzazione dell'applicazione, la tabella seguente definisce la roadmap di implementazione articolata in cinque fasi sequenziali.

### Roadmap di Sviluppo in 5 Fasi

La roadmap garantisce la costruzione progressiva del sistema partendo dal nucleo isolato fino al completamento dell'infrastruttura di governance.

| Fase | Denominazione | Attività Principali | Output Verificabile |
| :--- | :--- | :--- | :--- |
| **Fase 1** | **Core Engine Sandbox** | Sviluppo del ciclo dell'agente (TypeScript/Python), implementazione della macchina a stati finiti (`idle`, `running`, `terminated`) e contratti DTO. | Core Engine funzionante e testato con copertura elevata. |
| **Fase 2** | **Ports & Adapters Setup** | Creazione dell'adattatore RAG (ricerca), adattatori Media (Video/Audio MP3) e integrazione dei Vaults per le credenziali. | Moduli esterni collegati via interfacce astratte senza dipendenze dirette nel Core. |
| **Fase 3** | **Auto-Audit Engine** | Implementazione del filtro PII, controllo conformità privacy/GDPR, verifica policy cookie e blocco credenziali in chiaro. | Pipeline di auto-controllo attiva con intercettazione ed esito positivo sui test di sicurezza. |
| **Fase 4** | **Repository Playbook** | Sviluppo del sistema di iniezione dinamica dei Playbook e dei manuali in formato Markdown per progetto. | Possibilità di variare il comportamento dell'agente cambiando unicamente il file di Playbook associato. |
| **Fase 5** | **Triade Applicativa (UI & Admin)** | Costruzione del Frontend utente (WebSocket/SSE event streaming) e della Dashboard Superadmin per il controllo dei costi e sessioni. | Piattaforma completa pronta per il rilascio in ambiente di staging e produzione. |

---

## 8. Conclusioni Architetturali

Adottare una Architettura Core-First disaccoppiata assicura che l'applicazione mantenga nel tempo un'elevata stabilità, indipendenza dai fornitori di modelli e totale scalabilità. L'integrazione del motore di Auto-Controllo Continuo e del sistema di Playbook Modulari trasforma l'agente da semplice prototipo conversazionale a piattaforma enterprise pronta per operare in ambienti complessi nel pieno rispetto delle normative sulla privacy e della sicurezza dei dati.

---

## Appendice: Adattamento Operativo per Monorepo TypeScript (AI Studio / Web)

Quando si costruisce l'applicazione nell'ambiente monorepo TypeScript (`client/` + `server/` + `shared/`):
- **Backend Core Engine ("Il Cervello")**: Risiede in `server/core/` (zero dipendenze da Express, DB o SDK esterni) ed espone le **Porte**.
- **Adattatori & Sandbox ("Le Mani")**: Risiedono in `server/adapters/` (es. adattatore Gemini via `@google/genai` lato server, adattatore DB gestito, adattatore sandbox con allowlist per esecuzione controllata dei tool senza segreti in chiaro).
- **Contratti DTO**: Definiti in `shared/types.ts` (immutabili, `strict: true`, zero `any`).
- **Ordine di costruzione in AI Studio**: Prima si costruisce e si testa lo **Scheletro Base v1** (Auth, Ruoli, Superadmin minimale, GDPR/Cookie), poi si aggiungono una alla volta le funzionalità specifiche dell'applicazione.
