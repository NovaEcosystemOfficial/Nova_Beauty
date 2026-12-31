import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from "react";
import type { AppointmentListQuery, AppointmentSort } from "../../models/Appointment";
import {
  DEFAULT_CENTER_NAME,
  DEFAULT_CENTER_PROFILE,
  type CenterProfile
} from "../../models/Center";
import { uiStatusToDomain } from "../../models/Appointment";
import type { ServiceListQuery, ServiceSort } from "../../models/Service";
import {
  createAppointmentViaRepository,
  deleteAppointmentRemote,
  dtoToWorkflowAppointment,
  listAppointments,
  updateAppointmentRemote
} from "../data/appointmentsApi";
import {
  createClientRemote,
  deleteClientRemote,
  dtoToWorkflowShape,
  listClients,
  updateClientRemote
} from "../data/clientsApi";
import {
  createServiceViaRepository,
  deleteServiceViaRepository,
  dtoToWorkflowService,
  listServices,
  updateServiceViaRepository
} from "../data/servicesApi";
import {
  createSupplierRemote,
  deleteSupplierRemote,
  dtoToWorkflowSupplier,
  listSuppliers,
  supplierMetaJson,
  updateSupplierRemote
} from "../data/suppliersApi";
import { getCenter, loadSampleDataRemote, updateCenter } from "../data/studioApi";
import type { ClientListQuery, ClientSort } from "../../models/Client";
import {
  dateIsoFromOffset,
  dayOffsetFromDateIso,
  isValidDateIso,
  italianDateLabel,
  todayIsoRome
} from "../../core/date";

export type ApptStatus = "confermato" | "da_confermare" | "completato" | "annullato";

export type WorkflowClient = {
  id: string;
  name: string;
  phone: string;
  email: string;
  birthday: string;
  notes: string;
  favorite: boolean;
  status: "attivo" | "inattivo" | "nuovo";
  lastAppointment: string;
  lastTreatment: string;
  nextAppointment: string;
  totalSpent: number;
  tags: string[];
  diaryPlaceholders: string[];
  historyLines: string[];
  /** Presenti dopo sync SQLite (Sprint 2). */
  firstName?: string;
  lastName?: string;
  createdAt?: string;
  updatedAt?: string;
};

export type ClientEditDraft = {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  birthday: string;
  notes: string;
  status: WorkflowClient["status"];
  favorite: boolean;
};

export type WorkflowAppointment = {
  id: string;
  clientId: string;
  client: string;
  phone: string;
  email: string;
  service: string;
  operator: string;
  cabin: string;
  dateLabel: string;
  timeLabel: string;
  startMin: number;
  durationMin: number;
  price: number;
  notes: string;
  status: ApptStatus;
  dayOffset: number;
  history: string;
  lastTreatment: string;
  isNew?: boolean;
  justCompleted?: boolean;
  /** Presenti dopo sync SQLite (Sprint 3). */
  serviceId?: string;
  operatorId?: string;
  title?: string;
  dateIso?: string;
  startTime?: string;
  endTime?: string;
};

export type AppointmentEditDraft = {
  clientId: string;
  client: string;
  phone: string;
  email: string;
  operator: string;
  /** Id operatrice reale (SQLite/cloud); assente = derivato dal nome (fallback). */
  operatorId?: string;
  cabin: string;
  service: string;
  dateIso: string;
  dateLabel: string;
  timeLabel: string;
  durationMin: number;
  price: number;
  notes: string;
  status: ApptStatus;
  dayOffset?: number;
};

export type ActivityItem = {
  id: string;
  time: string;
  text: string;
  isNew?: boolean;
};

export type ToastItem = {
  id: string;
  message: string;
};

export type NewAppointmentDraft = {
  clientId: string;
  client: string;
  phone: string;
  email: string;
  operator: string;
  /** Id operatrice reale (SQLite/cloud); assente = derivato dal nome (fallback). */
  operatorId?: string;
  cabin: string;
  service: string;
  serviceId?: string;
  dateIso: string;
  dateLabel: string;
  timeLabel: string;
  durationMin: number;
  price: number;
  notes: string;
};

export type WorkflowService = {
  id: string;
  name: string;
  category: string;
  durationMin: number;
  price: number;
  products: string;
  productList: string[];
  operators: string[];
  color: string;
  active: boolean;
  description: string;
  lastEdited: string;
  tone: string;
  soldCount: number;
  cabin?: string;
};

export type ServiceEditDraft = {
  name: string;
  durationMin: number;
  price: number;
  description: string;
  category?: string;
  products?: string;
  operators?: string[];
  color?: string;
  active?: boolean;
  cabin?: string;
};

export type SupplierStatus = "attivo" | "disattivo";

export type SupplierReorderMethod = "sito" | "email" | "whatsapp" | "telefono" | "manuale";

export type SupplierLinkedProduct = {
  name: string;
  sku: string;
  stockHint: string;
};

export type WorkflowSupplier = {
  id: string;
  name: string;
  category: string;
  status: SupplierStatus;
  lastOrder: string;
  contact: string;
  phone: string;
  email: string;
  whatsapp: string;
  website: string;
  catalogUrl: string;
  address: string;
  vat: string;
  avgDelivery: string;
  minOrder: string;
  reorderMethod: SupplierReorderMethod;
  notes: string;
  productsCount: number;
  ordersValue: string;
  reliability: string;
  logoTone: "primary" | "mint" | "gold" | "lavender" | "rose";
  logoInitials: string;
  linkedProducts: SupplierLinkedProduct[];
};

export type DesktopNavKey =
  | "dashboard"
  | "agenda"
  | "clients"
  | "services"
  | "inventory"
  | "suppliers"
  | "studio"
  | "reports"
  | "settings";

export type NewClientDraft = {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  birthday: string;
  preferredOperator: string;
  privacyConsent: boolean;
  notes: string;
  gender?: string;
  address?: string;
  city?: string;
  zip?: string;
  fiscalCode?: string;
  marketingConsent?: boolean;
  profilePhoto?: boolean;
  allergies?: string;
  pathologies?: string;
  preferences?: string;
};

export type NewServiceDraft = {
  category: string;
  name: string;
  durationMin: number;
  price: number;
  products: string;
  operators: string[];
  color: string;
  description?: string;
  cabin?: string;
};

export type NewSupplierDraft = {
  name: string;
  category: string;
  contact: string;
  phone: string;
  email: string;
  whatsapp?: string;
  website?: string;
  catalogUrl?: string;
  address?: string;
  vat?: string;
  avgDelivery?: string;
  minOrder?: string;
  reorderMethod?: SupplierReorderMethod;
  notes: string;
};

export type SupplierUpdateDraft = NewSupplierDraft & {
  status?: SupplierStatus;
};

