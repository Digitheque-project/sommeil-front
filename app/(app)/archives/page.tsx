"use client";

import { useEffect, useMemo, useState } from "react";
import ActionButton from "@/components/ActionButton";
import ArchiveModele, { ChampsArchive, LignesArchive, SectionArchive, texteDe, type ElementArchive } from "@/components/archives/ArchiveModele";
import { contenuEnHtml } from "@/components/archives/ContenuArchive";
import { useToast } from "@/components/ToastProvider";
import { useArchives } from "@/hooks/use-archives";
import { archiveApi, type Archive } from "@/lib/api/archives";
import { compteRenduApi, type CompteRendu } from "@/lib/api/comptes-rendus";
import { patientApi } from "@/lib/api/patient";
import { psgApi, type PsgExam } from "@/lib/api/psg";
import { downloadCsv, printDocument } from "@/lib/download";

/**
 * Archives du Centre de sommeil (21/12/2026) : présentation commune à tous les
 * services (ArchiveModele). Une ligne par patient ; un passage par examen terminé,
 * avec son déroulement, son résultat et les documents scellés qui s'y rattachent.
 */

const FILTRES: [string, string][] = [["resultat", "Résultat"], ["etat", "État du document"]];
const TYPES_DOCUMENT: Record<string, string> = { COMPTE_RENDU: "Compte rendu", CONSULTATION: "Consultation", PSG: "Polysomnographie", ORDONNANCE: "Ordonnance" };
const COLONNES_CSV = [
  { key: "date", label: "Date" },
  { key: "patient", label: "Patient" },
  { key: "type", label: "Type" },
  { key: "resume", label: "Précisions" },
  { key: "statut", label: "Statut" },
];

