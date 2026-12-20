'use client';
import { useEffect, useState } from 'react';
import { analysesLaboBloquees, creerPrescriptionLabo } from '@/lib/prescription-api';
import { useToast } from '@/components/ToastProvider';
import { getCatalogueAnalysesLabo } from '@/lib/prescription-api';
import HorairesLabo from './HorairesLabo';

// Le laboratoire bloque une analyse sous le nom de SON catalogue (« NFS »,
// « VSH », « TQ ») ; le formulaire la nomme autrement (« NFS complète »,
// « VSH 1ère heure », « TQ / TP »). Correspondance par mots entiers : « NFS »
// bloque « NFS complète », mais « TP » ne bloque pas « INR ».
function motsAnalyse(s: string): string[] {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

function estAnalyseBloquee(nom: string, bloquees: Set<string>): boolean {
  if (bloquees.has(nom)) return true;
  const mots = motsAnalyse(nom);
  for (const b of bloquees) {
    const cle = motsAnalyse(b);
    if (cle.length === 0 || cle.length > mots.length) continue;
    for (let i = 0; i + cle.length <= mots.length; i++) {
      if (cle.every((m, j) => mots[i + j] === m)) return true;
    }
  }
  return false;
}

const CATEGORIES = [
  { id: 'hemato', label: '1. Hématologie & NFS', color: '#7c3aed', textColor: '#6d28d9', tube: 'Tube violet', analyses: ['NFS complète','Réticulocytes','VSH','Frottis sanguin','Groupage ABO / Rh','Test d\'Itano (drépanocytose)'] },
  { id: 'hemostase', label: '2. Hémostase', color: '#0284c7', textColor: '#075985', tube: 'Tube bleu', analyses: ['Temps de saignement (TS)','TQ / TP','INR','TCA','D-Dimères'] },
  { id: 'biochimie', label: '3. Biochimie sérique', color: '#059669', textColor: '#065f46', tube: 'Tube vert', subGroups: [
    { label: 'Métabolisme général', analyses: ['Glucose','HbA1c','Urée','Créatinine','Acide urique','CRP','Protéines totales','Albumine'] },
    { label: 'Bilan hépatique', analyses: ['ASAT (TGO)','ALAT (TGP)','GGT','PAL','Bilirubine totale','Bilirubine directe','LDH'] },
    { label: 'Bilan lipidique & pancréas', analyses: ['Cholestérol total','HDL','LDL','Triglycérides','Lipase','Amylase'] },
    { label: 'Ionogramme & minéraux', analyses: ['Sodium (Na⁺)','Potassium (K⁺)','Calcium','Magnésium','Phosphore','Fer sérique','Ferritine','Troponine'] },
  ]},
  { id: 'serologie', label: '4. Sérologie / Immunologie', color: '#dc2626', textColor: '#991b1b', tube: 'Tube rouge', analyses: ['Hépatite B (Ag HBs)','Hépatite C (Ac anti-VHC)','VIH 1 & 2','Widal & Félix','TPHA','VDRL / RPR','Toxoplasmose','Rubéole','β-HCG','TSH','T3 / T4','PSA'] },
  { id: 'urinaire', label: '5. Biochimie urinaire', color: '#d97706', textColor: '#92400e', tube: '', subGroups: [
    { label: 'Bandelette urinaire', analyses: ['Leucocytes','Nitrites','Protéines','Glucose','Sang / Hématies','pH urinaire','ECBU (Culot urinaire)','Protéinurie 24h'] },
  ]},
  { id: 'parasito', label: '6. Parasitologie / Microbiologie', color: '#16a34a', textColor: '#14532d', tube: '', analyses: ['TDR Paludisme','GE / Frottis (GE/FM)','Examen parasitologique selles','Recherche sang occulte','Recherche microfilaires'] },
  { id: 'liquide', label: '7. Liquide de ponction', color: '#0891b2', textColor: '#164e63', tube: '', subGroups: [
    { label: 'Nature du liquide', analyses: ['LCR','Liquide d\'ascite','Liquide pleural','Liquide péricardique','Autre ponction'] },
    { label: 'Analyses sur liquide', analyses: ['Biochimie (protéines, glucose)','Cytologie','Bactériologie / Culture'] },
  ]},
];

// Catégories construites depuis le catalogue commun (mêmes noms que le labo et
// les autres services) ; la liste ci-dessus ne sert que si le serveur ne répond pas.
function categoriesDepuisCatalogue(liste: { nom: string; categorieId: string; categorie: string; couleur: string | null; couleurTexte: string | null; tube: string | null; sousGroupe: string | null }[]): typeof CATEGORIES {
  const parCategorie = new Map<string, { id: string; label: string; color: string; textColor: string; tube: string; analyses: string[]; groupes: Map<string, string[]> }>();
  for (const a of liste) {
    let c = parCategorie.get(a.categorieId);
    if (!c) {
      c = { id: a.categorieId, label: a.categorie, color: a.couleur ?? '#64748b', textColor: a.couleurTexte ?? '#334155', tube: a.tube ?? '', analyses: [], groupes: new Map() };
      parCategorie.set(a.categorieId, c);
    }
    if (a.sousGroupe) c.groupes.set(a.sousGroupe, [...(c.groupes.get(a.sousGroupe) ?? []), a.nom]);
    else c.analyses.push(a.nom);
  }
  return [...parCategorie.values()].map((c) =>
    c.groupes.size > 0
      ? { id: c.id, label: c.label, color: c.color, textColor: c.textColor, tube: c.tube, subGroups: [...c.groupes].map(([label, analyses]) => ({ label, analyses })) }
      : { id: c.id, label: c.label, color: c.color, textColor: c.textColor, tube: c.tube, analyses: c.analyses },
  ) as unknown as typeof CATEGORIES;
}


interface Props {
  patient: { id: string; nom?: string; prenom?: string; sexe?: string; dateNaissance?: string; allergies?: string[]; groupeSanguin?: string };
  prescripteur: { id?: string; nom?: string; prenom?: string; service?: string; chuId?: string; serviceId?: string };
  onAddToCart?: (item: { label: string; count: number; submit: () => Promise<unknown> }) => void;
}

function calcAge(dateNaissance?: string): number | null {
  if (!dateNaissance) return null;
  const diff = Date.now() - new Date(dateNaissance).getTime();
  return Math.floor(diff / (1000 * 60 * 60 * 24 * 365.25));
}

interface ValidatedPrescription {
  urgence: string; alertes: string; renseignements: string; selected: string[]; notes: string;
  patient: Props["patient"] & { age: number | null; sexeLabel?: string };
  prescripteur: Props["prescripteur"]; date: string;
}

export default function LaboForm({ patient, prescripteur, onAddToCart }: Props) {
  const [urgence, setUrgence] = useState('n');
  const [alertes, setAlertes] = useState('');
  const [renseignements, setRenseignements] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [notes, setNotes] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [loading, setLoading] = useState(false);
  const { showSuccess, showError } = useToast();
  const [showValidationModal, setShowValidationModal] = useState(false);
  const [validatedPrescription, setValidatedPrescription] = useState<ValidatedPrescription | null>(null);

  // Analyses bloquées par le laboratoire (réactif en rupture) : grisées, non
  // cochables — aucun service ne peut les prescrire tant qu'elles le sont.
  const [ruptures, setRuptures] = useState<Set<string>>(new Set());
  const [categories, setCategories] = useState<typeof CATEGORIES>(CATEGORIES);
  useEffect(() => {
    let annule = false;
    getCatalogueAnalysesLabo().then(liste => {
      if (annule || liste.length === 0) return;
      // Formulaire des analyses urgentes (20/12/2026) : seulement les analyses que
      // le laboratoire y propose (toutes tant qu'il n'en a coché aucune).
      const estUrgente = (a: unknown) => Boolean((a as { urgence?: boolean }).urgence);
      const urgentes = urgence !== 'n' ? liste.filter(estUrgente) : [];
      setCategories(categoriesDepuisCatalogue(urgentes.length > 0 ? urgentes : liste));
    });
    return () => { annule = true; };
  }, [urgence]);
  useEffect(() => {
    let annule = false;
    analysesLaboBloquees().then(liste => { if (!annule) setRuptures(new Set(liste)); });
    return () => { annule = true; };
  }, []);
  const bloquee = (a: string) => estAnalyseBloquee(a, ruptures);

  const age = calcAge(patient?.dateNaissance);
  const sexeLabel = patient?.sexe === 'M' ? 'Masculin' : patient?.sexe === 'F' ? 'Féminin' : patient?.sexe;

  const urgenceStyle = {
    n:  { border: '#bbf7d0', bg: 'var(--inp)', dot: '#16a34a' },
    u:  { border: '#fde68a', bg: '#fffbeb',    dot: '#d97706' },
    tu: { border: '#fca5a5', bg: '#fef2f2',    dot: '#dc2626' },
  }[urgence] ?? { border: '#bbf7d0', bg: 'var(--inp)', dot: '#16a34a' };

  function toggle(val: string) {
    if (bloquee(val) && !selected.includes(val)) return;
    setSelected(prev => prev.includes(val) ? prev.filter(x => x !== val) : [...prev, val]);
  }
  const isFormValid = selected.length > 0 && renseignements.trim();

  async function handleSubmit() {
    setShowModal(false); setLoading(true);
    try {
      await creerPrescriptionLabo({ patientId: patient.id, prescripteurId: prescripteur.id, chuId: prescripteur.chuId, serviceId: prescripteur.serviceId, urgence, alertes, renseignements, analyses: selected, notes });
      setValidatedPrescription({ urgence, alertes, renseignements, selected, notes, patient: { ...patient, age, sexeLabel }, prescripteur, date: new Date().toLocaleString('fr-FR') });
      setShowValidationModal(true);
      showSuccess('Prescription transmise au laboratoire');
      setSelected([]); setRenseignements(''); setNotes(''); setUrgence('n'); setAlertes('');
    } catch { showError("Erreur lors de l'envoi. Vérifiez la connexion."); }
    finally { setLoading(false); }
  }

  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 300px', gap: 16, alignItems: 'start' }}>
        <div>
          <div className="card mb12"><label className="lbl">Renseignements cliniques <span className="req">*</span></label><textarea rows={2} placeholder="Motif, antécédents, suspicion diagnostique..." value={renseignements} onChange={e => setRenseignements(e.target.value)} /></div>
          {ruptures.size > 0 && (
            <div className="card mb12" style={{ background: '#fef2f2', color: '#b91c1c', fontSize: 12.5, fontWeight: 600 }}>
              {ruptures.size} analyse{ruptures.size > 1 ? 's' : ''} bloquée{ruptures.size > 1 ? 's' : ''} par le laboratoire (rupture de réactif) : grisée{ruptures.size > 1 ? 's' : ''}, impossible{ruptures.size > 1 ? 's' : ''} à prescrire.
            </div>
          )}
          {categories.map(cat => (
            <div key={cat.id} className="card mb12">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}><div style={{ width: 10, height: 10, borderRadius: '50%', background: cat.color, flexShrink: 0 }}></div><span style={{ fontSize: 13, fontWeight: 700, color: cat.textColor }}>{cat.label}{cat.tube && ` (${cat.tube})`}</span></div>
              {cat.subGroups ? cat.subGroups.map(sg => (
                <div key={sg.label} style={{ marginBottom: 10 }}><p style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: 'var(--txt2)', marginBottom: 6 }}>{sg.label}</p><div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>{sg.analyses.map(a => <label key={a} className="cr" title={bloquee(a) ? 'Analyse bloquée par le laboratoire (rupture de réactif)' : undefined} style={{ cursor: bloquee(a) ? 'not-allowed' : undefined, opacity: bloquee(a) ? 0.45 : 1 }}><span style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--txt2)', textDecoration: bloquee(a) ? 'line-through' : undefined }}>{a}{bloquee(a) && <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 700, color: '#b91c1c', textDecoration: 'none' }}>indisponible</span>}</span><input type="checkbox" checked={!bloquee(a) && selected.includes(a)} disabled={bloquee(a)} onChange={() => toggle(a)} style={{ accentColor: 'var(--navy)', width: 16, height: 16, flexShrink: 0 }} /></label>)}</div></div>
              )) : <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>{cat.analyses!.map(a => <label key={a} className="cr" title={bloquee(a) ? 'Analyse bloquée par le laboratoire (rupture de réactif)' : undefined} style={{ cursor: bloquee(a) ? 'not-allowed' : undefined, opacity: bloquee(a) ? 0.45 : 1 }}><span style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--txt2)', textDecoration: bloquee(a) ? 'line-through' : undefined }}>{a}{bloquee(a) && <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 700, color: '#b91c1c', textDecoration: 'none' }}>indisponible</span>}</span><input type="checkbox" checked={!bloquee(a) && selected.includes(a)} disabled={bloquee(a)} onChange={() => toggle(a)} style={{ accentColor: 'var(--navy)', width: 16, height: 16, flexShrink: 0 }} /></label>)}</div>}
            </div>
          ))}
        </div>
        <div style={{ position: 'sticky', top: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="card" style={{ padding: 8 }}>
            <label className="lbl">Degré d&apos;urgence <span className="req">*</span></label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', borderRadius: 10, background: urgenceStyle.bg, border: `1.5px solid ${urgenceStyle.border}`, marginBottom: 8 }}>
              <div style={{ width: 9, height: 9, borderRadius: '50%', background: urgenceStyle.dot, flexShrink: 0 }}></div>
              <select value={urgence} onChange={e => setUrgence(e.target.value)} style={{ flex: 1, background: 'none', border: 'none', fontSize: 14, fontWeight: 600, color: 'var(--txt)', cursor: 'pointer', outline: 'none', fontFamily: 'inherit' }}>
                <option value="n">Normal</option><option value="u">Urgent</option><option value="tu">TRES_URGENT</option>
              </select>
            </div>
            <HorairesLabo urgence={urgence} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}><span className="ms" style={{ fontSize: 16, color: 'var(--red)' }}>warning</span><span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.8px', color: 'var(--red)' }}>Précautions &amp; Alertes</span></div>
            <textarea style={{ background: 'var(--red-lt)', border: '1.5px dashed var(--red-bdr)', borderRadius: 10, padding: '8px 12px', fontSize: 14, width: '100%', resize: 'none' }} rows={1} placeholder="Allergies, contre-indications..." value={alertes} onChange={e => setAlertes(e.target.value)} />
          </div>
          {selected.length > 0 && (
            <div style={{ background: 'var(--navy-lt)', border: '1.5px solid var(--navy-mid)', borderRadius: 12, padding: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}><span className="ms" style={{ fontSize: 16, color: 'var(--navy)' }}>science</span><span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.8px', color: 'var(--navy)' }}>{selected.length} analyse{selected.length > 1 ? 's' : ''} sélectionnée{selected.length > 1 ? 's' : ''}</span></div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{selected.map(a => (<span key={a} style={{ background: '#fff', border: '1px solid var(--navy-mid)', borderRadius: 20, padding: '3px 10px', fontSize: 12, fontWeight: 600, color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }} onClick={() => toggle(a)}>{a}<span className="ms" style={{ fontSize: 13 }}>close</span></span>))}</div>
            </div>
          )}
          <div className="card" style={{ padding: 12 }}><label className="lbl">Notes complémentaires</label><textarea rows={3} placeholder="Ex : patient à jeun, dernier repas à 8h..." value={notes} onChange={e => setNotes(e.target.value)} /></div>
          <button className="bp" onClick={() => setShowModal(true)} style={{ opacity: isFormValid && !loading ? 1 : 0.5, pointerEvents: isFormValid && !loading ? 'auto' : 'none', marginTop: 0 }}><span className="ms">check_circle</span>{loading ? "Envoi..." : "Valider la prescription"}</button>
        </div>
      </div>
      {showModal && <div className="mb op" onClick={e => { if (e.target === e.currentTarget) setShowModal(false); }}><div className="mbox"><h3>Valider — Laboratoire</h3><p>{selected.length} analyse{selected.length > 1 ? 's' : ''} sélectionnée{selected.length > 1 ? 's' : ''}. La prescription sera transmise au laboratoire.</p><div className="mbtns"><button className="bca" onClick={() => setShowModal(false)}>Annuler</button><button className="bok" onClick={() => { if (onAddToCart) { const snap = { patientId: patient.id, prescripteurId: prescripteur.id, chuId: prescripteur.chuId, serviceId: prescripteur.serviceId, urgence, alertes, renseignements, analyses: [...selected], notes }; onAddToCart({ label: `Labo — ${selected.length} analyse${selected.length > 1 ? "s" : ""}`, count: selected.length, submit: () => creerPrescriptionLabo(snap) }); setShowModal(false); } else { handleSubmit(); } }}>Confirmer</button></div></div></div>}
      {showValidationModal && validatedPrescription && (
        <div className="mb op" onClick={e => { if (e.target === e.currentTarget) setShowValidationModal(false); }}>
          <div className="mbox" style={{ maxWidth: 600, width: '95%', maxHeight: '85vh', overflowY: 'auto' }}>
            <div style={{ background: 'var(--navy)', color: '#fff', padding: '16px 20px', borderRadius: '20px 20px 0 0', display: 'flex', alignItems: 'center', gap: 12 }}>
              <span className="ms" style={{ fontSize: 24 }}>check_circle</span>
              <div><h3 style={{ fontFamily: '"Manrope", sans-serif', fontSize: 18, fontWeight: 800, margin: 0 }}>Prescription laboratoire validée</h3><p style={{ fontSize: 12, opacity: 0.9, margin: '4px 0 0 0' }}>{validatedPrescription.date}</p></div>
            </div>
            <div style={{ padding: '20px' }}>
              <div style={{ background: 'var(--navy-lt)', borderRadius: 12, padding: '14px 16px', marginBottom: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}><div style={{ width: 44, height: 44, borderRadius: '50%', background: 'var(--navy)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><span className="ms" style={{ fontSize: 22, color: '#fff' }}>person</span></div><div><div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--txt3)', marginBottom: 2 }}>Patient</div><div style={{ fontSize: 15, fontWeight: 700, color: 'var(--navy)' }}>{validatedPrescription.patient.prenom} {validatedPrescription.patient.nom}</div></div></div>
                {validatedPrescription.patient.allergies && validatedPrescription.patient.allergies.length > 0 && (<div style={{ marginTop: 8, padding: '8px 12px', background: '#fef3c7', border: '1px solid #fbbf24', borderRadius: 8, fontSize: 12, color: '#92400e', display: 'flex', alignItems: 'center', gap: 6 }}><span className="ms" style={{ fontSize: 14 }}>warning</span><strong>Allergies:</strong> {validatedPrescription.patient.allergies.join(', ')}</div>)}
              </div>
              <div style={{ marginBottom: 16 }}>
                <div style={{ background: '#fff', border: '1px solid var(--bdr)', borderRadius: 10, padding: '12px 14px', marginBottom: 8 }}><div style={{ fontSize: 14, fontWeight: 700, color: 'var(--txt)', marginBottom: 4 }}>Renseignements cliniques</div><div style={{ fontSize: 12, color: 'var(--txt2)' }}>{validatedPrescription.renseignements}</div></div>
                <div style={{ background: '#fff', border: '1px solid var(--bdr)', borderRadius: 10, padding: '12px 14px', marginBottom: 8 }}><div style={{ fontSize: 14, fontWeight: 700, color: 'var(--txt)', marginBottom: 8 }}>Analyses demandées ({validatedPrescription.selected.length})</div><div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{validatedPrescription.selected.map((a: string, i: number) => (<span key={i} style={{ background: 'var(--navy-lt)', borderRadius: 20, padding: '3px 10px', fontSize: 11, fontWeight: 600, color: 'var(--navy)' }}>{a}</span>))}</div></div>
              </div>
              <div style={{ background: validatedPrescription.urgence === 'n' ? '#F0F7FF' : validatedPrescription.urgence === 'u' ? '#fef3c7' : '#fee2e2', borderRadius: 10, padding: '12px 14px', marginBottom: 16 }}><div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: validatedPrescription.urgence === 'n' ? '#004A66' : validatedPrescription.urgence === 'u' ? '#92400e' : '#991b1b', marginBottom: 4 }}>Degré d&apos;urgence</div><div style={{ fontSize: 13, fontWeight: 700, color: validatedPrescription.urgence === 'n' ? '#004A66' : validatedPrescription.urgence === 'u' ? '#92400e' : '#991b1b' }}>{validatedPrescription.urgence === 'n' ? 'Normal' : validatedPrescription.urgence === 'u' ? 'Urgent' : 'TRES_URGENT'}</div></div>
              {validatedPrescription.alertes && (<div style={{ background: 'var(--red-lt)', borderRadius: 10, padding: '12px 14px', marginBottom: 16 }}><div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--red)', marginBottom: 4 }}>Alertes</div><div style={{ fontSize: 13, color: 'var(--txt)' }}>{validatedPrescription.alertes}</div></div>)}
              <div className="mbtns" style={{ marginTop: 20 }}><button className="bok" onClick={() => setShowValidationModal(false)}>Fermer</button></div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
