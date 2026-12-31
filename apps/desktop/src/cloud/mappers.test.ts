import { describe, expect, it } from "vitest";
import {
  appointmentStatusToCloud,
  appointmentStatusToLocal,
  cloudDateToLocal,
  cloudDocToLocalColumns,
  italianDateLabel,
  localDateToCloudIso,
  localRowToCloud,
  operatorActiveToCloud,
  operatorRoleToCloud,
  operatorStatusToLocal
} from "./mappers";

describe("status appuntamenti", () => {
  it("mappa locale -> cloud", () => {
    expect(appointmentStatusToCloud("prenotato")).toBe("Prenotato");
    expect(appointmentStatusToCloud("da_confermare")).toBe("Prenotato");
    expect(appointmentStatusToCloud("confermato")).toBe("Confermato");
    expect(appointmentStatusToCloud("completato")).toBe("Completato");
    expect(appointmentStatusToCloud("annullato")).toBe("Annullato");
    expect(appointmentStatusToCloud("sconosciuto")).toBe("Prenotato");
  });

  it("mappa cloud -> locale", () => {
    expect(appointmentStatusToLocal("Prenotato")).toBe("prenotato");
    expect(appointmentStatusToLocal("Confermato")).toBe("confermato");
    expect(appointmentStatusToLocal("Completato")).toBe("completato");
    expect(appointmentStatusToLocal("Annullato")).toBe("annullato");
    expect(appointmentStatusToLocal(undefined)).toBe("prenotato");
  });
});

describe("date appuntamenti Europe/Rome", () => {
  it("round-trip estate (UTC+2)", () => {
    const iso = localDateToCloudIso("2026-08-05", "10:30");
    expect(iso).toBe("2026-08-05T08:30:00.000Z");
    expect(cloudDateToLocal(iso)).toEqual({ dateIso: "2026-08-05", startTime: "10:30" });
  });

  it("round-trip inverno (UTC+1)", () => {
    const iso = localDateToCloudIso("2026-01-15", "09:00");
    expect(iso).toBe("2026-01-15T08:00:00.000Z");
    expect(cloudDateToLocal(iso)).toEqual({ dateIso: "2026-01-15", startTime: "09:00" });
  });

  it("startTime del contratto ha precedenza sull'ora in date", () => {
    expect(cloudDateToLocal("2026-08-05T08:30:00.000Z", "11:15")).toEqual({
      dateIso: "2026-08-05",
      startTime: "11:15"
    });
  });

  it("accetta date-only", () => {
    expect(cloudDateToLocal("2026-08-05", "10:00")).toEqual({
      dateIso: "2026-08-05",
      startTime: "10:00"
    });
  });

  it("etichetta italiana", () => {
    expect(italianDateLabel("2026-08-05")).toMatch(/5 ago 2026/);
    expect(italianDateLabel("")).toBe("");
  });
});

describe("clienti", () => {
  const row = {
    id: "c1",
    first_name: "Giulia",
    last_name: "Rossi",
    name: "Giulia Rossi",
    phone: "3331234567",
    email: "giulia@example.it",
    birthday: "1990-04-02",
    notes: "Preferisce il mattino",
    favorite: 1,
    profile_json: JSON.stringify({
      allergies: "Nichel",
      contraindications: "Gravidanza",
      healthNotes: "Pelle sensibile",
      preferences: "Cabina 1",
      nextRecallDate: "2026-09-01",
      tags: ["vip"]
    })
  };

  it("locale -> cloud (allergie ecc. da profile_json)", () => {
    expect(localRowToCloud("clients", row)).toEqual({
      name: "Giulia",
      surname: "Rossi",
      phone: "3331234567",
      email: "giulia@example.it",
      birthDate: "1990-04-02",
      notes: "Preferisce il mattino",
      allergies: "Nichel",
      contraindications: "Gravidanza",
      healthNotes: "Pelle sensibile",
      preferences: "Cabina 1",
      nextRecallDate: "2026-09-01",
      favorite: true
    });
  });

  it("cloud -> locale fonde profile_json senza perdere i tag locali", () => {
    const cols = cloudDocToLocalColumns(
      "clients",
      {
        id: "c1",
        name: "Giulia",
        surname: "Rossi Bianchi",
        phone: "3330000000",
        email: "",
        birthDate: "1990-04-02",
        notes: "",
        allergies: "Lattice",
        contraindications: "",
        healthNotes: "",
        preferences: "",
        nextRecallDate: "2026-10-01",
        favorite: false
      },
      row
    );
    expect(cols.first_name).toBe("Giulia");
    expect(cols.last_name).toBe("Rossi Bianchi");
    expect(cols.name).toBe("Giulia Rossi Bianchi");
    expect(cols.favorite).toBe(0);
    const profile = JSON.parse(String(cols.profile_json)) as Record<string, unknown>;
    expect(profile.allergies).toBe("Lattice");
    expect(profile.nextRecallDate).toBe("2026-10-01");
    expect(profile.tags).toEqual(["vip"]);
  });
});