const dateHeure = (v?: string | null) =>
  v ? new Date(v).toLocaleString("fr-FR", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";

function duree(debut?: string | null, fin?: string | null): string {
  if (!debut || !fin) return "";
  const min = Math.round((new Date(fin).getTime() - new Date(debut).getTime()) / 60000);
  if (!Number.isFinite(min) || min < 0) return "";
  const h = Math.floor(min / 60);
  return h ? `${h} h ${String(min % 60).padStart(2, "0")}` : `${min} min`;
}

const echapper = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const typeLisible = (t: string) => TYPES_DOCUMENT[t] ?? t.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
const validation = (cr: CompteRendu) =>
  cr.statut === "VALIDE" ? `Validé le ${dateHeure(cr.valideLe)}${cr.validePar ? ` par ${cr.validePar}` : ""}` : "Compte rendu non encore validé";

const lignesExamen = (e: PsgExam): [string, string][] => [
  ["Motif", e.motif],
  ["Prescrite le", dateHeure(e.createdAt)],
  ["Débutée le", dateHeure(e.demarreLe)],
  ["Terminée le", dateHeure(e.termineLe)],
  ["Durée", duree(e.demarreLe, e.termineLe)],
  ["Salle", e.salle ?? ""],
  ["Urgence", e.urgence ? "Urgent" : "Normal"],
];

function imprimerExamen(examen: PsgExam, cr: CompteRendu | null) {
  const patient = `${examen.patientNom ?? ""} ${examen.patientPrenom ?? ""}`.trim();
  printDocument(
    `Polysomnographie — ${patient}`,
    `<h1>Polysomnographie</h1>
     <table style="border-collapse:collapse;width:100%;font-size:13px">
       ${([["Patient", patient], ...lignesExamen(examen)] as [string, string][])
         .map(([k, v]) => `<tr><td style="border:1px solid #cbd5e1;padding:6px;width:160px;background:#f1f5f9;font-weight:bold">${k}</td><td style="border:1px solid #cbd5e1;padding:6px">${echapper(v || "—")}</td></tr>`)
         .join("")}
     </table>
     <h2 style="font-size:15px;margin-top:18px">Résultat</h2>
     ${cr
       ? `<div style="white-space:pre-line">${echapper(cr.contenu || "")}</div>
          ${cr.conclusion ? `<p><strong>Conclusion :</strong> ${echapper(cr.conclusion)}</p>` : ""}
          <p style="font-size:12px;color:#64748b">${echapper(validation(cr))}</p>`
       : "<p>Compte rendu non encore rédigé.</p>"}`,
  );
}

const boutonImprimer = "inline-flex w-fit items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-4 py-2 text-sm font-bold text-[#006A8C] hover:bg-[#F0F7FA] print:hidden";

export default function ArchivesPage() {
  const { showSuccess, showError } = useToast();
  // `includeRestored` : l'archive montre l'historique complet.
  const { data: archives = [], isLoading } = useArchives({ includeRestored: true });
  const [examens, setExamens] = useState<{ examen: PsgExam; cr: CompteRendu | null }[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([psgApi.list("TERMINE"), compteRenduApi.list().catch(() => [] as CompteRendu[])])
      .then(([liste, crs]) => {
        // Le compte rendu validé l'emporte sur un brouillon.
        const parPsg = new Map<string, CompteRendu>();
        for (const cr of crs) {
          if (!cr.psgId) continue;
          const deja = parPsg.get(cr.psgId);
          if (!deja || (deja.statut !== "VALIDE" && cr.statut === "VALIDE")) parPsg.set(cr.psgId, cr);
        }
        setExamens(liste.map((examen) => ({ examen, cr: parPsg.get(examen.id) ?? null })));
      })
      .catch((e) => { setExamens([]); setErreur(e instanceof Error ? e.message : "Archive indisponible pour le moment."); });
  }, []);

  const elements = useMemo<ElementArchive[]>(() => {
    const patients = new Map((examens ?? []).map(({ examen: e }) => [e.patientId, { id: e.patientId, nom: e.patientNom || "Patient", prenom: e.patientPrenom }]));

    /** Impression d'un document scellé (permission `archive:export`). */
    const imprimerDocument = async (archive: Archive) => {
      try {
        const data = await archiveApi.export(archive.id);
        printDocument(
          data.titre,
          `<h1>${echapper(data.titre)}</h1>
           <p class="meta">
             Type : ${echapper(typeLisible(data.type))}<br />
             Archivé le ${dateHeure(data.archivedAt)}${data.archivedBy ? ` par ${echapper(data.archivedBy)}` : ""}<br />
             ${data.restored ? `Restauré le ${dateHeure(data.restoredAt)}` : "Dossier scellé"}<br />
             Édité le ${dateHeure(data.genereLe)}
           </p>
           ${data.description ? `<p>${echapper(data.description)}</p>` : ""}
           <div>${contenuEnHtml(data.donnees)}</div>`,
        );
      } catch (error) {
        showError(error instanceof Error ? error.message : "L'impression a échoué.");
      }
    };

    return [
      ...(examens ?? []).map(({ examen: e, cr }): ElementArchive => ({
        cle: `psg-${e.id}`,
        passage: `psg-${e.id}`,
        patient: patients.get(e.patientId)!,
        date: e.termineLe ?? e.updatedAt,
        avecHeure: true,
        type: "Polysomnographie",
        resume: [e.motif, cr?.conclusion].filter(Boolean).join(" · "),
        statut: !cr ? { texte: "Compte rendu à rédiger", ton: "attente" } : cr.statut === "VALIDE" ? { texte: "Validé", ton: "ok" } : { texte: "Brouillon", ton: "attente" },
        criteres: { resultat: !cr ? "Compte rendu à rédiger" : cr.statut === "VALIDE" ? "Validé" : "Brouillon" },
        texte: texteDe([e, cr]),
        contenu: () => (
          <>
            <LignesArchive titre="Déroulement de l'examen" lignes={lignesExamen(e)} />
            <SectionArchive titre="Résultat">
              {cr ? (
                <div className="space-y-2 text-sm text-[#0F172A]">
                  <p className="font-bold">{cr.titre}</p>
                  <p className="whitespace-pre-line">{cr.contenu}</p>
                  {cr.conclusion && <p><span className="font-semibold">Conclusion : </span>{cr.conclusion}</p>}
                  <p className="text-xs text-[#64748B]">{validation(cr)}</p>
                </div>
              ) : (
                <p className="text-sm italic text-[#94A3B8]">Compte rendu non encore rédigé.</p>
              )}
            </SectionArchive>
            <button type="button" onClick={() => imprimerExamen(e, cr)} className={boutonImprimer}>Imprimer cet examen</button>
          </>
        ),
      })),
      ...(archives as Archive[]).map((a): ElementArchive => {
        const d = (a.donnees ?? {}) as Record<string, unknown>;
        const texte = (k: string) => (typeof d[k] === "string" && d[k] ? (d[k] as string) : null);
        const idPatient = texte("patientId");
        const psgId = texte("psgId");
        return {
          cle: `archive-${a.id}`,
          passage: psgId ? `psg-${psgId}` : `archive-${a.id}`,
          patient: (idPatient && patients.get(idPatient)) || {
            id: idPatient ?? `archive-${a.id}`,
            nom: texte("patientNom") ?? a.titre.replace(/^Compte rendu\s*—\s*/i, ""),
            prenom: texte("patientPrenom"),
          },
          date: a.archivedAt,
          avecHeure: true,
          type: `${typeLisible(a.type)} (document scellé)`,
          resume: a.description || texte("conclusion") || texte("titre"),
          statut: a.restored ? { texte: "Restauré", ton: "attente" } : { texte: "Scellé", ton: "ok" },
          criteres: { etat: a.restored ? "Restauré" : "Scellé" },
          texte: texteDe([a.titre, d]),
          contenu: () => (
            <>
              <LignesArchive
                titre="Archivage"
                lignes={[
                  ["Archivé le", dateHeure(a.archivedAt)],
                  ["Archivé par", a.archivedBy],
                  ["Statut", a.restored ? `Restauré le ${dateHeure(a.restoredAt)}` : "Scellé"],
                  ["Description", a.description],
                ]}
              />
              <SectionArchive titre="Contenu du document">
                <ChampsArchive objet={d} exclure={["patientNom", "patientPrenom"]} />
              </SectionArchive>
              <ActionButton permission="archive:export" onClick={() => void imprimerDocument(a)} className={boutonImprimer}>Imprimer ce document</ActionButton>
            </>
          ),
        };
      }),
    ];
  }, [examens, archives, showError]);

  /** `archive:export` — registre affiché, au format CSV. */
  const exporter = (visibles: ElementArchive[]) => {
    downloadCsv(
      visibles.map((e) => ({
        date: e.date ? new Date(e.date).toLocaleDateString("fr-FR") : "",
        patient: `${e.patient.nom} ${e.patient.prenom ?? ""}`.trim(),
        type: e.type,
        resume: e.resume ?? "",
        statut: e.statut?.texte ?? "",
      })),
      COLONNES_CSV,
      "archives-sommeil.csv",
    );
    showSuccess(`${visibles.length} ligne(s) exportée(s).`);
  };

  return (
    <div className="mx-auto min-h-[calc(100vh-4rem)] max-w-[1400px] space-y-5 bg-[#F8FAFC] p-4 sm:p-6 md:p-8">
      <h1 className="text-[28px] font-extrabold leading-tight tracking-tight text-[#0F172A]">Archives</h1>
      <ArchiveModele
        service="Centre de sommeil"
        elements={elements}
        chargement={examens === null || isLoading}
        erreur={erreur}
        motElement="document"
        motPassage="examen"
        libelleType="Type"
        exemples="Nom du patient, motif, résultat, médecin…"
        filtres={FILTRES}
        ficheDe={(id) => patientApi.getPatientById(id)}
        actions={(visibles) => (
          <ActionButton permission="archive:export" onClick={() => exporter(visibles)} disabled={!visibles.length} className="rounded-xl border border-[#E2E8F0] px-4 py-2 text-sm font-semibold text-[#006A8C] hover:bg-[#F0F7FA] disabled:opacity-50">
            Exporter
          </ActionButton>
        )}
      />
    </div>
  );
}
