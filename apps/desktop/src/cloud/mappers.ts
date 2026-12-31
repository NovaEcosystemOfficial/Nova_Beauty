/**
 * Mapper puri cloud <-> locale per le entità sincronizzate.
 *
 * - `localRowToCloud(entity, row)`: riga SQLite (snake_case) -> campi cloud
 *   da inviare in push (senza id/createdAt/updatedAt: li gestisce il server).
 * - `cloudDocToLocalColumns(entity, doc, existingRow?)`: documento cloud ->
 *   colonne SQLite da scrivere in pull. I campi solo-locali (profile_json /
 *   meta_json) vengono fusi con la riga esistente, mai azzerati.
 *
 * Campi cloud senza colonna locale dedicata vivono nei JSON esistenti:
 * - clients: allergies/contraindications/healthNotes/preferences/
 *   nextRecallDate in profile_json.
 * - services: description/recallAfterDays/consumptions in meta_json.
 * - products: brand/supplierId/targetQuantity/salePrice/barcode/notes/active
 *   in meta_json.
 * - suppliers: whatsapp/website/address in meta_json.
 */
import type { CloudDoc, CloudEntity, LocalColumns, LocalRow } from "./types";

/* ------------------------------------------------------------------ */
/* Helper difensivi                                                    */
/* ------------------------------------------------------------------ */

function str(value: unknown, fallback = ""): string {
  if (value == null) return fallback;
  return String(value);
}

function num(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function bool(value: unknown, fallback = false): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") return value === "1" || value.toLowerCase() === "true";
  return fallback;
}

function parseJsonObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return { ...(raw as Record<string, unknown>) };
  }
  if (typeof raw !== "string" || raw.trim() === "") return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    /* JSON corrotto: si riparte da oggetto vuoto */
  }
  return {};
}

/** Fonde `patch` nel JSON esistente e serializza (chiavi undefined ignorate). */
function mergeJson(existingRaw: unknown, patch: Record<string, unknown>): string {
  const merged = parseJsonObject(existingRaw);
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) merged[key] = value;
  }
  return JSON.stringify(merged);
}

/* ------------------------------------------------------------------ */
/* Date/orari appuntamenti (fuso Europe/Rome)                          */
/* ------------------------------------------------------------------ */

const ROME_TZ = "Europe/Rome";

function romeParts(date: Date): { y: string; m: string; d: string; hh: string; mm: string } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: ROME_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { y: get("year"), m: get("month"), d: get("day"), hh: get("hour"), mm: get("minute") };
}

/**
 * Data ISO cloud -> { dateIso YYYY-MM-DD, startTime HH:MM } locali.
 * `startTimeField` (campo dedicato del contratto) ha precedenza sull'ora
 * contenuta in `date`, perché è l'orario "da agenda" senza ambiguità di fuso.
 */
export function cloudDateToLocal(
  dateValue: unknown,
  startTimeField?: unknown
): { dateIso: string; startTime: string } {
  const raw = str(dateValue).trim();
  const fieldTime = normalizeClock(str(startTimeField));
  const dateOnly = /^(\d{4}-\d{2}-\d{2})$/.exec(raw);
  if (dateOnly) {
    return { dateIso: dateOnly[1], startTime: fieldTime || "09:00" };
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    const prefix = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
    return { dateIso: prefix ? prefix[1] : "", startTime: fieldTime || "09:00" };
  }
  const p = romeParts(parsed);
  return {
    dateIso: `${p.y}-${p.m}-${p.d}`,
    startTime: fieldTime || `${p.hh}:${p.mm}`
  };
}

/**
 * { dateIso, startTime } locali -> ISO UTC interpretando l'orario come
 * ora di parete Europe/Rome (round-trip stabile con cloudDateToLocal).
 */
