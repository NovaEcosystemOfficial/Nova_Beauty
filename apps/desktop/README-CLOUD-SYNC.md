# Beauty&Souls Cloud — sincronizzazione desktop

Collegamento del gestionale desktop (Electron + SQLite) all'account
Beauty&Souls della PWA. Da **Impostazioni → Account** (prima voce, pannello **Account Beauty&Souls Cloud**) si accede
con email e password dell'account e i dati si sincronizzano in entrambe le
direzioni: automaticamente ogni 60 secondi, subito dopo l'accesso, e con il
pulsante **Sincronizza ora**.

## Cosa si sincronizza

| Entità | Direzione | Note |
| --- | --- | --- |
| Clienti | ↔ | inclusi allergie, controindicazioni, note salute, preferenze, data richiamo (in `profile_json`) |
| Servizi | ↔ | descrizione, richiamo dopo N giorni e consumi in `meta_json` |
| Appuntamenti | ↔ | stato, cabina, operatrice, pacchetto collegato, promemoria; completare un appuntamento scala seduta e magazzino lato server una sola volta, poi il pull aggiorna il desktop |
| Operatrici | ↔ | nessuna scrittura UI desktop: push via diff-scan, pull completo |
| Pacchetti sedute | ↔ | nuova tabella locale `packages`; nessuna UI desktop dedicata in questa fase |
| Prodotti magazzino | ↔ | marca, fornitore, scorta target, prezzo vendita, barcode in `meta_json` |
| Fornitori | ↔ | WhatsApp, sito e indirizzo in `meta_json` |

**Fuori da questa fase** (restano solo sul computer): movimenti di magazzino
(la quantità prodotto si sincronizza, lo storico movimenti no), diario
cliente, report, profilo centro, categorie, notifiche, backup.

## Architettura

```
Renderer (CloudSyncCenter)
  └─ window.novaBeauty.cloud  (preload, contextBridge)
       └─ IPC nb:cloud:status|login|logout|syncNow|conflicts|resolveConflict
            └─ electron/main/cloudSync.ts  (CloudSyncService, main process)
                 ├─ auth Firebase REST (config da GET /api/desktop/config)
                 ├─ GET/POST /api/desktop/sync  (Bearer idToken)
                 └─ SQLite: sync_queue, sync_state, tabelle di dominio
Mapper puri: src/cloud/mappers.ts · logica coda: src/cloud/queueLogic.ts
```

- **Credenziali**: la password non viene mai salvata. Il refresh token è
  cifrato con Electron `safeStorage` (DPAPI su Windows) in
  `userData/beautysouls-cloud-session.json`; l'idToken vive solo in memoria
  nel main process e non raggiunge mai il renderer. Se la cifratura non è
  disponibile sul sistema, la sessione non viene salvata su disco (nuovo
  accesso a ogni avvio, segnalato in UI).
- **Server**: default `https://nova-beauty-seven.vercel.app`, modificabile
  in *Opzioni avanzate* del pannello (https obbligatorio, http solo
  localhost) e persistito in `sync_state.cloudBaseUrl`.
- **Timeout** 15s per richiesta; errori in italiano (credenziali errate,
  rete assente, sessione scaduta con refresh automatico e un retry su 401).

### Flusso di sincronizzazione

1. **Diff-scan**: accoda le righe mai sincronizzate (`cloud_updated_at`
   assente) o modificate dopo l'ultima versione cloud nota. Copre i dati
   preesistenti al primo collegamento, operatori/pacchetti (senza hook) e
   scritture che saltano gli hook (es. rinomina fornitore sui prodotti).
2. **Push**: la coda `sync_queue` (alimentata anche in tempo reale dagli
   hook dei repository clienti/appuntamenti/servizi/magazzino/fornitori)
   viene inviata a batch di 100 con `baseUpdatedAt` = ultima versione cloud
   nota. Risultati: `applied` (riga marcata `synced`, `updated_at` allineato
   alla versione server), `conflict` (vedi sotto), `error` (riprova ai sync
   successivi, dopo 5 tentativi la voce va in stato errore e si risolve
   dalla UI).
3. **Pull**: snapshot completo `GET /api/desktop/sync`, upsert per id.
   **Non cancella mai** righe locali assenti nel cloud (primo collegamento
   non distruttivo: i dati locali nuovi restano e vengono spinti). Le righe
   con modifiche in coda o in conflitto non vengono sovrascritte dal pull.
   Il flag `applyingRemote` impedisce il loop pull → coda.

### Conflitti

Se la stessa voce cambia sul computer e nel cloud, il server risponde
`conflict` con la sua versione (`serverData`, conservata in `sync_queue`).
Nel pannello compaiono entrambe le versioni con due scelte:

