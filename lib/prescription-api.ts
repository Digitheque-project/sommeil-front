import { API_BASE_URLS, API_GATEWAY_URL, getChuId } from './config';
import { redirectToLogin } from '@/lib/auth';

// Service prescriptions, via la passerelle (routes /prescriptions/...).
const PRESCRIPTION_URL = API_GATEWAY_URL;
// Registre des services du CHU : routes servies à la racine (/services),
// le swagger étant monté à part sous /services/api/docs.
const SERVICE_REGISTRY_URL = API_BASE_URLS.services;

const URGENCE_MAP: Record<string, string> = {
  n: 'NORMAL',
  u: 'URGENT',
  tu: 'TRES_URGENT',
};

const EEG_TYPE_MAP: Record<string, string> = {
  'EEG standard de repos (20–30 min)': 'STANDARD',
  'EEG avec privation de sommeil': 'SOMMEIL',
  'EEG de sommeil': 'SOMMEIL',
  'Holter EEG ambulatoire (24–72h)': 'AMBULATOIRE',
  'EEG vidéo (Vidéo-EEG)': 'VIDEO_EEG',
  'EEG per-opératoire': 'STANDARD',
};

const ANAPATH_TYPE_MAP: Record<string, string> = {
  fcv: 'FCV_PAP',
  cyto: 'CYT0PONCTION',
  liq: 'LIQUIDE',
  bio: 'BIOPSIE',
  pos: 'POS',
  poc: 'POC',
  ext: 'EXTEMPORANE_STAT',
};

const RISQUE_HEMO_MAP: Record<string, string> = {
  'Faible': 'FAIBLE',
  'Modéré': 'MODERE',
  'Élevé': 'ELEVE',
};

const TYPE_TO_SERVICE_NAME: Record<string, string> = {
  medicale: 'Pharmacie',
  'non-medicale': 'Pharmacie',
  labo: 'Laboratoire',
  imagerie: 'Imagerie',
  anapath: 'Anatomie pathologique (Anapath)',
  eeg: 'Électroencéphalographie (EEG)',
  ecg: 'Électrocardiographie (ECG)',
  polysomnographie: 'Centre de sommeil',
  orl: 'ORL',
  'actes-orl': 'ORL',
  kine: 'Kinésithérapie',
  endoscopie: 'Endoscopie',
  dialyse: 'Dialyse',
  transfusion: 'Banque de sang',
  bloc: 'Anesthésie - Réanimation',
  surveillance: 'USER_SERVICE',
  'soins-infirmier': 'USER_SERVICE',
};

type ServiceDest = { id: string; name: string };

let servicesCache: { chuId: string; list: ServiceDest[] } | null = null;

async function fetchServicesForChu(chuId: string): Promise<ServiceDest[]> {
  if (servicesCache && servicesCache.chuId === chuId) return servicesCache.list;
  try {
    const res = await fetch(`${SERVICE_REGISTRY_URL}/services?chuId=${encodeURIComponent(chuId)}`, {
      headers: authHeaders(),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const list: ServiceDest[] = Array.isArray(data)
      ? data.filter((s: any) => s.isActive !== false).map((s: any) => ({ id: s.serviceId || s.id, name: s.name }))
      : [];
    servicesCache = { chuId, list };
    return list;
  } catch {
    return [];
  }
}

export async function fetchServicesList(chuId?: string): Promise<ServiceDest[]> {
  if (!chuId) return [];
  return fetchServicesForChu(chuId);
}

function findServiceByName(list: ServiceDest[], name: string): ServiceDest | null {
  if (!name) return null;
  return list.find(s => s.name?.toLowerCase() === name.toLowerCase()) || null;
}

async function resolveServiceIdDest(type: string, chuId?: string, ownServiceId?: string): Promise<string | undefined> {
  const serviceName = TYPE_TO_SERVICE_NAME[type];
  if (!serviceName) return undefined;
  if (serviceName === 'USER_SERVICE') return ownServiceId;
  if (!chuId) return undefined;
  const list = await fetchServicesForChu(chuId);
  const match = findServiceByName(list, serviceName);
  return match?.id;
}

function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return (
    localStorage.getItem('access_token') ||
    localStorage.getItem('auth_token') ||
    localStorage.getItem('token')
  );
}

function authHeaders(): Record<string, string> {
  const token = getToken();
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) {
    h['Authorization'] = `Bearer ${token}`;
    h['access-token'] = token;
  }
  return h;
}

