/**
 * Dipendenti PWA — invito reale desktop → Beauty&Souls sul telefono.
 * L'invito parte dal server (nessuna email automatica): la titolare manda
 * a mano link e testo pronto; la dipendente si registra/accede con la
 * stessa email, sceglie "Lavoro in un centro" e accetta l'invito.
 * I token restano nel main process: qui arrivano solo inviti e operatrici locali.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Copy, RefreshCw, UserPlus } from "lucide-react";
import type {
  CloudStatus,
  LocalOperator,
  TeamInvite,
  TeamInviteAction,
  TeamInviteRole
} from "../types/novaBeautyApi";
import {
  buildInviteMessage,
  inviteRoleLabel,
  inviteStatusLabel,
  validateInviteInput
} from "../../cloud/teamInvites";

const FALLBACK_PWA_URL = "https://nova-beauty-seven.vercel.app";

type LastInvite = {
  displayName: string;
  email: string;
  localOperatorPresent: boolean;
  syncError: string | null;
};

const ACTION_LABEL: Record<TeamInviteAction, string> = {
  disable: "Disattiva",
  enable: "Riattiva",
  remove: "Rimuovi"
};

function isAssignable(op: LocalOperator): boolean {
  const status = op.status.trim().toLowerCase();
  return status !== "inattivo" && status !== "disattivo" && status !== "disabled";
}

export default function TeamInvitesPanel({
  pushToast
}: {
  pushToast?: (msg: string) => void;
}) {
  const api = window.novaBeauty?.cloud;
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const [invites, setInvites] = useState<TeamInvite[]>([]);
  const [localOps, setLocalOps] = useState<LocalOperator[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<TeamInviteRole>("operator");
  const [lastInvite, setLastInvite] = useState<LastInvite | null>(null);
  const [confirm, setConfirm] = useState<{
    operatorId: string;
    action: TeamInviteAction;
  } | null>(null);
  const messageRef = useRef<HTMLTextAreaElement | null>(null);

  const pwaUrl = (status?.baseUrl || FALLBACK_PWA_URL).replace(/\/+$/, "");
  const loggedIn = Boolean(status?.loggedIn);
  const localIds = useMemo(() => new Set(localOps.map((op) => op.id)), [localOps]);
  const assignable = useMemo(() => localOps.filter(isAssignable), [localOps]);

  const refresh = useCallback(async () => {
    if (!api) {
      setLoaded(true);
      return;
    }
    const [statusResult, opsResult] = await Promise.all([
      api.status(),
      api.listOperators()
    ]);
    if (statusResult.ok) setStatus(statusResult.data);
    if (opsResult.ok) setLocalOps(opsResult.data);
    if (statusResult.ok && statusResult.data.loggedIn) {
      const invitesResult = await api.listInvites();
      if (invitesResult.ok) {
        setInvites(invitesResult.data);
      } else {
        setError(invitesResult.message);
      }
    } else {
      setInvites([]);
    }
    setLoaded(true);
  }, [api]);

  useEffect(() => {
    void refresh();
    // L'accettazione nella PWA deve comparire senza riavviare: ricarica periodica.
    const timer = setInterval(() => void refresh(), 30_000);
    return () => clearInterval(timer);
  }, [refresh]);

  if (!api) {
    return (
      <section className="nb-teamInvites" aria-label="Dipendenti PWA">
        <h3 className="nb-cloudSubtitle">Dipendenti PWA</h3>
        <p className="nb-cloudMuted">
          Invito dipendente non disponibile in questa anteprima: apri il
          gestionale desktop per invitare una dipendente su Beauty&amp;Souls.
        </p>
      </section>
    );
  }

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      pushToast?.(`${label} copiato`);
      setNotice(`${label} copiato: incollalo dove vuoi (WhatsApp, SMS, email).`);
    } catch {
      messageRef.current?.select();
      setNotice("Copia automatica non riuscita: seleziona il testo e copialo a mano.");
    }
  };

  const handleInvite = async () => {
    const validation = validateInviteInput({ displayName: name, email, role });
    if (!validation.ok) {
      setError(validation.message);
      return;
    }
    // Se un'operatrice locale ha già questa email, riusa il suo id: niente duplicati.
    const existing = localOps.find(
      (op) => op.email.trim().toLowerCase() === validation.value.email
    );
    setBusy("invite");
    setError(null);
    setNotice(null);
    try {
      const result = await api.inviteEmployee({
        ...validation.value,
        ...(existing ? { operatorId: existing.id } : {})
      });
      if (!result.ok) {
        // Duplicati e altri errori server arrivano qui con il loro messaggio.
        setError(result.message);
        return;
      }
      setLastInvite({
        displayName: validation.value.displayName,
        email: validation.value.email,
        localOperatorPresent: result.data.localOperatorPresent,
        syncError: result.data.syncError
      });
      setName("");
      setEmail("");
      setRole("operator");
      setFormOpen(false);
      pushToast?.(`Invito creato per ${validation.value.displayName}`);
    } finally {
      setBusy(null);
      await refresh();
    }
  };

  const handleAction = async (invite: TeamInvite, action: TeamInviteAction) => {
    setBusy(`${action}-${invite.operatorId}`);
    setError(null);
    setNotice(null);
    try {
      const result = await api.setInviteStatus({
        operatorId: invite.operatorId,
        action
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setConfirm(null);
      setNotice(
        action === "remove"
          ? `${invite.displayName} rimossa dal centro.`
          : action === "disable"
            ? `${invite.displayName} disattivata: non accede più alla PWA del centro.`
            : `${invite.displayName} riattivata.`
      );
      if (result.data.syncError) {
        setError(
          `Azione salvata sul server, ma la sincronizzazione è fallita: ${result.data.syncError}`
        );
      }
    } finally {
      setBusy(null);
      await refresh();
    }
  };

  const handleSync = async () => {
    setBusy("sync");
    setError(null);
    setNotice(null);
    try {
      const result = await api.syncNow();
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setNotice("Sincronizzazione completata: lista dipendenti aggiornata.");
    } finally {
      setBusy(null);
      await refresh();
    }
  };

  const inviteMessage = lastInvite
    ? buildInviteMessage({
        displayName: lastInvite.displayName,
        email: lastInvite.email,
        pwaUrl
      })
    : "";

  return (
    <section className="nb-teamInvites" aria-label="Dipendenti PWA">
      <div className="nb-teamInvitesHead">
        <div>
          <h3 className="nb-cloudSubtitle">Dipendenti PWA</h3>
          <p className="nb-cloudMuted">
            Invita una dipendente a usare Beauty&amp;Souls sul telefono con gli
            appuntamenti che le assegni da qui. Nessuna email automatica: le
            mandi tu link e istruzioni.
          </p>
        </div>
        <div className="nb-cloudActions">
          <button
            type="button"
            className="nb-cloudBtn"
            disabled={busy !== null}
            onClick={() => void refresh()}
          >
            <RefreshCw aria-hidden={true} />
            Aggiorna
          </button>
          <button
            type="button"
            className="nb-newBtn"
            disabled={busy !== null || !loggedIn}
            onClick={() => setFormOpen((prev) => !prev)}
          >
            <UserPlus className="nb-newBtnIcon" aria-hidden={true} />
            Invita dipendente
          </button>
        </div>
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

      {loaded && !loggedIn ? (
        <p className="nb-cloudAlert isError" role="alert">
          Accedi da Impostazioni → Account Beauty&amp;Souls Cloud per invitare
          una dipendente.
        </p>
      ) : null}

      {formOpen && loggedIn ? (
        <form
          className="nb-cloudForm nb-teamInviteForm"
          onSubmit={(event) => {
            event.preventDefault();
            void handleInvite();
          }}
        >
          <label className="nb-cloudField">
            <span>Nome dipendente</span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Nome e cognome"
              autoComplete="name"
              required
            />
          </label>
          <label className="nb-cloudField">
            <span>Email (quella che userà nella PWA)</span>
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="nome@esempio.it"
              autoComplete="email"
              required
            />
          </label>
          <label className="nb-cloudField">
            <span>Ruolo</span>
            <select
              value={role}
              onChange={(event) => setRole(event.target.value as TeamInviteRole)}
            >
              <option value="operator">Operatrice</option>
              <option value="readonly">Sola lettura</option>
            </select>
          </label>
          <button
            type="submit"
            className="nb-cloudBtn isPrimary"
            disabled={busy !== null}
          >
            {busy === "invite" ? "Invio invito…" : "Invia invito"}
          </button>
          <p className="nb-cloudMuted">
            L&apos;invito viene creato sul server, ma non parte nessuna email:
            dopo l&apos;invio ti diamo link e testo pronto da mandarle tu.
          </p>
        </form>
      ) : null}

      {lastInvite ? (
        <div className="nb-teamInviteDone" role="status">
          <h4>Invito creato per {lastInvite.displayName}</h4>
          <p className="nb-cloudMuted">
            Nessuna email automatica è stata inviata. Mandale tu queste
            istruzioni: deve registrarsi o accedere con la stessa email (
            {lastInvite.email}), scegliere <strong>Lavoro in un centro</strong>{" "}
            e accettare l&apos;invito.
          </p>
          {lastInvite.localOperatorPresent ? (
            <p className="nb-cloudMuted">
              È già presente tra le operatrici del desktop: puoi assegnarle
              appuntamenti in agenda.
            </p>
          ) : (
            <p className="nb-cloudMuted">
              Non è ancora arrivata tra le operatrici del desktop
              {lastInvite.syncError
                ? ` (sincronizzazione fallita: ${lastInvite.syncError})`
                : ""}
              : comparirà dopo la prossima sincronizzazione. Intanto la vedi
              nella lista inviti qui sotto.
            </p>
          )}
          <div className="nb-cloudActions">
            <button
              type="button"
              className="nb-cloudBtn"
              onClick={() => void copyText(pwaUrl, "Link PWA")}
            >
              <Copy aria-hidden={true} />
              Copia link PWA
            </button>
            <button
              type="button"
              className="nb-cloudBtn isPrimary"
              onClick={() => void copyText(inviteMessage, "Testo invito")}
            >
              <Copy aria-hidden={true} />
              Copia testo da mandare
            </button>
          </div>
          <textarea
            ref={messageRef}
            className="nb-teamInviteMessage"
            value={inviteMessage}
            readOnly
            rows={8}
            aria-label="Testo pronto da mandare alla dipendente"
          />
        </div>
      ) : null}

      {loggedIn ? (
        <>
          {invites.length === 0 ? (
            <p className="nb-cloudMuted">
              {loaded
                ? "Nessuna dipendente invitata per ora. Tocca Invita dipendente per iniziare."
                : "Caricamento dipendenti…"}
            </p>
          ) : (
            <ul className="nb-teamInviteList">
              {invites.map((invite) => {
                const inDesktop = localIds.has(invite.operatorId);
                const actions: TeamInviteAction[] =
                  invite.status === "disabled"
                    ? ["enable", "remove"]
                    : ["disable", "remove"];
                return (
                  <li key={invite.operatorId} className="nb-teamInviteRow">
                    <div className="nb-teamInviteBody">
                      <span className="nb-teamInviteTop">
                        <strong>{invite.displayName}</strong>
                        <span
                          className={
                            invite.status === "active"
                              ? "nb-cloudBadge isOn"
                              : "nb-cloudBadge"
                          }
                        >
                          {inviteStatusLabel(invite.status)}
                        </span>
                      </span>
                      <span className="nb-cloudMuted">
                        {invite.email} · {inviteRoleLabel(invite.role)}
                        {inDesktop
                          ? " · in agenda desktop"
                          : " · in attesa di sincronizzazione sul desktop"}
                      </span>
                    </div>
                    {confirm?.operatorId === invite.operatorId ? (
                      <span className="nb-cloudActions">
                        <span className="nb-cloudMuted">
                          {ACTION_LABEL[confirm.action]} {invite.displayName}?
                        </span>
                        <button
                          type="button"
                          className="nb-cloudBtn isPrimary"
                          disabled={busy !== null}
                          onClick={() => void handleAction(invite, confirm.action)}
                        >
                          {busy === `${confirm.action}-${invite.operatorId}`
                            ? "Attendere…"
                            : "Conferma"}
                        </button>
                        <button
                          type="button"
                          className="nb-cloudBtn"
                          disabled={busy !== null}
                          onClick={() => setConfirm(null)}
                        >
                          Annulla
                        </button>
                      </span>
                    ) : (
                      <span className="nb-cloudActions">
                        {actions.map((action) => (
                          <button
                            key={action}
                            type="button"
                            className="nb-cloudBtn"
                            disabled={busy !== null}
                            onClick={() =>
                              setConfirm({ operatorId: invite.operatorId, action })
                            }
                          >
                            {ACTION_LABEL[action]}
                          </button>
                        ))}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          <div className="nb-teamInviteLocal">
            <h4>Operatrici assegnabili in agenda (desktop)</h4>
            {assignable.length === 0 ? (
              <p className="nb-cloudMuted">
                Nessuna operatrice sincronizzata sul computer per ora: dopo
                l&apos;invito e la sincronizzazione comparirà qui e nel menu
                Operatore del nuovo appuntamento.
              </p>
            ) : (
              <p className="nb-cloudMuted">
                {assignable.map((op) => op.name || op.email).join(" · ")}
              </p>
            )}
            <button
              type="button"
              className="nb-cloudBtn"
              disabled={busy !== null}
              onClick={() => void handleSync()}
            >
              <RefreshCw aria-hidden={true} />
              {busy === "sync" ? "Sincronizzazione…" : "Sincronizza e aggiorna"}
            </button>
          </div>
        </>
      ) : null}
    </section>
  );
}
