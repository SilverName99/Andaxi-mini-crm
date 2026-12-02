/**
 * Preturile de lista ale pluginurilor CMS-ului, in EUR pe luna, fara TVA, in
 * euro intregi. Un site costa: taxa de baza (gazduire si mentenanta pentru un
 * site fara pluginuri, Settings.cmsBaseFeeEur) + pretul fiecarui plugin pornit.
 *
 * Preturile implicite sunt aici, in cod. Ce schimbi din CRM (Setari → Preturi
 * pluginuri CMS) se tine in tabelul CmsPluginPrice si are intaietate. Pretul unui
 * plugin = cel schimbat de tine, altfel cel implicit, altfel niciunul („fara pret").
 *
 * Reducerile pentru plata la 6 luni si anuala sunt aceleasi ca la preturile pe
 * utilizator (Settings.discountSemiannual / discountAnnual). Totalul pe perioada
 * se rotunjeste cu regula R, aceeasi in CRM, in CMS si pe andaxi.ro (perioada()).
 *
 * Pluginurile interne (intern=true) nu apar niciodata in ce pleaca spre site-uri
 * sau spre andaxi.ro si nu se factureaza. Cele facute pentru un client (client=true)
 * se arata ca oricare altul.
 */
import { prisma, getSettings } from '../prisma.js';
import { catalogCms, type CategorieCms, type PluginCms } from './catalog-cms.js';

/** Taxa de baza implicita: gazduire si mentenanta pentru un site fara pluginuri */
export const BAZA_IMPLICITA = 50;

/** Preturile implicite, EUR/luna fara TVA, in ordinea catalogului */
export const PRETURI_IMPLICITE: Readonly<Record<string, number>> = Object.freeze({
  catalog: 10,
  magazin: 60,
  livrare_fan: 10,
  plata_stripe: 5,
  plata_euplatesc: 5,
  plata_bt: 5,
  link_plata: 5,
  erp: 10,
  cupoane: 5,
  fidelitate: 10,
  recenzii: 5,
  precomenzi: 5,
  oferte_bbd: 8,
  produse_promo: 5,
  pachete_produse: 5,
  conturi_clienti: 8,
  blog: 5,
  newsletter: 10,
  automatizari: 8,
  chat_live: 3,
  donatii: 10,
  membri: 15,
  cereri_oferta: 5,
  fisiere_cloud: 15,
  concurenta: 15,
  manechin: 10,
  acorduri_gdpr: 8,
  campanii: 8,
  cadouri_checkout: 8,
  sertar_oferte: 0,
  statistici: 8,
  // intern: nu se arata si nu se factureaza niciodata
  migrare_wordpress: 0,
});

/** Categoriile, in ordinea de afisare (pana vin din catalog) */
export const CATEGORII_IMPLICITE: readonly CategorieCms[] = Object.freeze([
  { cheie: 'produse', nume: 'Produse și vânzare' },
  { cheie: 'plati', nume: 'Plăți și livrare' },
  { cheie: 'clienti', nume: 'Clienți și marketing' },
  { cheie: 'continut', nume: 'Conținut și comunitate' },
  { cheie: 'analiza', nume: 'Analiză și legături' },
]);

/** Categoria fiecarui plugin, cat timp catalogul nu are inca „categorie" */
export const CATEGORIE_IMPLICITA: Readonly<Record<string, string>> = Object.freeze({
  catalog: 'produse',
  magazin: 'produse',
  recenzii: 'produse',
  precomenzi: 'produse',
  oferte_bbd: 'produse',
  produse_promo: 'produse',
  pachete_produse: 'produse',
  cereri_oferta: 'produse',
  manechin: 'produse',
  livrare_fan: 'plati',
  plata_stripe: 'plati',
  plata_euplatesc: 'plati',
  plata_bt: 'plati',
  link_plata: 'plati',
  cupoane: 'clienti',
  fidelitate: 'clienti',
  conturi_clienti: 'clienti',
  newsletter: 'clienti',
  automatizari: 'clienti',
  chat_live: 'clienti',
  campanii: 'clienti',
  cadouri_checkout: 'clienti',
  sertar_oferte: 'produse',
  blog: 'continut',
  donatii: 'continut',
  membri: 'continut',
  fisiere_cloud: 'continut',
  acorduri_gdpr: 'continut',
  migrare_wordpress: 'continut',
  erp: 'analiza',
  concurenta: 'analiza',
  statistici: 'analiza',
});