export function localDateToCloudIso(dateIso: string, startTime: string): string {
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso.trim());
  const clock = normalizeClock(startTime) || "09:00";
  if (!date) return new Date().toISOString();
  const [hh, mm] = clock.split(":").map(Number);
  // Prima ipotesi: l'orario di parete come UTC; poi correggi con l'offset
  // reale di Roma in quel giorno (gestisce ora legale/solare).
  const guessUtc = Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3]), hh, mm);
  const p = romeParts(new Date(guessUtc));
  const romeAsUtc = Date.UTC(
    Number(p.y),
    Number(p.m) - 1,
    Number(p.d),
    Number(p.hh),
    Number(p.mm)
  );
  const offsetMs = romeAsUtc - guessUtc;
  return new Date(guessUtc - offsetMs).toISOString();
}

/** "9:5" / "09:05:00" -> "09:05"; stringa vuota se non valida. */
export function normalizeClock(value: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(value.trim());
  if (!m) return "";
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh > 23 || mm > 59) return "";
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

export function clockToMinutes(clock: string): number {
  const normalized = normalizeClock(clock);
  if (!normalized) return 0;
  const [hh, mm] = normalized.split(":").map(Number);
  return hh * 60 + mm;
}

export function addMinutesToClock(clock: string, minutes: number): string {
  const total = clockToMinutes(clock) + Math.max(0, Math.round(minutes));
  const hh = Math.floor(total / 60) % 24;
  const mm = ((total % 60) + 60) % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/** Etichetta data UI italiana, es. "Gio 31 dic 2026". */
export function italianDateLabel(dateIso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso.trim());
  if (!m) return "";
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  const label = new Intl.DateTimeFormat("it-IT", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric"
  }).format(date);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/* ------------------------------------------------------------------ */
/* Status appuntamenti                                                 */
/* ------------------------------------------------------------------ */

export type LocalAppointmentStatus = "prenotato" | "confermato" | "completato" | "annullato";
export type CloudAppointmentStatus = "Prenotato" | "Confermato" | "Completato" | "Annullato";

const LOCAL_TO_CLOUD_STATUS: Record<string, CloudAppointmentStatus> = {
  prenotato: "Prenotato",
  da_confermare: "Prenotato",
  previsto: "Prenotato",
  confermato: "Confermato",
  completato: "Completato",
  annullato: "Annullato"
};

export function appointmentStatusToCloud(local: unknown): CloudAppointmentStatus {
  return LOCAL_TO_CLOUD_STATUS[str(local).trim().toLowerCase()] ?? "Prenotato";
}

export function appointmentStatusToLocal(cloud: unknown): LocalAppointmentStatus {
  const key = str(cloud).trim().toLowerCase();
  if (key === "confermato") return "confermato";
  if (key === "completato") return "completato";
  if (key === "annullato") return "annullato";
  return "prenotato";
}

/**
 * Operatrici: il cloud usa status invited|active|disabled + alias active
 * booleano (status/memberUid non sono scrivibili dal desktop: li gestisce
 * il server membership). Locale: attivo|invitato|inattivo.
 */
export function operatorActiveToCloud(local: unknown): boolean {
  const key = str(local).trim().toLowerCase();
  return key !== "inattivo" && key !== "disattivo" && key !== "disabled";
}

export function operatorStatusToLocal(cloud: unknown): string {
  const key = str(cloud).trim().toLowerCase();
  if (key === "invited" || key === "invitato") return "invitato";
  if (key === "disabled" || key === "inactive" || key === "inattivo" || key === "disattivo") {
    return "inattivo";
  }
  return "attivo";
}

/** Ruolo cloud enum admin|operator|viewer da etichette libere desktop. */
export function operatorRoleToCloud(local: unknown): string {
  const key = str(local).trim().toLowerCase();
  if (key === "admin" || key.includes("amministrat") || key.includes("titolare")) return "admin";
  if (key === "viewer" || key === "readonly" || key.includes("lettura")) return "viewer";
  return "operator";
}

/* ------------------------------------------------------------------ */
/* Locale -> cloud                                                     */
/* ------------------------------------------------------------------ */