- **Usa cloud**: applica la versione cloud in locale (se nel cloud la voce
  è stata eliminata, viene eliminata anche in locale).
- **Forza locale**: re-accoda con `baseUpdatedAt` = versione cloud corrente
  e sincronizza subito, sovrascrivendo il cloud.

Le eliminazioni locali partono con `baseUpdatedAt: null` (la riga non
esiste più quando l'hook scatta): se nel frattempo la voce è cambiata nel
cloud, arriva un conflitto da risolvere come sopra invece di una
cancellazione silenziosa.

### Cambio account

Accedendo con un account diverso sullo stesso computer, la coda del vecchio
account viene scartata (non deve finire nel nuovo) e le righe locali tornano
a `local`: al primo sync vengono trattate come dati nuovi del nuovo account.

## Schema locale (migrazione idempotente, schema v8)

- Nuove tabelle: `packages`, `sync_queue` (entity, id, op, payload_json,
  base_updated_at, state pending/conflict/error, server_data_json,
  server_updated_at, created_at, attempts, last_error), `sync_state`
  (lastSyncAt, accountUid, accountEmail, cloudBaseUrl).
- Colonne `cloud_updated_at` + `sync_status` su clients, appointments,
  services, operators, products, suppliers, packages.
- Appuntamenti: `package_id`, `package_name`, `reminder_minutes`.
  Operatori: `member_uid`.
- Date appuntamento: il campo cloud `date` è ISO UTC; la conversione usa
  l'ora di parete **Europe/Rome** e il campo dedicato `startTime` ha
  precedenza in lettura. Status: `prenotato/confermato/completato/annullato`
  ↔ `Prenotato/Confermato/Completato/Annullato`. Operatore:
  `attivo/inattivo` ↔ `active/inactive` (altri valori passano invariati).

## Collaudo manuale

Prerequisiti: account Beauty&Souls esistente nella PWA con qualche dato
(cliente, servizio, appuntamento, pacchetto).

1. Avvia il desktop (`npm run dev` in `apps/desktop`), apri
   **Impostazioni → Beauty&Souls Cloud**.
   - Attenzione: se hai caricato i **dati di esempio** sul computer, al
     primo collegamento verranno spinti nel cloud come dati veri. Per il
     collaudo usa un profilo pulito o accetta che finiscano nell'account
     di prova.
2. Accedi con email/password dell'account PWA → stato "Collegato",
   ultima sincronizzazione valorizzata, coda a 0.
3. Verifica in agenda/clienti/servizi che i dati della PWA siano arrivati.
4. Crea un cliente sul desktop → entro 60s (o *Sincronizza ora*) deve
   comparire nella PWA. Modificalo nella PWA → entro 60s si aggiorna sul
   desktop.
5. Completa un appuntamento con pacchetto dal desktop → sedute rimanenti
   e quantità magazzino si aggiornano lato server e tornano col pull.
6. Conflitto: scollega la rete, modifica lo stesso cliente su desktop e
   PWA (telefono), ricollega e sincronizza → compare il conflitto;
   prova sia *Usa cloud* sia *Forza locale* (due voci diverse).
7. Esci e riavvia l'app: la sessione resta collegata (refresh token
   cifrato). Password errata → messaggio "Email o password errate".

## Test e verifiche

```bash
cd apps/desktop
npm install
npm test          # vitest: mapper, logica coda, engine con server fake
npm run typecheck
npm run build
```

I test dell'engine (`electron/main/cloudSync.test.ts`) usano un server fake
in-process che implementa il contratto `/api/desktop/*`: nessun accesso di
rete e nessuna credenziale reale. Il collaudo contro la produzione resta
quello manuale qui sopra.

## Build Windows (PC di Fabio)

Su Linux il packaging Windows non è stato eseguito: manca Wine (richiesto da
electron-builder per NSIS) e non è stato scaricato. Sul PC Windows:

```powershell
cd <cartella-repo>\apps\desktop
npm install
npm test
npm run typecheck
npm run dist:win
```

