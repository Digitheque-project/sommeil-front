/**
 * Contenu d'une archive scellée en HTML simple, pour l'impression : tous les
 * champs renseignés, lisibles, sans les identifiants techniques.
 */

const TECHNIQUE = /(^id$|Id$|^chuId$|^serviceId|Hash$|^token|^password)/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

const libelle = (k: string) =>
  k
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());

const vide = (v: unknown): boolean =>
  v === null ||
  v === undefined ||
  v === "" ||
  (Array.isArray(v) && v.every(vide)) ||
  (typeof v === "object" && !Array.isArray(v) && Object.entries(v as object).every(([k, x]) => TECHNIQUE.test(k) || vide(x)));

/** Même contenu, en HTML simple pour l'impression (pas de JSON brut, pas d'identifiants). */
export function contenuEnHtml(donnees: unknown): string {
  const echapper = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const valeur = (v: unknown): string => {
    if (typeof v === "boolean") return v ? "Oui" : "Non";
    if (typeof v === "string" && ISO.test(v)) return new Date(v).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
    if (Array.isArray(v)) {
      const items = v.filter((x) => !vide(x));
      if (items.every((x) => typeof x !== "object")) return echapper(items.map(String).join(", "));
      return `<ul>${items.map((x) => `<li>${champs(x)}</li>`).join("")}</ul>`;
    }
    if (typeof v === "object" && v) return champs(v);
    return echapper(String(v)).replace(/\n/g, "<br />");
  };
  const champs = (d: unknown): string => {
    const entrees = Object.entries((d as Record<string, unknown>) ?? {}).filter(([k, v]) => !TECHNIQUE.test(k) && !vide(v));
    return `<dl>${entrees.map(([k, v]) => `<dt><b>${echapper(libelle(k))}</b></dt><dd>${valeur(v)}</dd>`).join("")}</dl>`;
  };
  return champs(donnees);
}