export type Perioada = 'lunar' | 'sase_luni' | 'anual';

export const LUNI: Readonly<Record<Perioada, number>> = Object.freeze({ lunar: 1, sase_luni: 6, anual: 12 });

/** Reducerile, in procente (pot avea zecimale, din 0,5 in 0,5); lunar e mereu 0 */
export interface Reduceri {
  lunar: 0;
  sase_luni: number;
  anual: number;
}

/**
 * Regula R (aceeasi in CRM, CMS si pe andaxi.ro): totalul pe perioada si
 * echivalentul lunar, pentru un pret de lista lunar.
 *   b = round((100 − r) × 100)              procentul platit, in sutimi de procent
 *   centi = round(lunar × luni × b / 100)   totalul perioadei, in eurocenti
 *   total = centi / 100; echivalent = round(centi / luni) / 100
 * Ex.: 250 → 6 luni 1.425 € (237,50 €/luna), anual 2.700 € (225 €/luna).
 */
export function perioada(lunar: number, per: Perioada, reduceri: Pick<Reduceri, 'sase_luni' | 'anual'>): { total: number; echivalent: number } {
  const luni = LUNI[per];
  const r = per === 'lunar' ? 0 : reduceri[per];
  const b = Math.round((100 - r) * 100);
  const centi = Math.round((lunar * luni * b) / 100);
  return { total: centi / 100, echivalent: Math.round(centi / luni) / 100 };
}

/** Categoria unui plugin: din catalog, altfel din harta de rezerva, altfel niciuna */
export function categoriePlugin(plugin: Pick<PluginCms, 'cheie' | 'categorie'>): string | null {
  return plugin.categorie || CATEGORIE_IMPLICITA[plugin.cheie] || null;
}

/** Categoriile de afisat: cele din catalog, altfel cele implicite */
export function categoriiCatalog(catalog: { categorii?: CategorieCms[] } = catalogCms()): CategorieCms[] {
  return catalog.categorii && catalog.categorii.length > 0 ? catalog.categorii : [...CATEGORII_IMPLICITE];
}

/**
 * Pretul efectiv al fiecarui plugin din catalog, in ordinea catalogului: cel
 * schimbat de tine, altfel cel implicit, altfel null (fara pret). Suprascrierile
 * pentru chei care nu mai sunt in catalog se ignora.
 */
export function preturiEfective(
  suprascrieri: ReadonlyMap<string, number> | Readonly<Record<string, number>>,
  pluginuri: readonly PluginCms[] = catalogCms().pluginuri,
): Map<string, number | null> {
  const harta = suprascrieri instanceof Map ? suprascrieri : new Map(Object.entries(suprascrieri));
  return new Map(pluginuri.map((p) => [p.cheie, harta.get(p.cheie) ?? PRETURI_IMPLICITE[p.cheie] ?? null]));
}

/** Tot ce trebuie pentru calcule: preturile, baza, reducerile, catalogul */
export interface StarePreturi {
  baza: number;
  reduceri: Reduceri;
  /** Ultima salvare a preturilor (ISO) sau null daca n-au fost schimbate niciodata */
  actualizatLa: string | null;
  /** Pretul efectiv al fiecarui plugin din catalog (null = fara pret) */
  preturi: Map<string, number | null>;
  /** Cheile pentru care exista un pret schimbat de tine */
  suprascrise: Set<string>;
  pluginuri: readonly PluginCms[];
}

/** Citeste din baza preturile schimbate, taxa de baza si reducerile */
export async function incarcaPreturi(): Promise<StarePreturi> {
  const [settings, randuri] = await Promise.all([getSettings(), prisma.cmsPluginPrice.findMany()]);
  const suprascrieri = new Map(randuri.map((r) => [r.key, r.priceEur]));
  const pluginuri = catalogCms().pluginuri;
  return {
    baza: settings.cmsBaseFeeEur,
    reduceri: { lunar: 0, sase_luni: settings.discountSemiannual, anual: settings.discountAnnual },
    actualizatLa: settings.cmsPricesUpdatedAt || null,
    preturi: preturiEfective(suprascrieri, pluginuri),
    suprascrise: new Set(randuri.map((r) => r.key).filter((k) => pluginuri.some((p) => p.cheie === k))),
    pluginuri,
  };
}