async function normalizePayload(data: Record<string, unknown>, type: string): Promise<Record<string, unknown>> {
  const out = { ...data };
  if (typeof out.urgence === 'string' && URGENCE_MAP[out.urgence]) {
    out.urgence = URGENCE_MAP[out.urgence];
  }
  const ownServiceId = typeof out.serviceId === 'string' ? out.serviceId : undefined;
  if (out.serviceId !== undefined) {
    out.serviceIdSource = out.serviceId;
    delete out.serviceId;
  }
  const chuId = typeof out.chuId === 'string' ? out.chuId : undefined;
  const serviceIdDest = await resolveServiceIdDest(type, chuId, ownServiceId);
  if (serviceIdDest) out.serviceIdDest = serviceIdDest;
  return out;
}

async function handleResponse(res: Response) {
  if (res.status === 401) {
    redirectToLogin();
    throw new Error('Session expirée, redirection vers la connexion…');
  }
  if (!res.ok) {
    let message = `Erreur lors de la création de la prescription (HTTP ${res.status}).`;
    try {
      const error = await res.json();
      if (Array.isArray(error?.message)) {
        message = error.message.join(', ');
      } else if (error?.message) {
        message = error.message;
      }
    } catch {}
    throw new Error(message);
  }
  return res.json();
}

export type PharmacieArticle = {
  id: string | number;
  dci: string;
  dosage?: string;
  conditionnement?: string;
  sale_price?: string | number;
  stock_total?: number;
  stock_minimum?: number;
  stock_safety?: number;
};

export type StockLevel = 'ok' | 'low' | 'critical' | 'out';

export function getStockLevel(article: Pick<PharmacieArticle, 'stock_total' | 'stock_minimum' | 'stock_safety'>): StockLevel {
  const stock = article.stock_total ?? 0;
  if (stock <= 0) return 'out';
  if (article.stock_safety != null && stock <= article.stock_safety) return 'critical';
  if (article.stock_minimum != null && stock <= article.stock_minimum) return 'low';
  return 'ok';
}

/**
 * Le backend pharmacie (Render, offre gratuite) ne renvoie pas d'en-tête
 * Access-Control-Allow-Origin pour sommeil-front.onrender.com : le
 * navigateur bloque la requête au stade du préflight CORS, ce qui donnait
 * l'impression d'un catalogue "pas toujours synchronisé". CORS ne
 * s'applique qu'aux appels initiés par le navigateur — on passe donc par la
 * route serveur /api/pharmacie/articles de cette appli, qui relaie l'appel
 * côté serveur (non soumis à CORS) plutôt que d'appeler PHARMACIE_URL
 * directement depuis le client. Elle garde aussi une marge de 45s pour le
 * réveil ("cold start") de l'instance Render après une période d'inactivité.
 */
export async function fetchAllPharmacieArticles(chuId?: string): Promise<PharmacieArticle[]> {
  const params = new URLSearchParams({ level: 'DETAIL' });
  if (chuId) params.set('chuId', chuId);
  const res = await fetch(`/api/pharmacie/articles?${params.toString()}`, {
    headers: authHeaders(),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) {
    throw new Error(`Le catalogue pharmacie n'a pas pu être chargé (HTTP ${res.status}).`);
  }
  return res.json();
}

export async function creerPrescriptionMedicale(data: Record<string, unknown>) {
  const payload = await normalizePayload(data, 'medicale');
  const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/medicale`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function creerOrdonnanceMedicale(prescriptionId: string, medicaments: Record<string, unknown>[], serviceIdDest?: string) {
  const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/medicale/${prescriptionId}/ordonnance`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ medicaments, ...(serviceIdDest ? { serviceIdDest } : {}) }),
  });
  return handleResponse(res);
}

export async function creerPrescriptionNonMedicale(data: Record<string, unknown>) {
  const payload = await normalizePayload(data, 'non-medicale');
  const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/non-medicale`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function creerPrescriptionLabo(data: Record<string, unknown>) {
  const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/labo`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(await normalizePayload(data, 'labo')),
  });
  return handleResponse(res);
}