describe("servizi", () => {
  it("round-trip con meta_json (description/recall/consumptions)", () => {
    const row = {
      id: "s1",
      name: "Pulizia viso",
      category: "Viso",
      price: 60,
      duration_min: 75,
      active: 1,
      meta_json: JSON.stringify({
        description: "Detersione profonda",
        recallAfterDays: 30,
        consumptions: [{ productId: "p1", quantity: 2 }],
        tone: "rose"
      })
    };
    const cloud = localRowToCloud("services", row);
    expect(cloud).toEqual({
      name: "Pulizia viso",
      category: "Viso",
      price: 60,
      durationMinutes: 75,
      description: "Detersione profonda",
      active: true,
      recallAfterDays: 30,
      consumptions: [{ productId: "p1", quantity: 2 }]
    });

    const cols = cloudDocToLocalColumns("services", { id: "s1", ...cloud }, row);
    expect(cols.duration_min).toBe(75);
    expect(cols.active).toBe(1);
    const meta = JSON.parse(String(cols.meta_json)) as Record<string, unknown>;
    expect(meta.description).toBe("Detersione profonda");
    expect(meta.recallAfterDays).toBe(30);
    expect(meta.tone).toBe("rose");
  });
});

describe("appuntamenti", () => {
  const row = {
    id: "a1",
    client_id: "c1",
    client_name: "Giulia Rossi",
    service_id: "s1",
    service_name: "Pulizia viso",
    operator_id: "o1",
    operator_name: "Laura",
    cabin: "Cabina 2",
    date_iso: "2026-08-05",
    start_time: "10:30",
    end_time: "11:45",
    duration_min: 75,
    price: 60,
    status: "confermato",
    notes: "Prima volta",
    package_id: "pk1",
    package_name: "Pacchetto viso x5",
    reminder_minutes: 60
  };

  it("locale -> cloud (cabin->room, durationMin->durationMinutes)", () => {
    const cloud = localRowToCloud("appointments", row);
    expect(cloud).toEqual({
      date: "2026-08-05T08:30:00.000Z",
      clientId: "c1",
      clientNameSnapshot: "Giulia Rossi",
      serviceId: "s1",
      serviceName: "Pulizia viso",
      price: 60,
      startTime: "10:30",
      endTime: "11:45",
      durationMinutes: 75,
      notes: "Prima volta",
      status: "Confermato",
      room: "Cabina 2",
      operatorId: "o1",
      operatorName: "Laura",
      packageId: "pk1",
      packageNameSnapshot: "Pacchetto viso x5",
      reminderMinutes: 60
    });
  });

  it("conserva la data scelta nel quick create verso il cloud", () => {
    const cloud = localRowToCloud("appointments", {
      ...row,
      date_iso: "2027-01-15",
      start_time: "17:30",
      end_time: "18:30"
    });
    expect(cloud.date).toBe("2027-01-15T16:30:00.000Z");
    expect(cloud.startTime).toBe("17:30");
  });

  it("cloud -> locale ricava date_iso/start_min/date_label", () => {
    const cloud = localRowToCloud("appointments", row);
    const cols = cloudDocToLocalColumns("appointments", { id: "a1", ...cloud });
    expect(cols.date_iso).toBe("2026-08-05");
    expect(cols.start_time).toBe("10:30");
    expect(cols.end_time).toBe("11:45");
    expect(cols.cabin).toBe("Cabina 2");
    expect(cols.status).toBe("confermato");
    expect(cols.package_id).toBe("pk1");
    expect(cols.start_min).toBe(150);
    expect(String(cols.date_label)).toMatch(/5 ago 2026/);
  });
});