type DemoWorkflowValue = {
  clients: WorkflowClient[];
  services: WorkflowService[];
  suppliers: WorkflowSupplier[];
  appointments: WorkflowAppointment[];
  activities: ActivityItem[];
  toasts: ToastItem[];
  appointmentsToday: number;
  revenueExpected: number;
  revenueCompleted: number;
  inventoryScaledHint: boolean;
  reportsPulse: boolean;
  studioName: string;
  studioOwner: string;
  studioSlogan: string;
  studioAddress: string;
  studioPhone: string;
  studioEmail: string;
  studioLogoUrl: string | null;
  setStudioName: (name: string) => void;
  setStudioLogoUrl: (url: string | null) => void;
  saveStudioIdentity: (patch: Partial<CenterProfile>) => Promise<void>;
  loadSampleData: () => Promise<void>;
  sampleRevision: number;
  newApptDrawerOpen: boolean;
  newApptClientId: string | null;
  newApptDateIso: string;
  newClientWizardOpen: boolean;
  lastCreatedClientId: string | null;
  detailApptId: string | null;
  completeDialogOpen: boolean;
  navRequest: { key: DesktopNavKey; token: number } | null;
  inventoryFocusCode: string | null;
  supplierFocusKey: string | null;
  openNewAppointment: (clientId?: string | null, dateIso?: string) => void;
  closeNewAppointment: () => void;
  setNewApptClientId: (clientId: string | null) => void;
  openNewClientWizard: () => void;
  closeNewClientWizard: () => void;
  clearLastCreatedClientId: () => void;
  bookAppointment: (draft: NewAppointmentDraft) => Promise<boolean>;
  updateAppointment: (id: string, draft: AppointmentEditDraft) => Promise<boolean>;
  deleteAppointment: (id: string) => Promise<boolean>;
  reloadAppointments: (query?: AppointmentListQuery) => Promise<void>;
  createClient: (draft: NewClientDraft) => Promise<string>;
  updateClient: (id: string, draft: ClientEditDraft) => Promise<boolean>;
  deleteClient: (id: string) => Promise<boolean>;
  reloadClients: (query?: ClientListQuery) => Promise<void>;
  createService: (draft: NewServiceDraft) => Promise<string | null>;
  updateService: (id: string, draft: ServiceEditDraft) => Promise<boolean>;
  deleteService: (id: string) => Promise<boolean>;
  duplicateService: (id: string) => Promise<string | null>;
  reloadServices: (query?: ServiceListQuery) => Promise<void>;
  createSupplier: (draft: NewSupplierDraft) => Promise<string>;
  updateSupplier: (id: string, draft: SupplierUpdateDraft) => Promise<boolean>;
  toggleSupplierStatus: (id: string) => Promise<boolean>;
  deleteSupplier: (id: string) => Promise<boolean>;
  reloadSuppliers: () => Promise<void>;
  openInventoryProduct: (productCode: string) => void;
  openSupplierModule: (supplierIdOrName: string) => void;
  clearInventoryFocus: () => void;
  clearSupplierFocus: () => void;
  openAppointmentDetail: (id: string) => void;
  closeAppointmentDetail: () => void;
  openCompleteDialog: () => void;
  closeCompleteDialog: () => void;
  completeAppointment: (payload: {
    amount: number;
    paymentMethod: string;
    products: string;
    notes: string;
  }) => void;
  dismissToast: (id: string) => void;
  pushToast: (message: string) => void;
  getClient: (id: string) => WorkflowClient | undefined;
  getService: (id: string) => WorkflowService | undefined;
  clearApptFlags: (id: string) => void;
};

const INITIAL_CLIENTS: WorkflowClient[] = [
  {
    id: "c1",
    name: "Giulia Rossi",
    phone: "+39 340 112 8890",
    email: "giulia.rossi@email.it",
    birthday: "12 marzo",
    notes: "Preferisce trattamenti mattutini. Pelle sensibile — evitare retinolo.",
    favorite: true,
    status: "attivo",
    lastAppointment: "2 ago 2026",
    lastTreatment: "Pulizia viso deep",
    nextAppointment: "Oggi · 09:00",
    totalSpent: 1240,
    tags: ["VIP", "Viso"],
    diaryPlaceholders: ["Before/After viso", "Mappa zone", "Follow-up"],
    historyLines: ["Pulizia viso · 2 ago", "Peeling · 15 giu", "Idratazione · 2 mag"]
  },
  {
    id: "c2",
    name: "Sara Bianchi",
    phone: "+39 333 441 2098",
    email: "sara.b@email.it",
    birthday: "4 luglio",
    notes: "Chiedere conferma SMS 24h prima.",
    favorite: true,
    status: "attivo",
    lastAppointment: "28 lug 2026",
    lastTreatment: "Massaggio rilassante",
    nextAppointment: "Oggi · 11:30",
    totalSpent: 860,
    tags: ["Massaggi"],
    diaryPlaceholders: ["Zona schiena", "Preferenze olio"],
    historyLines: ["Massaggio · 28 lug", "Pressoterapia · 10 giu"]
  },
  {
    id: "c3",
    name: "Elena Conti",
    phone: "+39 348 990 4412",
    email: "elena.conti@email.it",
    birthday: "22 gennaio",
    notes: "Allergia a lattice. Preferisce cabina 2.",
    favorite: false,
    status: "attivo",
    lastAppointment: "20 lug 2026",
    lastTreatment: "Epilazione gambe",
    nextAppointment: "Oggi · 14:15",
    totalSpent: 620,
    tags: ["Epilazione"],
    diaryPlaceholders: ["Zone trattate"],
    historyLines: ["Epilazione · 20 lug", "Epilazione · 18 giu"]
  },
  {
    id: "c4",
    name: "Marta Greco",
    phone: "+39 347 221 0088",
    email: "marta.greco@email.it",
    birthday: "9 settembre",
    notes: "Ciclo trucco permanente in corso (3a seduta).",
    favorite: false,
    status: "attivo",
    lastAppointment: "15 lug 2026",
    lastTreatment: "Trucco permanente",
    nextAppointment: "Oggi · 16:00",
    totalSpent: 1890,
    tags: ["VIP", "PMU"],
    diaryPlaceholders: ["Sopracciglia", "Pigmento"],
    historyLines: ["PMU · 15 lug", "PMU · 20 mag"]
  },
  {
    id: "c5",
    name: "Chiara Ferri",
    phone: "+39 331 778 4501",
    email: "chiara.ferri@email.it",
    birthday: "30 novembre",
    notes: "Nuova cliente — scheda anamnesi da completare.",
    favorite: false,
    status: "nuovo",
    lastAppointment: "—",
    lastTreatment: "—",
    nextAppointment: "8 ago · 10:00",
    totalSpent: 0,
    tags: ["Nuova"],
    diaryPlaceholders: ["Anamnesi"],
    historyLines: []
  },
  {
    id: "c6",
    name: "Laura Neri",
    phone: "+39 339 120 6677",
    email: "laura.neri@email.it",
    birthday: "18 maggio",
    notes: "Non risponde da 3 mesi. Riattivazione consigliata.",
    favorite: false,
    status: "inattivo",
    lastAppointment: "12 apr 2026",
    lastTreatment: "Manicure spa",
    nextAppointment: "Non pianificato",
    totalSpent: 410,
    tags: ["Da richiamare"],
    diaryPlaceholders: [],
    historyLines: ["Manicure · 12 apr"]
  },
  {
    id: "c7",
    name: "Francesca Villa",
    phone: "+39 345 889 3310",
    email: "f.villa@email.it",
    birthday: "2 febbraio",
    notes: "Pacchetto 5 sedute — 2 rimanenti.",
    favorite: true,
    status: "attivo",
    lastAppointment: "30 lug 2026",
    lastTreatment: "Pressoterapia",
    nextAppointment: "12 ago · 15:30",
    totalSpent: 980,
    tags: ["Pacchetto"],
    diaryPlaceholders: ["Gambe", "Circonferenze"],
    historyLines: ["Pressoterapia · 30 lug", "Pressoterapia · 16 lug"]
  },
  {
    id: "c8",
    name: "Valentina Russo",
    phone: "+39 320 554 7788",
    email: "v.russo@email.it",
    birthday: "27 agosto",
    notes: "Preferisce prodotti bio. Budget medio-alto.",
    favorite: false,
    status: "attivo",
    lastAppointment: "25 lug 2026",
    lastTreatment: "Peeling enzimatico",
    nextAppointment: "19 ago · 11:00",
    totalSpent: 745,
    tags: ["Viso", "Bio"],
    diaryPlaceholders: ["Texture pelle"],
    historyLines: ["Peeling · 25 lug", "Pulizia · 1 giu"]
  }
];