`dist:win` esegue build + electron-builder (target NSIS e portable x64 da
`electron-builder.yml`); gli installer finiscono in `apps\desktop\dist\`.
Requisiti: Node.js LTS e, se la ricompilazione del modulo nativo
`better-sqlite3` per Electron lo richiede, Python 3 e Visual Studio Build
Tools ("Desktop development with C++"). In alternativa, prima di
`dist:win`: `npx electron-builder install-app-deps`.

## Fix dal collaudo PC Fabio (31 dicembre 2026)

- **better-sqlite3 / NODE_MODULE_VERSION**: se `npm install` compila il modulo nativo per Node di sistema (es. Node 24 = 137) Electron 33 richiede 130 e il DB non parte. Ora `postinstall` esegue `electron-builder install-app-deps` e c'è lo script manuale:
  ```powershell
  npm install
  npm run rebuild:native
  npm run dev
  ```
  Se `npm install` era già stato fatto prima di questo fix, basta `npm run rebuild:native` e riavviare. SQLite va considerato funzionante solo quando il log main dice `DataEngine ready` e una creazione cliente/appuntamento riesce.
- **Finestra**: dimensioni adattate all'area utile dello schermo (`screen.getPrimaryDisplay().workAreaSize`), mai oltre il display (schermo 1536x864 incluso), centrata.
- **Data reale**: agenda e header usano la data/ora correnti; `dayOffset` è calcolato da `dateIso` rispetto a oggi, niente più 5 agosto 2026 fisso.


## Aggiornare il PC e trovare il login

Il login è la **prima voce** delle Impostazioni: **Account**. Le vecchie
sezioni Nova/Integrazioni e le card demo sono state rimosse: il cloud
reale è l'Account Beauty&Souls Cloud qui sopra.

```powershell
cd C:\project\beautysouls_desktop
git checkout feature/beautysouls-desktop-cloud
git pull
cd apps\desktop
npm install
npm run rebuild:native
npm run dev
```

Verifica nei log `DataEngine ready`, poi apri **Impostazioni → Account** e
accedi con email e password della titolare.

### Data appuntamento modificabile

Nel quick create **Nuovo appuntamento** il campo **Data** è un selettore data
modificabile: parte da oggi (Europe/Rome), oppure dal giorno selezionato in
agenda quando il drawer viene aperto da lì. La data scelta viene salvata come
`dateIso` in SQLite e sincronizzata nel cloud con l'orario Europe/Rome; anche
la modifica appuntamento da agenda/dettaglio permette di cambiare giorno.

## Invito dipendente desktop → PWA

Da **Studio → Team → Dipendenti PWA** (stesso pannello anche da
**Impostazioni → Il tuo Centro → Invita operatore**) la titolare invita una
dipendente a usare Beauty&Souls sul telefono:

1. **Invita dipendente** → nome, email (quella che userà nella PWA) e ruolo
   **Operatrice** o **Sola lettura** → **Invia invito**.
   Serve essere collegati: senza login il pannello dice
   «Accedi da Impostazioni → Account Beauty&Souls Cloud».
2. L'invito è reale sul server (`POST /api/team/invites`, Bearer idToken dal
   main process; il renderer non vede mai il token), ma **non parte nessuna
   email automatica**. Il pannello mostra **Copia link PWA**
   (`https://nova-beauty-seven.vercel.app`, o la base configurata in
   Opzioni avanzate) e **Copia testo da mandare**: testo pronto con link,
   stessa email, scelta **Lavoro in un centro** e accettazione invito, da
   inviare a mano (WhatsApp/SMS/email).
3. La lista mostra ogni dipendente con stato **In attesa / Attiva /
   Disattivata** (`GET /api/team/invites`, ricarica automatica ogni 30s e
   dopo ogni azione/sync) e azioni **Disattiva / Riattiva / Rimuovi** con
   conferma (`PATCH /api/team/invites`). Duplicati ed errori server (400/409,
   `{error}`) vengono mostrati con il messaggio del server.
4. Subito dopo l'invito parte una sincronizzazione: l'operatrice creata sul
   server arriva in SQLite (`operators`) **con lo stesso id** e compare tra
   le «Operatrici assegnabili in agenda» e nel menu **Operatore** del nuovo
   appuntamento (e nella modifica da Agenda), che salva il suo `operatorId`
   vero: l'appuntamento le compare nella PWA. Se la sync fallisce, l'invito
   resta valido, la dipendente si vede nella lista inviti e l'operatrice
   arriva alla sincronizzazione successiva (**Sincronizza e aggiorna**).
   Se un'operatrice locale ha già la stessa email, il suo id viene riusato
   nell'invito: niente duplicati con id diverso.
5. **Disattiva/Rimuovi** allineano anche la copia locale (status `inattivo`,
   oppure riga eliminata): il pull non cancella le righe assenti nel cloud,
   quindi senza questo passaggio una rimossa resterebbe assegnabile in agenda.

IPC aggiunti: `nb:cloud:listInvites|inviteEmployee|setInviteStatus|listOperators`
(preload `window.novaBeauty.cloud.*`). Logica pura e mapper in
`src/cloud/teamInvites.ts` (test `teamInvites.test.ts` + scenario inviti nel
server fake di `electron/main/cloudSync.test.ts`).
