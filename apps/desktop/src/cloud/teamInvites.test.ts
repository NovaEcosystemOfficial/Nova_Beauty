import { describe, expect, it } from "vitest";
import {
  buildInviteMessage,
  inviteRoleLabel,
  inviteStatusLabel,
  normalizeTeamInvites,
  validateInviteInput
} from "./teamInvites";

describe("validateInviteInput", () => {
  it("normalizza nome, email e ruolo", () => {
    expect(
      validateInviteInput({ displayName: "  Maria   Rossi ", email: " Maria@Esempio.IT ", role: "readonly" })
    ).toEqual({
      ok: true,
      value: { displayName: "Maria Rossi", email: "maria@esempio.it", role: "readonly" }
    });
  });

  it("rifiuta nome vuoto, email non valida e ruolo sconosciuto", () => {
    expect(validateInviteInput({ displayName: "", email: "a@b.it", role: "operator" }).ok).toBe(false);
    expect(validateInviteInput({ displayName: "Maria", email: "non-email", role: "operator" }).ok).toBe(false);
    expect(validateInviteInput({ displayName: "Maria", email: "a@b.it", role: "admin" }).ok).toBe(false);
  });

  it("mantiene operatorId solo se presente (niente duplicati locali)", () => {
    const withId = validateInviteInput({
      displayName: "Maria",
      email: "a@b.it",
      role: "operator",
      operatorId: " op-1 "
    });
    expect(withId.ok && withId.value.operatorId).toBe("op-1");
  });
});

describe("normalizeTeamInvites", () => {
  it("mappa il contratto GET /api/team/invites e scarta voci invalide/duplicate", () => {
    const invites = normalizeTeamInvites({
      invites: [
        { operatorId: "op2", displayName: "Sara", email: "SARA@b.it", role: "readonly", status: "active" },
        { operatorId: "op1", displayName: "Anna", email: "anna@b.it", role: "operator", status: "invited" },
        { operatorId: "op1", displayName: "Anna bis", email: "anna@b.it", role: "operator", status: "invited" },
        { displayName: "Senza id", email: "x@b.it" },
        null
      ]
    });
    expect(invites).toEqual([
      { operatorId: "op1", displayName: "Anna", email: "anna@b.it", role: "operator", status: "invited" },
      { operatorId: "op2", displayName: "Sara", email: "sara@b.it", role: "readonly", status: "active" }
    ]);
  });
});

describe("etichette e messaggio", () => {
  it("stati e ruoli in italiano", () => {
    expect(inviteStatusLabel("invited")).toBe("In attesa");
    expect(inviteStatusLabel("active")).toBe("Attiva");
    expect(inviteStatusLabel("disabled")).toBe("Disattivata");
    expect(inviteRoleLabel("operator")).toBe("Operatrice");
    expect(inviteRoleLabel("readonly")).toBe("Sola lettura");
  });

  it("messaggio manuale con link, stessa email e scelta Lavoro in un centro", () => {
    const text = buildInviteMessage({
      displayName: "Maria Rossi",
      email: "Maria@Esempio.it",
      pwaUrl: "https://nova-beauty-seven.vercel.app/"
    });
    expect(text).toContain("Ciao Maria!");
    expect(text).toContain("https://nova-beauty-seven.vercel.app");
    expect(text).toContain("maria@esempio.it");
    expect(text).toContain("Lavoro in un centro");
  });
});