describe("operatori", () => {
  it("name <-> displayName e status", () => {
    expect(operatorActiveToCloud("attivo")).toBe(true);
    expect(operatorActiveToCloud("inattivo")).toBe(false);
    expect(operatorRoleToCloud("Estetista")).toBe("operator");
    expect(operatorRoleToCloud("Amministratrice")).toBe("admin");
    expect(operatorStatusToLocal("active")).toBe("attivo");
    expect(operatorStatusToLocal("invited")).toBe("invitato");
    expect(operatorStatusToLocal("disabled")).toBe("inattivo");

    const cloud = localRowToCloud("operators", {
      id: "o1",
      name: "Laura Bianchi",
      email: "laura@example.it",
      role: "Estetista",
      status: "attivo",
      member_uid: "uid-1"
    });
    expect(cloud).toEqual({
      displayName: "Laura Bianchi",
      email: "laura@example.it",
      role: "operator",
      phone: "",
      color: "",
      active: true
    });

    const cols = cloudDocToLocalColumns("operators", { id: "o1", ...cloud, status: "active", memberUid: "uid-1" });
    expect(cols.name).toBe("Laura Bianchi");
    expect(cols.status).toBe("attivo");
    expect(cols.member_uid).toBe("uid-1");
  });
});

describe("pacchetti", () => {
  it("round-trip sedute", () => {
    const row = {
      id: "pk1",
      client_id: "c1",
      client_name: "Giulia Rossi",
      service_id: "s1",
      service_name: "Pulizia viso",
      name: "Pacchetto viso x5",
      total_sessions: 5,
      used_sessions: 2,
      remaining_sessions: 3,
      price: 250,
      purchased_at: "2026-07-01T10:00:00.000Z",
      expires_at: "2027-01-01T10:00:00.000Z",
      notes: ""
    };
    const cloud = localRowToCloud("packages", row);
    expect(cloud.totalSessions).toBe(5);
    expect(cloud.remainingSessions).toBe(3);
    expect(cloud.clientNameSnapshot).toBe("Giulia Rossi");

    const cols = cloudDocToLocalColumns("packages", { id: "pk1", ...cloud });
    expect(cols.total_sessions).toBe(5);
    expect(cols.used_sessions).toBe(2);
    expect(cols.remaining_sessions).toBe(3);
    expect(cols.purchased_at).toBe("2026-07-01T10:00:00.000Z");
  });

  it("remainingSessions assente viene calcolato", () => {
    const cols = cloudDocToLocalColumns("packages", {
      id: "pk2",
      totalSessions: 10,
      usedSessions: 4
    });
    expect(cols.remaining_sessions).toBe(6);
  });
});

describe("prodotti e fornitori", () => {
  it("prodotto: campi extra in meta_json", () => {
    const row = {
      id: "p1",
      name: "Crema viso",
      category_name: "Viso",
      supplier: "Fornitore SRL",
      quantity: 8,
      min_quantity: 2,
      unit: "pz",
      price: 18.5,
      expiry: "2027-03-01",
      meta_json: JSON.stringify({
        brand: "Marca",
        supplierId: "sup1",
        targetQuantity: 12,
        salePrice: 39,
        barcode: "8001234567890",
        notes: "Frigo",
        active: true,
        location: "Scaffale A"
      })
    };
    const cloud = localRowToCloud("products", row);
    expect(cloud).toEqual({
      name: "Crema viso",
      brand: "Marca",
      category: "Viso",
      supplierId: "sup1",
      supplierNameSnapshot: "Fornitore SRL",
      quantity: 8,
      minimumQuantity: 2,
      targetQuantity: 12,
      unit: "pz",
      purchasePrice: 18.5,
      salePrice: 39,
      expiryDate: "2027-03-01",
      barcode: "8001234567890",
      notes: "Frigo",
      active: true
    });

    const cols = cloudDocToLocalColumns("products", { id: "p1", ...cloud }, row);
    expect(cols.category_name).toBe("Viso");
    expect(cols.min_quantity).toBe(2);
    expect(cols.price).toBe(18.5);
    const meta = JSON.parse(String(cols.meta_json)) as Record<string, unknown>;
    expect(meta.barcode).toBe("8001234567890");
    expect(meta.location).toBe("Scaffale A");
  });

  it("fornitore: active <-> status, contatti in meta_json", () => {
    const cloud = localRowToCloud("suppliers", {
      id: "sup1",
      name: "Fornitore SRL",
      phone: "06123456",
      email: "ordini@example.it",
      notes: "Consegna 48h",
      status: "disattivo",
      meta_json: JSON.stringify({
        whatsapp: "3331234567",
        website: "https://example.it",
        address: "Via Roma 1"
      })
    });
    expect(cloud.active).toBe(false);
    expect(cloud.whatsapp).toBe("3331234567");

    const cols = cloudDocToLocalColumns("suppliers", { id: "sup1", ...cloud });
    expect(cols.status).toBe("disattivo");
    const meta = JSON.parse(String(cols.meta_json)) as Record<string, unknown>;
    expect(meta.website).toBe("https://example.it");
    expect(meta.address).toBe("Via Roma 1");
  });
});