/** Seed di riferimento (demo). La UI legge SOLO da SQLite via IPC — non usare come state. */
const INITIAL_APPOINTMENTS: WorkflowAppointment[] = [
  {
    id: "a1",
    clientId: "c1",
    client: "Giulia Rossi",
    phone: "+39 340 112 8890",
    email: "giulia.rossi@email.it",
    service: "Pulizia viso deep",
    operator: "Fabio",
    cabin: "Cabina 1",
    dateLabel: italianDateLabel(dateIsoFromOffset(0)),
    timeLabel: "09:00",
    startMin: 60,
    durationMin: 60,
    price: 65,
    notes: "Pelle sensibile. Cabina 1 preferita.",
    status: "confermato",
    dayOffset: 0,
    history: "Cliente VIP · 12 visite",
    lastTreatment: "Peeling enzimatico · 15 giu"
  },
  {
    id: "a2",
    clientId: "c2",
    client: "Sara Bianchi",
    phone: "+39 333 441 2098",
    email: "sara.b@email.it",
    service: "Massaggio rilassante",
    operator: "Fabio",
    cabin: "Cabina 1",
    dateLabel: italianDateLabel(dateIsoFromOffset(0)),
    timeLabel: "11:30",
    startMin: 210,
    durationMin: 60,
    price: 55,
    notes: "Conferma SMS inviata ieri.",
    status: "da_confermare",
    dayOffset: 0,
    history: "8 visite · pacchetto massaggi 3/5",
    lastTreatment: "Massaggio · 28 lug"
  },
  {
    id: "a3",
    clientId: "c3",
    client: "Elena Conti",
    phone: "+39 348 990 4412",
    email: "elena.conti@email.it",
    service: "Epilazione gambe",
    operator: "Laura",
    cabin: "Cabina 2",
    dateLabel: italianDateLabel(dateIsoFromOffset(0)),
    timeLabel: "14:15",
    startMin: 375,
    durationMin: 45,
    price: 40,
    notes: "Allergia lattice — guanti nitrile.",
    status: "confermato",
    dayOffset: 0,
    history: "6 visite · cabina 2",
    lastTreatment: "Epilazione · 20 lug"
  },
  {
    id: "a4",
    clientId: "c4",
    client: "Marta Greco",
    phone: "+39 347 221 0088",
    email: "marta.greco@email.it",
    service: "Trucco permanente",
    operator: "Fabio",
    cabin: "Cabina 1",
    dateLabel: italianDateLabel(dateIsoFromOffset(0)),
    timeLabel: "16:00",
    startMin: 480,
    durationMin: 90,
    price: 180,
    notes: "3ª seduta ciclo PMU.",
    status: "confermato",
    dayOffset: 0,
    history: "Ciclo PMU in corso",
    lastTreatment: "PMU · 15 lug"
  },
  {
    id: "a5",
    clientId: "c5",
    client: "Chiara Ferri",
    phone: "+39 331 778 4501",
    email: "chiara.ferri@email.it",
    service: "Consulenza nuova cliente",
    operator: "Laura",
    cabin: "Cabina 3",
    dateLabel: italianDateLabel(dateIsoFromOffset(0)),
    timeLabel: "10:00",
    startMin: 120,
    durationMin: 30,
    price: 0,
    notes: "Anamnesi da completare.",
    status: "completato",
    dayOffset: 0,
    history: "Prima visita",
    lastTreatment: "—"
  },
  {
    id: "a6",
    clientId: "c6",
    client: "Laura Neri",
    phone: "+39 339 120 6677",
    email: "laura.neri@email.it",
    service: "Manicure spa",
    operator: "Laura",
    cabin: "Cabina 2",
    dateLabel: italianDateLabel(dateIsoFromOffset(0)),
    timeLabel: "13:00",
    startMin: 300,
    durationMin: 45,
    price: 35,
    notes: "Ha annullato.",
    status: "annullato",
    dayOffset: 0,
    history: "4 visite",
    lastTreatment: "Manicure · 12 apr"
  },
  {
    id: "a7",
    clientId: "c7",
    client: "Francesca Villa",
    phone: "+39 345 889 3310",
    email: "f.villa@email.it",
    service: "Pressoterapia",
    operator: "Fabio",
    cabin: "Cabina 2",
    dateLabel: italianDateLabel(dateIsoFromOffset(1)),
    timeLabel: "09:30",
    startMin: 90,
    durationMin: 45,
    price: 45,
    notes: "Pacchetto attivo",
    status: "confermato",
    dayOffset: 1,
    history: "Pacchetto attivo",
    lastTreatment: "Pressoterapia · 30 lug"
  },
  {
    id: "a8",
    clientId: "c8",
    client: "Valentina Russo",
    phone: "+39 320 554 7788",
    email: "v.russo@email.it",
    service: "Peeling enzimatico",
    operator: "Laura",
    cabin: "Cabina 1",
    dateLabel: italianDateLabel(dateIsoFromOffset(2)),
    timeLabel: "11:00",
    startMin: 180,
    durationMin: 60,
    price: 80,
    notes: "Prodotti bio",
    status: "da_confermare",
    dayOffset: 2,
    history: "5 visite",
    lastTreatment: "Peeling · 25 lug"
  }
];