function clientToCloud(row: LocalRow): Record<string, unknown> {
  const profile = parseJsonObject(row.profile_json);
  const firstName = str(row.first_name);
  const lastName = str(row.last_name);
  return {
    name: firstName || str(row.name),
    surname: lastName,
    phone: str(row.phone),
    email: str(row.email),
    birthDate: str(row.birthday),
    notes: str(row.notes),
    allergies: str(profile.allergies),
    contraindications: str(profile.contraindications),
    healthNotes: str(profile.healthNotes),
    preferences: str(profile.preferences),
    nextRecallDate: str(profile.nextRecallDate),
    favorite: bool(row.favorite)
  };
}

function serviceToCloud(row: LocalRow): Record<string, unknown> {
  const meta = parseJsonObject(row.meta_json);
  return {
    name: str(row.name),
    category: str(row.category),
    price: num(row.price),
    durationMinutes: Math.round(num(row.duration_min, 60)),
    description: str(meta.description),
    active: bool(row.active, true),
    recallAfterDays:
      meta.recallAfterDays == null ? null : Math.round(num(meta.recallAfterDays)),
    consumptions: Array.isArray(meta.consumptions) ? meta.consumptions : []
  };
}

function appointmentToCloud(row: LocalRow): Record<string, unknown> {
  const dateIso = str(row.date_iso);
  const startTime = normalizeClock(str(row.start_time)) || normalizeClock(str(row.time_label)) || "09:00";
  const duration = Math.round(num(row.duration_min, 60));
  const endTime = normalizeClock(str(row.end_time)) || addMinutesToClock(startTime, duration);
  return {
    date: localDateToCloudIso(dateIso, startTime),
    clientId: str(row.client_id),
    clientNameSnapshot: str(row.client_name),
    serviceId: str(row.service_id),
    serviceName: str(row.service_name),
    price: num(row.price),
    startTime,
    endTime,
    durationMinutes: duration,
    notes: str(row.notes),
    status: appointmentStatusToCloud(row.status),
    room: str(row.cabin),
    operatorId: str(row.operator_id),
    operatorName: str(row.operator_name),
    packageId: str(row.package_id),
    packageNameSnapshot: str(row.package_name),
    reminderMinutes: Math.round(num(row.reminder_minutes, 0))
  };
}

function operatorToCloud(row: LocalRow): Record<string, unknown> {
  return {
    displayName: str(row.name),
    email: str(row.email),
    role: operatorRoleToCloud(row.role),
    phone: str(row.phone),
    color: str(row.color),
    active: operatorActiveToCloud(row.status)
  };
}

function packageToCloud(row: LocalRow): Record<string, unknown> {
  return {
    clientId: str(row.client_id),
    clientNameSnapshot: str(row.client_name),
    serviceId: str(row.service_id),
    serviceNameSnapshot: str(row.service_name),
    name: str(row.name),
    totalSessions: Math.round(num(row.total_sessions)),
    usedSessions: Math.round(num(row.used_sessions)),
    remainingSessions: Math.round(num(row.remaining_sessions)),
    price: num(row.price),
    purchasedAt: str(row.purchased_at),
    expiresAt: str(row.expires_at),
    notes: str(row.notes)
  };
}

function productToCloud(row: LocalRow): Record<string, unknown> {
  const meta = parseJsonObject(row.meta_json);
  return {
    name: str(row.name),
    brand: str(meta.brand),
    category: str(row.category_name),
    supplierId: str(meta.supplierId),
    supplierNameSnapshot: str(row.supplier),
    quantity: num(row.quantity),
    minimumQuantity: num(row.min_quantity),
    targetQuantity: num(meta.targetQuantity),
    unit: str(row.unit, "pz") || "pz",
    purchasePrice: num(row.price),
    salePrice: num(meta.salePrice),
    expiryDate: str(row.expiry),
    barcode: str(meta.barcode),
    notes: str(meta.notes),
    active: meta.active === undefined ? true : bool(meta.active, true)
  };
}