export async function creerPrescriptionImagerie(data: Record<string, unknown>) {
  // Ordonnance jointe (image ou PDF, CHU 20/12/2026) : déposée dans le
  // service Upload, sa référence part avec la prescription.
  const { ordonnanceFichier, ...reste } = data as Record<string, unknown> & { ordonnanceFichier?: File | null };
  let ordonnanceJointe: { fichier: string; nom: string; type: string } | undefined;
  if (ordonnanceFichier) {
    const entetes = authHeaders();
    delete entetes['Content-Type'];
    const fd = new FormData();
    fd.append('file', ordonnanceFichier);
    const envoi = await fetch(`${API_GATEWAY_URL}/files`, { method: 'POST', headers: entetes, body: fd });
    if (!envoi.ok) throw new Error("L'ordonnance jointe n'a pas pu être envoyée (image ou PDF, 5 Mo au plus).");
    const depose = await envoi.json();
    ordonnanceJointe = { fichier: String(depose.filename), nom: ordonnanceFichier.name, type: ordonnanceFichier.type };
  }
  const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/imagerie`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ ...(await normalizePayload(reste, 'imagerie')), ...(ordonnanceJointe ? { ordonnanceJointe } : {}) }),
  });
  return handleResponse(res);
}

export async function creerPrescriptionEEG(data: Record<string, unknown>) {
  const { typeEEG, ...rest } = data;
  const typeEEGEnum = EEG_TYPE_MAP[typeEEG as string] ?? 'STANDARD';
  const payload = await normalizePayload({ ...rest, demandes: [{ typeEEG: typeEEGEnum }] }, 'eeg');
  const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/eeg`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function creerPrescriptionECG(data: Record<string, unknown>) {
  const payload = await normalizePayload(data, 'ecg');
  const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/ecg`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function creerPrescriptionPolysomnographie(data: Record<string, unknown>) {
  const payload = await normalizePayload(data, 'polysomnographie');
  const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/polysomnographie`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function creerPrescriptionKine(data: Record<string, unknown>) {
  const { typeKine, diagnostic, contreIndications, objectifs, remarques, ...rest } = data;
  const payload = await normalizePayload({
    ...rest,
    diagnostic,
    objectifs,
    remarques,
    contreIndications,
    demandes: [{ typeKine }],
  }, 'kine');
  const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/kine`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function creerPrescriptionEndoscopie(data: Record<string, unknown>) {
  const payload = await normalizePayload(data, 'endoscopie');
  const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/endoscopie`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function creerPrescriptionDialyse(data: Record<string, unknown>) {
  const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/dialyse`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(await normalizePayload(data, 'dialyse')),
  });
  return handleResponse(res);
}

export async function getCreneauxDialyse(date: string) {
  const res = await fetch(
    `${PRESCRIPTION_URL}/prescriptions/dialyse/creneaux?date=${date}`,
    { headers: authHeaders() },
  );
  if (!res.ok) return [];
  return res.json();
}

function mapAnapathDemande(typeExamen: string, examData: Record<string, unknown>): { typeExamen: string; data: Record<string, unknown> } {
  const typeExamenEnum = ANAPATH_TYPE_MAP[typeExamen] ?? typeExamen;
  const d = examData ?? {};
  let mappedData: Record<string, unknown>;
  if (typeExamen === 'bio' || typeExamen === 'pos' || typeExamen === 'poc') {
    mappedData = { ...d, localisation: d.localisation ?? d.faitA ?? String(d.organe ?? '') };
  } else if (typeExamen === 'liq') {
    const vol = typeof d.volume === 'number' ? d.volume : (Number(d.volume) || 1);
    mappedData = { ...d, type_liquide: String(d.type_liquide ?? d.nature ?? ''), volume: vol };
  } else if (typeExamen === 'ext') {
    mappedData = { ...d, urgence_chirurgicale: Boolean(d.urgence_chirurgicale ?? false) };
  } else {
    mappedData = { ...d };
  }
  return { typeExamen: typeExamenEnum, data: mappedData };
}

export async function creerPrescriptionAnapath(data: Record<string, unknown>) {
  const { demandes, ...rest } = data;
  const rawDemandes = (demandes ?? []) as { typeExamen: string; data: Record<string, unknown> }[];
  const mappedDemandes = rawDemandes.map(d => mapAnapathDemande(d.typeExamen, d.data));

  const payload = await normalizePayload({
    ...rest,
    demandes: mappedDemandes,
  }, 'anapath');
  const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/anapath`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function creerPrescriptionTransfusion(data: Record<string, unknown>) {
  const { produit, quantite, plaquettes, datePrevue, ...rest } = data;
  const payload = await normalizePayload({
    ...rest,
    produits: [{
      produit,
      quantite: String(quantite ?? ''),
      ...(plaquettes !== undefined ? { plaquettes } : {}),
      ...(datePrevue !== undefined ? { datePrevue } : {}),
    }],
  }, 'transfusion');
  const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/transfusion`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function creerPrescriptionBloc(data: Record<string, unknown>) {
  const { libelle, typeChirurgie, risqueHemorragique, chirurgien, consignes, dateIntervention, renseignements, ...rest } = data;
  const risqueEnum = risqueHemorragique
    ? (RISQUE_HEMO_MAP[risqueHemorragique as string] ?? undefined)
    : undefined;
  const payload = await normalizePayload({
    ...rest,
    consignes,
    actes: [{
      libelle,
      ...(typeChirurgie ? { typeChirurgie } : {}),
      ...(risqueEnum ? { risqueHemorragique: risqueEnum } : {}),
      ...(dateIntervention ? { dateIntervention } : {}),
      ...(chirurgien ? { nomChirurgien: chirurgien } : {}),
      ...(renseignements ? { renseignementsCliniques: renseignements } : {}),
    }],
  }, 'bloc');
  const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/bloc`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function creerPrescriptionORL(data: Record<string, unknown>) {
  const payload = await normalizePayload(data, 'orl');
  const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/orl`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function creerPrescriptionActesOrl(data: Record<string, unknown>) {
  const payload = await normalizePayload(data, 'actes-orl');
  const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/actes-orl`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function creerPrescriptionSurveillance(data: Record<string, unknown>) {
  const payload = await normalizePayload(data, 'surveillance');
  const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/surveillance`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function creerPrescriptionSoinsInfirmier(data: Record<string, unknown>) {
  const payload = await normalizePayload(data, 'soins-infirmier');
  const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/soins-infirmier`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function getPrescriptionsPatient(type: string, patientId: string) {
  const ENDPOINTS: Record<string, string> = {
    med:   'prescriptions/medicale',
    nm:    'prescriptions/non-medicale',
    surv:  'prescriptions/surveillance',
    trans: 'prescriptions/transfusion',
    labo:  'prescriptions/labo',
    imag:  'prescriptions/imagerie',
    eeg:   'prescriptions/eeg',
    kine:  'prescriptions/kine',
    endo:  'prescriptions/endoscopie',
    dial:  'prescriptions/dialyse',
    ana:   'prescriptions/anapath',
    bloc:  'prescriptions/bloc',
  };
  const endpoint = ENDPOINTS[type] || `prescriptions/${type}`;
  const res = await fetch(`${PRESCRIPTION_URL}/${endpoint}/patient/${patientId}`, {
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error('Erreur récupération prescriptions');
  return res.json();
}

/**
 * Analyses bloquées par le laboratoire du CHU (réactif en rupture) : elles ne
 * peuvent pas être prescrites. Liste vide en cas d'échec.
 */
export async function analysesLaboBloquees(): Promise<string[]> {
  try {
    const chuId = getChuId();
    const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/labo/ruptures${chuId ? `?chuId=${encodeURIComponent(chuId)}` : ''}`, { headers: authHeaders() });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

/** Catalogue commun des analyses (prescription_back) : mêmes noms et identifiants partout. */
export async function getCatalogueAnalysesLabo(): Promise<AnalyseCatalogueLabo[]> {
  try {
    const chuId = getChuId();
    const res = await fetch(`${PRESCRIPTION_URL}/prescriptions/labo/catalogue${chuId ? `?chuId=${encodeURIComponent(chuId)}` : ''}`, { headers: authHeaders() });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}
export interface AnalyseCatalogueLabo {
  id: string;
  nom: string;
  categorieId: string;
  categorie: string;
  couleur: string | null;
  couleurTexte: string | null;
  tube: string | null;
  sousGroupe: string | null;
  ordre: number;
  bloquee: boolean;
}