const INITIAL_ACTIVITIES: ActivityItem[] = [];

function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "NF";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
}

function parseTimeToStartMin(timeLabel: string): number {
  const [h, m] = timeLabel.split(":").map(Number);
  return (h - 8) * 60 + (m || 0);
}

function operatorIdFromName(name: string): string {
  const n = name.trim().toLowerCase();
  if (n === "fabio") return "op-fabio";
  if (n === "laura") return "op-laura";
  if (!n) return "";
  return `op-${n.replace(/\s+/g, "-")}`;
}

function inferDateIso(dateLabel: string, dayOffset = 0): string {
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(dateLabel.trim());
  if (iso && isValidDateIso(iso[1])) return iso[1];
  return dateIsoFromOffset(dayOffset);
}

function nowTimeLabel(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const DemoWorkflowContext = createContext<DemoWorkflowValue | null>(null);

export function DemoWorkflowProvider({ children }: { children: ReactNode }) {
  const [clients, setClients] = useState<WorkflowClient[]>([]);
  const [clientSort, setClientSort] = useState<ClientSort>("name_asc");
  const [services, setServices] = useState<WorkflowService[]>([]);
  const [serviceSort, setServiceSort] = useState<ServiceSort>("name_asc");
  const [suppliers, setSuppliers] = useState<WorkflowSupplier[]>([]);
  const [appointments, setAppointments] = useState<WorkflowAppointment[]>([]);
  const [appointmentSort, setAppointmentSort] = useState<AppointmentSort>("date_asc");
  const [activities, setActivities] = useState(INITIAL_ACTIVITIES);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [appointmentsToday, setAppointmentsToday] = useState(8);
  const [revenueExpected, setRevenueExpected] = useState(375);
  const [revenueCompleted, setRevenueCompleted] = useState(0);
  const [inventoryScaledHint, setInventoryScaledHint] = useState(false);
  const [reportsPulse, setReportsPulse] = useState(false);
  const [studioName, setStudioNameState] = useState(DEFAULT_CENTER_NAME);
  const [studioOwner, setStudioOwnerState] = useState("");
  const [studioSlogan, setStudioSloganState] = useState("");
  const [studioAddress, setStudioAddressState] = useState("");
  const [studioPhone, setStudioPhoneState] = useState("");
  const [studioEmail, setStudioEmailState] = useState("");
  const [studioLogoUrl, setStudioLogoUrlState] = useState<string | null>(null);
  const [sampleRevision, setSampleRevision] = useState(0);
  const centerRef = useRef<CenterProfile>(DEFAULT_CENTER_PROFILE);
  const [newApptDrawerOpen, setNewApptDrawerOpen] = useState(false);
  const [newApptClientId, setNewApptClientId] = useState<string | null>(null);
  const [newApptDateIso, setNewApptDateIso] = useState<string>(() => todayIsoRome());
  const [newClientWizardOpen, setNewClientWizardOpen] = useState(false);
  const [lastCreatedClientId, setLastCreatedClientId] = useState<string | null>(null);
  const [detailApptId, setDetailApptId] = useState<string | null>(null);
  const [completeDialogOpen, setCompleteDialogOpen] = useState(false);
  const [navRequest, setNavRequest] = useState<{ key: DesktopNavKey; token: number } | null>(null);
  const [inventoryFocusCode, setInventoryFocusCode] = useState<string | null>(null);
  const [supplierFocusKey, setSupplierFocusKey] = useState<string | null>(null);

  const pushToast = useCallback((message: string) => {
    const id = `t-${Date.now()}`;
    setToasts((prev) => [...prev, { id, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
  }, []);

  const applyCenter = useCallback((profile: CenterProfile) => {
    centerRef.current = profile;
    setStudioNameState(profile.name.trim() || DEFAULT_CENTER_NAME);
    setStudioOwnerState(profile.ownerName);
    setStudioSloganState(profile.slogan);
    setStudioAddressState(profile.address);
    setStudioPhoneState(profile.phone);
    setStudioEmailState(profile.email);
    setStudioLogoUrlState(profile.logoUrl || null);
  }, []);

  const saveStudioIdentity = useCallback(
    async (patch: Partial<CenterProfile>) => {
      const merged: CenterProfile = {
        ...centerRef.current,
        ...patch,
        name: (patch.name ?? centerRef.current.name).trim() || DEFAULT_CENTER_NAME,
        ownerName: (patch.ownerName ?? centerRef.current.ownerName).trim()
      };
      applyCenter(merged);
      const result = await updateCenter(merged);
      if (!result.ok) {
        if (result.code !== "NO_IPC") {
          pushToast(result.message || "Errore salvataggio studio");
        }
        return;
      }
      applyCenter(result.data);
    },
    [applyCenter, pushToast]
  );

  const setStudioName = useCallback(
    (name: string) => {
      void saveStudioIdentity({ name });
    },
    [saveStudioIdentity]
  );

  const setStudioLogoUrl = useCallback(
    (url: string | null) => {
      void saveStudioIdentity({ logoUrl: url ?? "" });
    },
    [saveStudioIdentity]
  );

  useEffect(() => {
    void (async () => {
      const result = await getCenter();
      if (!result.ok) return;
      applyCenter(result.data);
    })();
  }, [applyCenter]);

  const pushActivity = useCallback((text: string) => {
    const item: ActivityItem = {
      id: `act-${Date.now()}`,
      time: nowTimeLabel(),
      text,
      isNew: true
    };
    setActivities((prev) => [item, ...prev].slice(0, 12));
    window.setTimeout(() => {
      setActivities((prev) => prev.map((a) => (a.id === item.id ? { ...a, isNew: false } : a)));
    }, 1800);
  }, []);

  const openNewAppointment = useCallback((clientId?: string | null, dateIso?: string) => {
    setNewApptClientId(clientId ?? null);
    setNewApptDateIso(dateIso && isValidDateIso(dateIso) ? dateIso : todayIsoRome());
    setNewApptDrawerOpen(true);
  }, []);

  const closeNewAppointment = useCallback(() => {
    setNewApptDrawerOpen(false);
  }, []);

  const openNewClientWizard = useCallback(() => {
    setNewClientWizardOpen(true);
  }, []);

  const closeNewClientWizard = useCallback(() => {
    setNewClientWizardOpen(false);
  }, []);

  const clearLastCreatedClientId = useCallback(() => {
    setLastCreatedClientId(null);
  }, []);

  const reloadClients = useCallback(
    async (query: ClientListQuery = {}) => {
      const sort = query.sort ?? clientSort;
      const result = await listClients({ ...query, sort });
      if (!result.ok) {
        if (result.code !== "NO_IPC") {
          pushToast(result.message || "Errore caricamento clienti");
        }
        return;
      }
      if (query.sort) setClientSort(query.sort);
      setClients(result.data.map(dtoToWorkflowShape));
    },
    [clientSort, pushToast]
  );

  useEffect(() => {
    void reloadClients({ sort: "name_asc" });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- boot once

  const reloadAppointments = useCallback(
    async (query: AppointmentListQuery = {}) => {
      const sort = query.sort ?? appointmentSort;
      const result = await listAppointments({ ...query, sort });
      if (!result.ok) {
        pushToast(result.message || "Errore caricamento appuntamenti da repository");
        return;
      }
      if (query.sort) setAppointmentSort(query.sort);
      // Fonte unica: SQLite via IPC (mai INITIAL_APPOINTMENTS statici).
      setAppointments(result.data.map(dtoToWorkflowAppointment));
    },
    [appointmentSort, pushToast]
  );

  useEffect(() => {
    void reloadAppointments({ sort: "date_asc" });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- boot once

  const reloadServices = useCallback(
    async (query: ServiceListQuery = {}) => {
      const sort = query.sort ?? serviceSort;
      const result = await listServices({ ...query, sort });
      if (!result.ok) {
        pushToast(result.message || "Errore caricamento servizi da repository");
        return;
      }
      if (query.sort) setServiceSort(query.sort);
      setServices(result.data.map(dtoToWorkflowService));
    },
    [pushToast, serviceSort]
  );

  useEffect(() => {
    void reloadServices({ sort: "name_asc" });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- boot once

  const reloadSuppliers = useCallback(async () => {
    const result = await listSuppliers();
    if (!result.ok) {
      if (result.code !== "ENGINE_UNAVAILABLE" && result.code !== "NO_IPC") {
        pushToast(result.message || "Errore caricamento fornitori");
      }
      return;
    }
    setSuppliers(result.data.map(dtoToWorkflowSupplier));
  }, [pushToast]);

  useEffect(() => {
    void reloadSuppliers();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- boot once

  const loadSampleData = useCallback(async () => {
    const result = await loadSampleDataRemote();
    if (!result.ok) {
      if (result.code !== "NO_IPC") {
        pushToast(result.message || "Impossibile caricare i dati di esempio");
      }
      return;
    }
    await reloadClients();
    await reloadAppointments();
    await reloadServices();
    await reloadSuppliers();
    setSampleRevision((current) => current + 1);
    const total =
      result.data.clients +
      result.data.appointments +
      result.data.services +
      result.data.products +
      result.data.suppliers;
    pushToast(
      total > 0
        ? "Dati di esempio caricati nelle sezioni vuote"
        : "Le sezioni hanno già dei dati: l'esempio non ha sostituito nulla"
    );
  }, [pushToast, reloadAppointments, reloadClients, reloadServices, reloadSuppliers]);

  const createClient = useCallback(
    async (draft: NewClientDraft) => {
      const name = `${draft.firstName.trim()} ${draft.lastName.trim()}`.trim();
      const noteParts = [
        draft.notes.trim(),
        draft.gender ? `Sesso · ${draft.gender}` : "",
        draft.address || draft.city || draft.zip
          ? `Indirizzo · ${[draft.address, draft.zip, draft.city].filter(Boolean).join(", ")}`
          : "",
        draft.fiscalCode ? `CF · ${draft.fiscalCode}` : "",
        draft.allergies ? `Allergie · ${draft.allergies}` : "",
        draft.pathologies ? `Patologie · ${draft.pathologies}` : "",
        draft.preferences ? `Preferenze · ${draft.preferences}` : "",
        draft.marketingConsent ? "Marketing · consenso attivo" : "",
        draft.profilePhoto ? "Foto profilo · caricata (demo)" : ""
      ].filter(Boolean);

      const notes = noteParts.join("\n") || draft.notes.trim();
      const phone = draft.phone.trim();
      const email = draft.email.trim();
      const profileJson = JSON.stringify({
        lastAppointment: "—",
        lastTreatment: "—",
        nextAppointment: "—",
        totalSpent: 0,
        tags: ["Nuova", ...(draft.privacyConsent ? ["Privacy ok"] : [])],
        diaryPlaceholders: ["Scheda anamnesi"],
        historyLines: []
      });

      const result = await createClientRemote({
        firstName: draft.firstName.trim(),
        lastName: draft.lastName.trim(),
        phone: phone || undefined,
        email: email || undefined,
        birthday: draft.birthday.trim() || undefined,
        notes,
        favorite: false,
        status: "nuovo",
        profileJson
      });

      if (!result.ok) {
        if (result.code === "NO_IPC") {
          const id = `c-${Date.now()}`;
          const client: WorkflowClient = {
            id,
            name,
            phone: phone || "—",
            email: email || "—",
            birthday: draft.birthday.trim() || "—",
            notes,
            favorite: false,
            status: "nuovo",
            lastAppointment: "—",
            lastTreatment: "—",
            nextAppointment: "—",
            totalSpent: 0,
            tags: ["Nuova", ...(draft.privacyConsent ? ["Privacy ok"] : [])],
            diaryPlaceholders: ["Scheda anamnesi"],
            historyLines: [],
            firstName: draft.firstName.trim(),
            lastName: draft.lastName.trim(),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };
          setClients((prev) => [client, ...prev]);
          setLastCreatedClientId(id);
          pushToast("Cliente creato");
          pushActivity(`Nuovo cliente creato · ${name}`);
          return id;
        }
        pushToast(result.message || "Impossibile creare il cliente");
        return "";
      }

      const shaped = dtoToWorkflowShape(result.data);
      setClients((prev) => {
        const without = prev.filter((c) => c.id !== shaped.id);
        return [shaped, ...without];
      });
      setLastCreatedClientId(shaped.id);
      pushToast("Cliente creato");
      pushActivity(`Nuovo cliente creato · ${shaped.name}`);
      void reloadClients({ sort: clientSort });
      return shaped.id;
    },
    [clientSort, pushActivity, pushToast, reloadClients]
  );

  const updateClient = useCallback(
    async (id: string, draft: ClientEditDraft) => {
      const result = await updateClientRemote({
        id,
        firstName: draft.firstName.trim(),
        lastName: draft.lastName.trim(),
        phone: draft.phone.trim() === "—" ? "" : draft.phone.trim(),
        email: draft.email.trim() === "—" ? "" : draft.email.trim(),
        birthday: draft.birthday.trim() === "—" ? "" : draft.birthday.trim(),
        notes: draft.notes,
        status: draft.status,
        favorite: draft.favorite
      });
      if (!result.ok) {
        if (result.code === "NO_IPC") {
          setClients((prev) =>
            prev.map((c) =>
              c.id === id
                ? {
                    ...c,
                    firstName: draft.firstName.trim(),
                    lastName: draft.lastName.trim(),
                    name: `${draft.firstName.trim()} ${draft.lastName.trim()}`.trim(),
                    phone: draft.phone.trim() || "—",
                    email: draft.email.trim() || "—",
                    birthday: draft.birthday.trim() || "—",
                    notes: draft.notes,
                    status: draft.status,
                    favorite: draft.favorite,
                    updatedAt: new Date().toISOString()
                  }
                : c
            )
          );
          pushToast("Cliente aggiornato");
          return true;
        }
        pushToast(result.message || "Impossibile aggiornare il cliente");
        return false;
      }
      const shaped = dtoToWorkflowShape(result.data);
      setClients((prev) => prev.map((c) => (c.id === id ? { ...c, ...shaped } : c)));
      pushToast("Cliente aggiornato");
      void reloadClients({ sort: clientSort });
      return true;
    },
    [clientSort, pushToast, reloadClients]
  );

  const deleteClient = useCallback(
    async (id: string) => {
      const existing = clients.find((c) => c.id === id);
      const result = await deleteClientRemote(id);
      if (!result.ok) {
        if (result.code === "NO_IPC") {
          setClients((prev) => prev.filter((c) => c.id !== id));
          pushToast("Cliente eliminato");
          if (existing) pushActivity(`Cliente eliminato · ${existing.name}`);
          return true;
        }
        pushToast(result.message || "Impossibile eliminare il cliente");
        return false;
      }
      setClients((prev) => prev.filter((c) => c.id !== id));
      pushToast("Cliente eliminato");
      if (existing) pushActivity(`Cliente eliminato · ${existing.name}`);
      void reloadClients({ sort: clientSort });
      return true;
    },
    [clientSort, clients, pushActivity, pushToast, reloadClients]
  );

  const createService = useCallback(
    async (draft: NewServiceDraft) => {
      const operators = draft.operators.length ? draft.operators : ["Fabio"];
      const result = await createServiceViaRepository({
        name: draft.name.trim(),
        category: draft.category,
        durationMin: draft.durationMin,
        price: draft.price,
        products: draft.products.trim() || "—",
        operatorsJson: JSON.stringify(operators),
        color: draft.color,
        active: true,
        metaJson: JSON.stringify({
          description: (draft.description ?? "").trim(),
          lastEdited: new Date().toLocaleDateString("it-IT", {
            day: "numeric",
            month: "short",
            year: "numeric"
          }),
          tone: "primary",
          soldCount: 0,
          cabin: draft.cabin
        })
      });
      if (!result.ok) {
        pushToast(result.message || "Impossibile creare il servizio");
        return null;
      }
      await reloadServices({ sort: serviceSort });
      pushToast("Servizio creato");
      pushActivity(`Nuovo servizio creato · ${result.data.name}`);
      return result.data.id;
    },
    [pushActivity, pushToast, reloadServices, serviceSort]
  );

  const updateService = useCallback(
    async (id: string, draft: ServiceEditDraft) => {
      const existing = services.find((s) => s.id === id);
      const meta = {
        description: draft.description.trim(),
        lastEdited: new Date().toLocaleDateString("it-IT", {
          day: "numeric",
          month: "short",
          year: "numeric"
        }),
        tone: existing?.tone ?? "primary",
        soldCount: existing?.soldCount ?? 0,
        cabin: draft.cabin ?? existing?.cabin
      };
      const result = await updateServiceViaRepository({
        id,
        name: draft.name.trim(),
        durationMin: draft.durationMin,
        price: draft.price,
        category: draft.category,
        products: draft.products,
        operatorsJson: draft.operators ? JSON.stringify(draft.operators) : undefined,
        color: draft.color,
        active: draft.active,
        metaJson: JSON.stringify(meta)
      });
      if (!result.ok) {
        pushToast(result.message || "Impossibile aggiornare il servizio");
        return false;
      }
      await reloadServices({ sort: serviceSort });
      pushToast("Servizio aggiornato");
      return true;
    },
    [pushToast, reloadServices, serviceSort, services]
  );

  const deleteService = useCallback(
    async (id: string) => {
      const existing = services.find((s) => s.id === id);
      const result = await deleteServiceViaRepository(id);
      if (!result.ok) {
        pushToast(result.message || "Impossibile eliminare il servizio");
        return false;
      }
      await reloadServices({ sort: serviceSort });
      pushToast("Servizio eliminato");
      if (existing) pushActivity(`Servizio eliminato · ${existing.name}`);
      return true;
    },
    [pushActivity, pushToast, reloadServices, serviceSort, services]
  );

  const duplicateService = useCallback(
    async (id: string) => {
      const source = services.find((s) => s.id === id);
      if (!source) {
        pushToast("Servizio non trovato");
        return null;
      }
      return createService({
        category: source.category,
        name: `${source.name} (copia)`,
        durationMin: source.durationMin,
        price: source.price,
        products: source.products,
        operators: source.operators,
        color: source.color,
        description: source.description,
        cabin: source.cabin
      });
    },
    [createService, pushToast, services]
  );

  const createSupplier = useCallback(
    async (draft: NewSupplierDraft) => {
      const name = draft.name.trim();
      const result = await createSupplierRemote({
        name,
        category: draft.category,
        status: "attivo",
        contact: draft.contact.trim(),
        phone: draft.phone.trim(),
        email: draft.email.trim(),
        notes: draft.notes.trim(),
        metaJson: supplierMetaJson({
          lastOrder: "—",
          whatsapp: draft.whatsapp?.trim() || "",
          website: draft.website?.trim() || "",
          catalogUrl: draft.catalogUrl?.trim() || "",
          address: draft.address?.trim() || "—",
          vat: draft.vat?.trim() || "—",
          avgDelivery: draft.avgDelivery?.trim() || "—",
          minOrder: draft.minOrder?.trim() || "—",
          reorderMethod: draft.reorderMethod ?? "email",
          logoTone: "primary",
          logoInitials: initialsFromName(name)
        })
      });
      if (!result.ok) {
        pushToast(result.message || "Impossibile creare il fornitore");
        return "";
      }
      await reloadSuppliers();
      pushToast("Fornitore creato");
      pushActivity(`Nuovo fornitore creato · ${name}`);
      return result.data.id;
    },
    [pushActivity, pushToast, reloadSuppliers]
  );

  const updateSupplier = useCallback(
    async (id: string, draft: SupplierUpdateDraft) => {
      const current = suppliers.find((s) => s.id === id);
      if (!current) {
        pushToast("Fornitore non trovato");
        return false;
      }
      const name = draft.name.trim() || current.name;
      const result = await updateSupplierRemote({
        id,
        name,
        category: draft.category || current.category,
        contact: draft.contact.trim(),
        phone: draft.phone.trim(),
        email: draft.email.trim(),
        notes: draft.notes.trim(),
        status: draft.status ?? current.status,
        metaJson: supplierMetaJson({
          lastOrder: current.lastOrder,
          whatsapp: draft.whatsapp?.trim() ?? current.whatsapp,
          website: draft.website?.trim() ?? current.website,
          catalogUrl: draft.catalogUrl?.trim() ?? current.catalogUrl,
          address: draft.address?.trim() || current.address,
          vat: draft.vat?.trim() || current.vat,
          avgDelivery: draft.avgDelivery?.trim() || current.avgDelivery,
          minOrder: draft.minOrder?.trim() || current.minOrder,
          reorderMethod: draft.reorderMethod ?? current.reorderMethod,
          ordersValue: current.ordersValue,
          reliability: current.reliability,
          logoTone: current.logoTone,
          logoInitials: initialsFromName(name)
        })
      });
      if (!result.ok) {
        pushToast(result.message || "Impossibile aggiornare il fornitore");
        return false;
      }
      await reloadSuppliers();
      pushToast("Fornitore aggiornato");
      return true;
    },
    [pushToast, reloadSuppliers, suppliers]
  );

  const toggleSupplierStatus = useCallback(
    async (id: string) => {
      const target = suppliers.find((s) => s.id === id);
      if (!target) return false;
      const next = target.status === "attivo" ? "disattivo" : "attivo";
      const result = await updateSupplierRemote({ id, status: next });
      if (!result.ok) {
        pushToast(result.message || "Impossibile aggiornare lo stato");
        return false;
      }
      await reloadSuppliers();
      pushToast(next === "attivo" ? "Fornitore riattivato" : "Fornitore disattivato");
      return true;
    },
    [pushToast, reloadSuppliers, suppliers]
  );

  const deleteSupplier = useCallback(
    async (id: string) => {
      const target = suppliers.find((s) => s.id === id);
      const result = await deleteSupplierRemote(id);
      if (!result.ok) {
        pushToast(result.message || "Impossibile eliminare il fornitore");
        return false;
      }
      await reloadSuppliers();
      if (target) pushToast(`Fornitore eliminato · ${target.name}`);
      return true;
    },
    [pushToast, reloadSuppliers, suppliers]
  );

  const openInventoryProduct = useCallback((productCode: string) => {
    setInventoryFocusCode(productCode);
    setNavRequest({ key: "inventory", token: Date.now() });
  }, []);

  const openSupplierModule = useCallback((supplierIdOrName: string) => {
    setSupplierFocusKey(supplierIdOrName);
    setNavRequest({ key: "suppliers", token: Date.now() });
  }, []);

  const clearInventoryFocus = useCallback(() => setInventoryFocusCode(null), []);
  const clearSupplierFocus = useCallback(() => setSupplierFocusKey(null), []);

  const bookAppointment = useCallback(
    async (draft: NewAppointmentDraft) => {
      const dateIso = isValidDateIso(draft.dateIso) ? draft.dateIso : todayIsoRome();
      const dayOffset = dayOffsetFromDateIso(dateIso);
      const startMin = parseTimeToStartMin(draft.timeLabel);
      const serviceMatch = draft.serviceId
        ? services.find((s) => s.id === draft.serviceId)
        : services.find((s) => s.name === draft.service);
      const payload = {
        clientId: draft.clientId,
        clientName: draft.client,
        serviceId: serviceMatch?.id ?? draft.serviceId ?? "",
        serviceName: draft.service,
        operatorId: draft.operatorId || operatorIdFromName(draft.operator),
        operatorName: draft.operator,
        title: draft.service,
        cabin: draft.cabin,
        dateIso,
        dateLabel: italianDateLabel(dateIso),
        startTime: draft.timeLabel,
        timeLabel: draft.timeLabel,
        durationMin: draft.durationMin,
        dayOffset,
        startMin,
        price: draft.price,
        phone: draft.phone,
        email: draft.email,
        status: uiStatusToDomain("confermato"),
        notes: draft.notes,
        history: "Appuntamento creato",
        lastTreatment: "—"
      };

      // AppointmentRepository.create() via IPC → INSERT SQLite (nessun fallback demo).
      const result = await createAppointmentViaRepository(payload);
      if (!result.ok) {
        pushToast(result.message || "Impossibile salvare l'appuntamento su database");
        return false;
      }

      // Ricarica SEMPRE da AppointmentRepository (SQLite), non da stato demo.
      await reloadAppointments({ sort: appointmentSort });
      setAppointmentsToday((n) => n + 1);
      setRevenueExpected((n) => n + draft.price);
      setClients((prev) =>
        prev.map((c) =>
          c.id === draft.clientId
            ? {
                ...c,
                nextAppointment: `${dayOffset === 0 ? "Oggi" : italianDateLabel(dateIso)} · ${draft.timeLabel}`
              }
            : c
        )
      );
      setNewApptDrawerOpen(false);
      pushToast("Appuntamento salvato");
      pushActivity(`Appuntamento prenotato · ${draft.client}`);

      const savedId = result.data.id;
      setAppointments((prev) =>
        prev.map((a) => (a.id === savedId ? { ...a, isNew: true } : a))
      );
      window.setTimeout(() => {
        setAppointments((prev) =>
          prev.map((a) => (a.id === savedId ? { ...a, isNew: false } : a))
        );
      }, 2200);
      return true;
    },
    [appointmentSort, pushActivity, pushToast, reloadAppointments, services]
  );

  const updateAppointment = useCallback(
    async (id: string, draft: AppointmentEditDraft) => {
      const dateIso = isValidDateIso(draft.dateIso)
        ? draft.dateIso
        : inferDateIso(draft.dateLabel, draft.dayOffset ?? 0);
      const dayOffset = dayOffsetFromDateIso(dateIso);
      const startMin = parseTimeToStartMin(draft.timeLabel);
      const serviceMatch = services.find((s) => s.name === draft.service);
      const result = await updateAppointmentRemote({
        id,
        clientId: draft.clientId,
        clientName: draft.client,
        serviceId: serviceMatch?.id,
        serviceName: draft.service,
        operatorId: draft.operatorId || operatorIdFromName(draft.operator),
        operatorName: draft.operator,
        title: draft.service,
        cabin: draft.cabin,
        dateIso,
        dateLabel: italianDateLabel(dateIso),
        startTime: draft.timeLabel,
        timeLabel: draft.timeLabel,
        durationMin: draft.durationMin,
        dayOffset,
        startMin,
        price: draft.price,
        phone: draft.phone,
        email: draft.email,
        status: uiStatusToDomain(draft.status),
        notes: draft.notes
      });

      if (!result.ok) {
        pushToast(result.message || "Impossibile aggiornare l'appuntamento");
        return false;
      }

      await reloadAppointments({ sort: appointmentSort });
      pushToast("Appuntamento aggiornato");
      return true;
    },
    [appointmentSort, pushToast, reloadAppointments, services]
  );

  const deleteAppointment = useCallback(
    async (id: string) => {
      const existing = appointments.find((a) => a.id === id);
      const result = await deleteAppointmentRemote(id);
      if (!result.ok) {
        pushToast(result.message || "Impossibile eliminare l'appuntamento");
        return false;
      }
      if (detailApptId === id) setDetailApptId(null);
      await reloadAppointments({ sort: appointmentSort });
      pushToast("Appuntamento eliminato");
      if (existing) pushActivity(`Appuntamento eliminato · ${existing.client}`);
      return true;
    },
    [appointmentSort, appointments, detailApptId, pushActivity, pushToast, reloadAppointments]
  );

  const openAppointmentDetail = useCallback((id: string) => {
    setDetailApptId(id);
  }, []);

  const closeAppointmentDetail = useCallback(() => {
    setDetailApptId(null);
    setCompleteDialogOpen(false);
  }, []);

  const openCompleteDialog = useCallback(() => {
    setCompleteDialogOpen(true);
  }, []);

  const closeCompleteDialog = useCallback(() => {
    setCompleteDialogOpen(false);
  }, []);

  const completeAppointment = useCallback(
    (payload: {
      amount: number;
      paymentMethod: string;
      products: string;
      notes: string;
    }) => {
      if (!detailApptId) return;
      const apptId = detailApptId;
      const appt = appointments.find((a) => a.id === apptId);
      if (!appt) return;

      void (async () => {
        const result = await updateAppointmentRemote({
          id: apptId,
          status: "completato",
          price: payload.amount,
          notes: payload.notes || appt.notes
        });

        if (!result.ok) {
          pushToast(result.message || "Impossibile completare l'appuntamento");
          return;
        }

        await reloadAppointments({ sort: appointmentSort });
        setAppointments((prev) =>
          prev.map((a) =>
            a.id === apptId ? { ...a, justCompleted: true } : a
          )
        );

        setClients((clientsPrev) =>
          clientsPrev.map((c) => {
            if (c.id !== appt.clientId) return c;
            return {
              ...c,
              totalSpent: c.totalSpent + payload.amount,
              lastTreatment: appt.service,
              lastAppointment: "Oggi",
              historyLines: [
                `${appt.service} · oggi · €${payload.amount}`,
                ...c.historyLines
              ].slice(0, 8)
            };
          })
        );

        setRevenueCompleted((n) => n + payload.amount);
        setInventoryScaledHint(true);
        setReportsPulse(true);
        setCompleteDialogOpen(false);
        setDetailApptId(null);
        pushToast("Appuntamento completato");
        pushActivity(`Pagamento registrato · €${payload.amount} · ${payload.paymentMethod}`);
        pushActivity(
          payload.products
            ? `Prodotto scaricato · ${payload.products}`
            : "Prodotto scaricato · magazzino"
        );

        window.setTimeout(() => setReportsPulse(false), 2400);
        window.setTimeout(() => {
          setAppointments((prev) =>
            prev.map((a) => (a.id === apptId ? { ...a, justCompleted: false } : a))
          );
        }, 2000);
      })();
    },
    [appointmentSort, appointments, detailApptId, pushActivity, pushToast, reloadAppointments]
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const getClient = useCallback(
    (id: string) => clients.find((c) => c.id === id),
    [clients]
  );

  const getService = useCallback(
    (id: string) => services.find((s) => s.id === id),
    [services]
  );

  const clearApptFlags = useCallback((id: string) => {
    setAppointments((prev) =>
      prev.map((a) => (a.id === id ? { ...a, isNew: false, justCompleted: false } : a))
    );
  }, []);

  const value = useMemo<DemoWorkflowValue>(
    () => ({
      clients,
      services,
      suppliers,
      appointments,
      activities,
      toasts,
      appointmentsToday,
      revenueExpected,
      revenueCompleted,
      inventoryScaledHint,
      reportsPulse,
      studioName,
      studioOwner,
      studioSlogan,
      studioAddress,
      studioPhone,
      studioEmail,
      studioLogoUrl,
      setStudioName,
      setStudioLogoUrl,
      saveStudioIdentity,
      loadSampleData,
      sampleRevision,
      newApptDrawerOpen,
      newApptClientId,
      newApptDateIso,
      newClientWizardOpen,
      lastCreatedClientId,
      detailApptId,
      completeDialogOpen,
      navRequest,
      inventoryFocusCode,
      supplierFocusKey,
      openNewAppointment,
      closeNewAppointment,
      setNewApptClientId,
      openNewClientWizard,
      closeNewClientWizard,
      clearLastCreatedClientId,
      bookAppointment,
      updateAppointment,
      deleteAppointment,
      reloadAppointments,
      createClient,
      updateClient,
      deleteClient,
      reloadClients,
      createService,
      updateService,
      deleteService,
      duplicateService,
      reloadServices,
      createSupplier,
      updateSupplier,
      toggleSupplierStatus,
      deleteSupplier,
      reloadSuppliers,
      openInventoryProduct,
      openSupplierModule,
      clearInventoryFocus,
      clearSupplierFocus,
      openAppointmentDetail,
      closeAppointmentDetail,
      openCompleteDialog,
      closeCompleteDialog,
      completeAppointment,
      dismissToast,
      pushToast,
      getClient,
      getService,
      clearApptFlags
    }),
    [
      clients,
      services,
      suppliers,
      appointments,
      activities,
      toasts,
      appointmentsToday,
      revenueExpected,
      revenueCompleted,
      inventoryScaledHint,
      reportsPulse,
      studioName,
      studioOwner,
      studioSlogan,
      studioAddress,
      studioPhone,
      studioEmail,
      studioLogoUrl,
      setStudioName,
      setStudioLogoUrl,
      saveStudioIdentity,
      loadSampleData,
      sampleRevision,
      newApptDrawerOpen,
      newApptClientId,
      newApptDateIso,
      newClientWizardOpen,
      lastCreatedClientId,
      detailApptId,
      completeDialogOpen,
      navRequest,
      inventoryFocusCode,
      supplierFocusKey,
      openNewAppointment,
      closeNewAppointment,
      openNewClientWizard,
      closeNewClientWizard,
      clearLastCreatedClientId,
      bookAppointment,
      updateAppointment,
      deleteAppointment,
      reloadAppointments,
      createClient,
      updateClient,
      deleteClient,
      reloadClients,
      createService,
      updateService,
      deleteService,
      duplicateService,
      reloadServices,
      createSupplier,
      updateSupplier,
      toggleSupplierStatus,
      deleteSupplier,
      reloadSuppliers,
      openInventoryProduct,
      openSupplierModule,
      clearInventoryFocus,
      clearSupplierFocus,
      openAppointmentDetail,
      closeAppointmentDetail,
      openCompleteDialog,
      closeCompleteDialog,
      completeAppointment,
      dismissToast,
      pushToast,
      getClient,
      getService,
      clearApptFlags
    ]
  );

  return <DemoWorkflowContext.Provider value={value}>{children}</DemoWorkflowContext.Provider>;
}

export function useDemoWorkflow(): DemoWorkflowValue {
  const ctx = useContext(DemoWorkflowContext);
  if (!ctx) throw new Error("useDemoWorkflow must be used within DemoWorkflowProvider");
  return ctx;
}