/** Obiectul „preturi", acelasi pentru site-uri (GET /api/site/abonament) si andaxi.ro */
export interface ObiectPreturi {
  moneda: 'EUR';
  fara_tva: true;
  baza_lunar: number;
  reduceri: Reduceri;
  /** Doar pluginurile care nu sunt interne si au pret, in ordinea catalogului */
  pluginuri: Record<string, number>;
  actualizat_la: string | null;
}

/** Pluginurile care pot aparea in afara CRM-ului: cele care nu sunt interne si au pret */
export function pluginuriPublice(stare: Pick<StarePreturi, 'preturi' | 'pluginuri'>): PluginCms[] {
  return stare.pluginuri.filter((p) => !p.intern && typeof stare.preturi.get(p.cheie) === 'number');
}

export function obiectPreturi(stare: StarePreturi): ObiectPreturi {
  const pluginuri: Record<string, number> = {};
  for (const p of pluginuriPublice(stare)) pluginuri[p.cheie] = stare.preturi.get(p.cheie) as number;
  return {
    moneda: 'EUR',
    fara_tva: true,
    baza_lunar: stare.baza,
    reduceri: { lunar: 0, sase_luni: stare.reduceri.sase_luni, anual: stare.reduceri.anual },
    pluginuri,
    actualizat_la: stare.actualizatLa,
  };
}

/** Starile pluginurilor unui site, din coloana JSON (CmsSite.plugins); {} daca nu se poate citi */
export function stariDinJson(json: string): Record<string, string> {
  try {
    const date = JSON.parse(json) as unknown;
    return date && typeof date === 'object' && !Array.isArray(date) ? (date as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/**
 * Pluginurile unui site care se platesc: cele pornite, din catalog, care nu sunt
 * interne. Ce s-a scos intre timp din catalog nu se mai socoteste.
 */
export function pluginuriDePlata(stari: Record<string, string>, stare: Pick<StarePreturi, 'pluginuri'>): string[] {
  return stare.pluginuri.filter((p) => !p.intern && stari[p.cheie] === 'pornit').map((p) => p.cheie);
}

/**
 * Cate pluginuri are un site, numarate exact ca pe pagina „Pluginuri" a CMS-ului
 * (PaginaPluginuri::arata si ::categorii): doar cele din catalog care nu sunt
 * interne (si nu sunt marcate neportate). `active` = cele „pornit" (pe CMS:
 * „activ"); cele care „se opresc" nu sunt active, se numara separat; `total` =
 * cate pluginuri are catalogul, fara cele interne. Ce nu mai e in catalog nu se
 * numara.
 */
export function numaraPluginuri(
  stari: Record<string, string>,
  pluginuri: readonly Pick<PluginCms, 'cheie' | 'intern' | 'portat'>[],
): { active: number; seOpresc: number; total: number } {
  const numarate = pluginuri.filter((p) => !p.intern && p.portat !== false);
  return {
    active: numarate.filter((p) => stari[p.cheie] === 'pornit').length,
    seOpresc: numarate.filter((p) => stari[p.cheie] === 'se_opreste').length,
    total: numarate.length,
  };
}

/**
 * Pretul de lista lunar al unui site cu aceste pluginuri pornite: baza + suma
 * pluginurilor. null daca vreunul (care nu e intern) nu are pret. Cheile interne
 * sau necunoscute nu se socotesc.
 */
export function totalLista(chei: readonly string[], stare: Pick<StarePreturi, 'baza' | 'preturi' | 'pluginuri'>): number | null {
  const interne = new Set(stare.pluginuri.filter((p) => p.intern).map((p) => p.cheie));
  let total = stare.baza;
  for (const cheie of chei) {
    if (interne.has(cheie) || !stare.preturi.has(cheie)) continue;
    const pret = stare.preturi.get(cheie);
    if (pret === null || pret === undefined) return null;
    total += pret;
  }
  return total;
}

/**
 * Pretul de lista al unui site, pe toate cele trei perioade (pentru pagina
 * site-ului din CRM). Pluginurile fara pret nu intra in suma: sunt in `faraPret`.
 */
export function pretListaSite(stari: Record<string, string>, stare: StarePreturi) {
  const chei = pluginuriDePlata(stari, stare);
  const faraPret = chei.filter((k) => stare.preturi.get(k) === null);
  const lunar = totalLista(chei.filter((k) => !faraPret.includes(k)), stare) ?? stare.baza;
  return {
    lunar,
    sase_luni: perioada(lunar, 'sase_luni', stare.reduceri),
    anual: perioada(lunar, 'anual', stare.reduceri),
    faraPret,
  };
}