function supplierToCloud(row: LocalRow): Record<string, unknown> {
  const meta = parseJsonObject(row.meta_json);
  return {
    name: str(row.name),
    phone: str(row.phone),
    email: str(row.email),
    whatsapp: str(meta.whatsapp),
    website: str(meta.website),
    address: str(meta.address),
    notes: str(row.notes),
    active: str(row.status).trim().toLowerCase() !== "disattivo"
  };
}

const TO_CLOUD: Record<CloudEntity, (row: LocalRow) => Record<string, unknown>> = {
  clients: clientToCloud,
  services: serviceToCloud,
  appointments: appointmentToCloud,
  operators: operatorToCloud,
  packages: packageToCloud,
  products: productToCloud,
  suppliers: supplierToCloud
};

export function localRowToCloud(entity: CloudEntity, row: LocalRow): Record<string, unknown> {
  return TO_CLOUD[entity](row);
}

/* ------------------------------------------------------------------ */
/* Cloud -> locale                                                     */
/* ------------------------------------------------------------------ */

function clientToLocal(doc: CloudDoc, existing?: LocalRow): LocalColumns {
  const firstName = str(doc.name);
  const lastName = str(doc.surname);
  return {
    first_name: firstName,
    last_name: lastName,
    name: `${firstName} ${lastName}`.trim(),
    phone: str(doc.phone),
    email: str(doc.email),
    birthday: str(doc.birthDate),
    notes: str(doc.notes),
    favorite: bool(doc.favorite) ? 1 : 0,
    profile_json: mergeJson(existing?.profile_json, {
      allergies: str(doc.allergies),
      contraindications: str(doc.contraindications),
      healthNotes: str(doc.healthNotes),
      preferences: str(doc.preferences),
      nextRecallDate: str(doc.nextRecallDate)
    })
  };
}

function serviceToLocal(doc: CloudDoc, existing?: LocalRow): LocalColumns {
  return {
    name: str(doc.name),
    category: str(doc.category),
    price: num(doc.price),
    duration_min: Math.round(num(doc.durationMinutes, 60)),
    active: doc.active === undefined ? 1 : bool(doc.active, true) ? 1 : 0,
    meta_json: mergeJson(existing?.meta_json, {
      description: str(doc.description),
      recallAfterDays: doc.recallAfterDays === undefined ? undefined : doc.recallAfterDays,
      consumptions: Array.isArray(doc.consumptions) ? doc.consumptions : []
    })
  };
}


/** Offset giorni rispetto a oggi (Europe/Rome via data locale già convertita). */
export function dayOffsetFromToday(dateIso: string, today = new Date()): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateIso);
  if (!match) return 0;
  const target = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const base = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((target - base) / 86_400_000);
}

function appointmentToLocal(doc: CloudDoc, existing?: LocalRow): LocalColumns {
  const { dateIso, startTime } = cloudDateToLocal(doc.date, doc.startTime);
  const duration = Math.round(num(doc.durationMinutes, 60)) || 60;
  const endTime =
    normalizeClock(str(doc.endTime)) || addMinutesToClock(startTime, duration);
  const serviceName = str(doc.serviceName);
  return {
    client_id: str(doc.clientId),
    client_name: str(doc.clientNameSnapshot),
    service_id: str(doc.serviceId),
    service_name: serviceName,
    operator_id: str(doc.operatorId),
    operator_name: str(doc.operatorName),
    title: str(existing?.title) || serviceName,
    cabin: str(doc.room),
    date_iso: dateIso,
    date_label: italianDateLabel(dateIso),
    start_time: startTime,
    end_time: endTime,
    time_label: startTime,
    duration_min: duration,
    start_min: clockToMinutes(startTime) - 8 * 60,
    price: num(doc.price),
    status: appointmentStatusToLocal(doc.status),
    notes: str(doc.notes),
    package_id: str(doc.packageId),
    package_name: str(doc.packageNameSnapshot),
    reminder_minutes: Math.round(num(doc.reminderMinutes, 0)),
    day_offset: dayOffsetFromToday(dateIso)
  };
}

