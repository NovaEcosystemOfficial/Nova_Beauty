/**
 * Logica pura inviti dipendenti PWA: validazione, mapper risposta server,
 * etichette italiane e testo pronto da inviare manualmente alla dipendente.
 * Nessuna email automatica: l'invito si completa nella PWA con la stessa email.
 */
import type {
  InviteEmployeeInput,
  TeamInvite,
  TeamInviteRole,
  TeamInviteStatus
} from "./types";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidInviteEmail(email: string): boolean {
  return EMAIL_RE.test(email.trim());
}

export type InviteValidation =
  | { ok: true; value: InviteEmployeeInput }
  | { ok: false; message: string };

export function validateInviteInput(input: {
  displayName?: string;
  email?: string;
  role?: string;
  operatorId?: string;
}): InviteValidation {
  const displayName = (input.displayName ?? "").trim().replace(/\s+/g, " ");
  const email = (input.email ?? "").trim().toLowerCase();
  const role = input.role === "readonly" ? "readonly" : input.role === "operator" ? "operator" : null;
  if (displayName.length < 2) {
    return { ok: false, message: "Inserisci il nome della dipendente." };
  }
  if (!isValidInviteEmail(email)) {
    return { ok: false, message: "Inserisci un indirizzo email valido." };
  }
  if (!role) {
    return { ok: false, message: "Scegli il ruolo: Operatrice o Sola lettura." };
  }
  const operatorId = (input.operatorId ?? "").trim();
  return {
    ok: true,
    value: { displayName, email, role, ...(operatorId ? { operatorId } : {}) }
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function normalizeTeamInvite(raw: unknown): TeamInvite | null {
  const doc = asRecord(raw);
  if (!doc) return null;
  const operatorId = str(doc.operatorId) || str(doc.id);
  const email = str(doc.email).toLowerCase();
  if (!operatorId || !email) return null;
  const role: TeamInviteRole = doc.role === "readonly" || doc.role === "viewer" ? "readonly" : "operator";
  const status: TeamInviteStatus =
    doc.status === "active" || doc.status === "disabled" ? doc.status : "invited";
  return {
    operatorId,
    displayName: str(doc.displayName) || str(doc.name) || email,
    email,
    role,
    status
  };
}

export function normalizeTeamInvites(raw: unknown): TeamInvite[] {
  const doc = asRecord(raw);
  const list = Array.isArray(doc?.invites) ? doc.invites : Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const invites: TeamInvite[] = [];
  for (const item of list) {
    const invite = normalizeTeamInvite(item);
    if (!invite || seen.has(invite.operatorId)) continue;
    seen.add(invite.operatorId);
    invites.push(invite);
  }
  return invites.sort((a, b) => a.displayName.localeCompare(b.displayName, "it"));
}

export function inviteStatusLabel(status: TeamInviteStatus): string {
  switch (status) {
    case "active":
      return "Attiva";
    case "disabled":
      return "Disattivata";
    default:
      return "In attesa";
  }
}

export function inviteRoleLabel(role: TeamInviteRole | string): string {
  return role === "readonly" || role === "viewer" ? "Sola lettura" : "Operatrice";
}

/** Testo pronto da mandare a mano (WhatsApp/SMS/email): nessuna email automatica. */
export function buildInviteMessage(input: {
  displayName: string;
  email: string;
  pwaUrl: string;
}): string {
  const name = input.displayName.trim();
  const firstName = name.split(/\s+/)[0] || name;
  const url = input.pwaUrl.replace(/\/+$/, "");
  return [
    `Ciao ${firstName}! Ti ho invitata su Beauty&Souls, l'app del centro.`,
    ``,
    `1. Apri ${url}`,
    `2. Registrati (o accedi) con questa email: ${input.email.trim().toLowerCase()}`,
    `3. Scegli "Lavoro in un centro"`,
    `4. Accetta l'invito: vedrai i tuoi appuntamenti in agenda.`,
    ``,
    `Se qualcosa non va, scrivimi pure.`
  ].join("\n");
}
