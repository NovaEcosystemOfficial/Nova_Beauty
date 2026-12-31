/**
 * Pannello Beauty&Souls Cloud (Impostazioni).
 * Login, stato sincronizzazione, coda e risoluzione conflitti.
 * I token restano nel main process: qui arrivano solo stato e conteggi.
 */
import { useCallback, useEffect, useState } from "react";
import { Cloud, LogOut, RefreshCw } from "lucide-react";
import type {
  CloudConflict,
  CloudEntity,
  CloudStatus
} from "../types/novaBeautyApi";

const ENTITY_LABEL: Record<CloudEntity, string> = {
  clients: "Cliente",
  services: "Servizio",
  appointments: "Appuntamento",
  operators: "Operatrice",
  packages: "Pacchetto",
  products: "Prodotto",
  suppliers: "Fornitore"
};

function formatDateTime(iso: string | null): string {
  if (!iso) return "Mai";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("it-IT", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

function summarize(data: Record<string, unknown> | null): string {
  if (!data) return "— (eliminato)";
  const skip = new Set(["id", "createdAt", "updatedAt"]);
  const lines = Object.entries(data)
    .filter(([key, value]) => !skip.has(key) && value !== "" && value != null)
    .slice(0, 8)
    .map(([key, value]) => {
      const text =
        typeof value === "object" ? JSON.stringify(value) : String(value);
      return `${key}: ${text.length > 60 ? `${text.slice(0, 60)}…` : text}`;
    });
  return lines.length ? lines.join("\n") : "—";
}

export default function CloudSyncCenter() {
  const api = window.novaBeauty?.cloud;
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const [conflicts, setConflicts] = useState<CloudConflict[]>([]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!api) return;
    const [statusResult, conflictsResult] = await Promise.all([
      api.status(),
      api.conflicts()
    ]);
    if (statusResult.ok) {
      setStatus(statusResult.data);
      setBaseUrl((prev) => prev || statusResult.data.baseUrl);
    }
    if (conflictsResult.ok) setConflicts(conflictsResult.data);
  }, [api]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 10_000);
    return () => clearInterval(timer);
  }, [refresh]);

  if (!api) {
    return (
      <div className="nb-cloud">
        <div className="nb-cloudCard">
          <h2 className="nb-cloudTitle">Account Beauty&Souls Cloud</h2>
          <p className="nb-cloudMuted">
            Collegamento cloud non disponibile in questa anteprima: apri il
            gestionale desktop per accedere e sincronizzare.
          </p>
        </div>
      </div>
    );
  }

  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch {
      setError("Operazione non riuscita. Riprova tra qualche istante.");
    } finally {
      setBusy(null);
      await refresh();
    }
  };

  const handleLogin = () =>
    run("login", async () => {
      const result = await api.login({
        email: email.trim(),
        password,
        baseUrl: showAdvanced && baseUrl.trim() ? baseUrl.trim() : undefined
      });
      setPassword("");
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setStatus(result.data);
      setNotice(
        result.data.lastError
          ? `Accesso riuscito. ${result.data.lastError}`
          : "Accesso riuscito e dati sincronizzati."
      );
    });

  const handleSync = () =>
    run("sync", async () => {
      const result = await api.syncNow();
      if (!result.ok) {
        setError(result.message);
        return;
      }
      const { summary, status: next } = result.data;
      setStatus(next);
      setNotice(
        `Sincronizzazione completata: ${summary.pushed} modifiche inviate, ` +
          `${summary.pulled} aggiornamenti ricevuti` +
          (summary.conflicts ? `, ${summary.conflicts} conflitti da risolvere.` : ".")
      );
    });

  const handleLogout = () =>
    run("logout", async () => {
      const result = await api.logout();
      if (result.ok) setStatus(result.data);
      setNotice(
        "Uscita completata. I dati restano sul computer; le modifiche in attesa partiranno al prossimo accesso."
      );
    });

  const handleResolve = (conflict: CloudConflict, choice: "cloud" | "local") =>
    run(`resolve-${conflict.entity}-${conflict.id}`, async () => {
      const result = await api.resolveConflict({
        entity: conflict.entity,
        id: conflict.id,
        choice
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setStatus(result.data);
      setNotice(
        choice === "cloud"
          ? "Versione cloud applicata sul computer."
          : "Versione del computer inviata al cloud."
      );
    });

  const loggedIn = Boolean(status?.loggedIn);

  return (
    <div className="nb-cloud">
      <div className="nb-cloudCard">
        <div className="nb-cloudHead">
          <span className="nb-cloudHeadIcon">
            <Cloud aria-hidden={true} />
          </span>
          <div>
            <h2 className="nb-cloudTitle">Account Beauty&Souls Cloud</h2>
            <p className="nb-cloudMuted">
              Sincronizza clienti, agenda, servizi, pacchetti, magazzino e
              fornitori con il tuo account Beauty&Souls. Senza connessione i
              dati restano sul computer e partono appena torna la rete.
            </p>
          </div>
          <span className={loggedIn ? "nb-cloudBadge isOn" : "nb-cloudBadge"}>
            {loggedIn ? "Collegato" : "Non collegato"}
          </span>
        </div>

        {error ? (
          <p className="nb-cloudAlert isError" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="nb-cloudAlert isOk" role="status">
            {notice}
          </p>
        ) : null}
        {!error && status?.lastError && loggedIn ? (
          <p className="nb-cloudAlert isError" role="alert">
            {status.lastError}
          </p>
        ) : null}

        {!loggedIn ? (
          <form
            className="nb-cloudForm"
            onSubmit={(event) => {
              event.preventDefault();
              void handleLogin();
            }}
          >
            <label className="nb-cloudField">
              <span>Email account Beauty&Souls</span>
              <input
                type="email"
                autoComplete="username"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="nome@esempio.it"
                required
              />
            </label>
            <label className="nb-cloudField">
              <span>Password</span>
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </label>
            <button
              type="button"
              className="nb-cloudLinkBtn"
              onClick={() => setShowAdvanced((prev) => !prev)}
            >
              {showAdvanced ? "Nascondi opzioni avanzate" : "Opzioni avanzate"}
            </button>
            {showAdvanced ? (
              <label className="nb-cloudField">
                <span>Indirizzo server</span>
                <input
                  type="url"
                  value={baseUrl}
                  onChange={(event) => setBaseUrl(event.target.value)}
                  placeholder="https://nova-beauty-seven.vercel.app"
                />
              </label>
            ) : null}
            <button
              type="submit"
              className="nb-cloudBtn isPrimary"
              disabled={busy !== null}
            >
              {busy === "login" ? "Accesso in corso…" : "Accedi e sincronizza"}
            </button>
            <p className="nb-cloudMuted">
              La password non viene salvata sul computer. Al primo
              collegamento i dati già presenti sul computer non vengono
              cancellati: vengono uniti a quelli del cloud.
            </p>
          </form>
        ) : (
          <>
            <dl className="nb-cloudStats">
              <div>
                <dt>Account</dt>
                <dd>{status?.email ?? "—"}</dd>
              </div>
              <div>
                <dt>Ultima sincronizzazione</dt>
                <dd>{formatDateTime(status?.lastSyncAt ?? null)}</dd>
              </div>
              <div>
                <dt>Modifiche in attesa</dt>
                <dd>{status?.pendingCount ?? 0}</dd>
              </div>
              <div>
                <dt>Conflitti</dt>
                <dd>{status?.conflictCount ?? 0}</dd>
              </div>
              <div>
                <dt>Errori</dt>
                <dd>{status?.errorCount ?? 0}</dd>
              </div>
            </dl>
            {status && !status.sessionPersisted ? (
              <p className="nb-cloudMuted">
                Su questo computer la sessione non può essere salvata in modo
                cifrato: dovrai accedere di nuovo a ogni avvio.
              </p>
            ) : null}
            <div className="nb-cloudActions">
              <button
                type="button"
                className="nb-cloudBtn isPrimary"
                disabled={busy !== null || status?.syncing}
                onClick={() => void handleSync()}
              >
                <RefreshCw aria-hidden={true} />
                {busy === "sync" || status?.syncing
                  ? "Sincronizzazione…"
                  : "Sincronizza ora"}
              </button>
              <button
                type="button"
                className="nb-cloudBtn"
                disabled={busy !== null}
                onClick={() => void handleLogout()}
              >
                <LogOut aria-hidden={true} />
                Esci
              </button>
            </div>
            <p className="nb-cloudMuted">
              Sincronizzazione automatica ogni minuto mentre sei collegata/o.
            </p>
          </>
        )}
      </div>

      {conflicts.length > 0 ? (
        <div className="nb-cloudCard">
          <h3 className="nb-cloudSubtitle">
            Da risolvere ({conflicts.length})
          </h3>
          <p className="nb-cloudMuted">
            Queste voci sono state modificate in due posti, oppure il server
            le ha rifiutate. Scegli quale versione tenere: l'altra verrà
            sostituita.
          </p>
          <ul className="nb-cloudConflicts">
            {conflicts.map((conflict) => (
              <li
                key={`${conflict.entity}-${conflict.id}`}
                className="nb-cloudConflict"
              >
                <div className="nb-cloudConflictHead">
                  <strong>
                    {ENTITY_LABEL[conflict.entity]} · {conflict.label}
                  </strong>
                  <span className="nb-cloudBadge">
                    {conflict.state === "conflict"
                      ? conflict.op === "delete"
                        ? "Eliminazione in conflitto"
                        : "Conflitto"
                      : "Errore server"}
                  </span>
                </div>
                {conflict.lastError ? (
                  <p className="nb-cloudMuted">{conflict.lastError}</p>
                ) : null}
                <div className="nb-cloudConflictCols">
                  <div>
                    <h4>Su questo computer</h4>
                    <pre>{summarize(conflict.localData)}</pre>
                  </div>
                  <div>
                    <h4>Nel cloud</h4>
                    <pre>{summarize(conflict.serverData)}</pre>
                  </div>
                </div>
                <div className="nb-cloudActions">
                  <button
                    type="button"
                    className="nb-cloudBtn"
                    disabled={busy !== null}
                    onClick={() => void handleResolve(conflict, "cloud")}
                  >
                    Usa cloud
                  </button>
                  <button
                    type="button"
                    className="nb-cloudBtn isPrimary"
                    disabled={busy !== null}
                    onClick={() => void handleResolve(conflict, "local")}
                  >
                    Forza locale
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