function operatorToLocal(doc: CloudDoc): LocalColumns {
  return {
    name: str(doc.displayName) || str(doc.name),
    email: str(doc.email),
    role: str(doc.role),
    phone: str(doc.phone),
    color: str(doc.color) || "#c48a97",
    status: operatorStatusToLocal(doc.status),
    member_uid: str(doc.memberUid)
  };
}

function packageToLocal(doc: CloudDoc): LocalColumns {
  const total = Math.round(num(doc.totalSessions));
  const used = Math.round(num(doc.usedSessions));
  const remaining =
    doc.remainingSessions === undefined
      ? Math.max(0, total - used)
      : Math.round(num(doc.remainingSessions));
  return {
    client_id: str(doc.clientId),
    client_name: str(doc.clientNameSnapshot),
    service_id: str(doc.serviceId),
    service_name: str(doc.serviceNameSnapshot),
    name: str(doc.name),
    total_sessions: total,
    used_sessions: used,
    remaining_sessions: remaining,
    price: num(doc.price),
    purchased_at: str(doc.purchasedAt),
    expires_at: str(doc.expiresAt),
    notes: str(doc.notes)
  };
}

function productToLocal(doc: CloudDoc, existing?: LocalRow): LocalColumns {
  return {
    name: str(doc.name),
    category_name: str(doc.category),
    supplier: str(doc.supplierNameSnapshot),
    quantity: num(doc.quantity),
    min_quantity: num(doc.minimumQuantity),
    unit: str(doc.unit, "pz") || "pz",
    price: num(doc.purchasePrice),
    expiry: str(doc.expiryDate),
    meta_json: mergeJson(existing?.meta_json, {
      brand: str(doc.brand),
      supplierId: str(doc.supplierId),
      targetQuantity: num(doc.targetQuantity),
      salePrice: num(doc.salePrice),
      barcode: str(doc.barcode),
      notes: str(doc.notes),
      active: doc.active === undefined ? true : bool(doc.active, true)
    })
  };
}

function supplierToLocal(doc: CloudDoc, existing?: LocalRow): LocalColumns {
  return {
    name: str(doc.name),
    phone: str(doc.phone),
    email: str(doc.email),
    notes: str(doc.notes),
    status: doc.active === undefined || bool(doc.active, true) ? "attivo" : "disattivo",
    meta_json: mergeJson(existing?.meta_json, {
      whatsapp: str(doc.whatsapp),
      website: str(doc.website),
      address: str(doc.address)
    })
  };
}

const TO_LOCAL: Record<
  CloudEntity,
  (doc: CloudDoc, existing?: LocalRow) => LocalColumns
> = {
  clients: clientToLocal,
  services: serviceToLocal,
  appointments: appointmentToLocal,
  operators: operatorToLocal,
  packages: packageToLocal,
  products: productToLocal,
  suppliers: supplierToLocal
};

export function cloudDocToLocalColumns(
  entity: CloudEntity,
  doc: CloudDoc,
  existingRow?: LocalRow
): LocalColumns {
  return TO_LOCAL[entity](doc, existingRow);
}

/** Etichetta leggibile per liste conflitti/UI. */
export function entityLabel(
  entity: CloudEntity,
  data: Record<string, unknown> | null | undefined,
  fallbackId: string
): string {
  if (!data) return fallbackId;
  const candidates = [
    data.displayName,
    data.name && data.surname ? `${str(data.name)} ${str(data.surname)}` : data.name,
    data.clientNameSnapshot,
    data.serviceName,
    data.name
  ];
  for (const candidate of candidates) {
    const value = str(candidate).trim();
    if (value) return value;
  }
  return fallbackId;
}

export const ENTITY_LABEL_IT: Record<CloudEntity, string> = {
  clients: "Cliente",
  services: "Servizio",
  appointments: "Appuntamento",
  operators: "Operatrice",
  packages: "Pacchetto",
  products: "Prodotto",
  suppliers: "Fornitore"
};
