/**
 * Catalogul pluginurilor CMS-ului, copiat din andaxi-cms/config/plugins.php in
 * server/catalog/cms-pluginuri.json. Se reface cu:
 *
 *   php server/scripts/catalog-cms.php <dosarul andaxi-cms> > server/catalog/cms-pluginuri.json
 *
 * Pe langa cheie, nume, descriere, dependente si marcaje, catalogul aduce (din
 * CMS-urile care le au) categoria fiecarui plugin, fraza scurta pentru client,
 * lista „Ce poti face" si lista categoriilor, in ordinea de afisare. Un catalog
 * facut dintr-un CMS mai vechi nu le are: atunci CRM-ul ia categoria din harta
 * de rezerva din preturi-cms.ts, iar textele nu le foloseste.
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface PluginCms {
  cheie: string;
  nume: string;
  descriere: string;
  /** O lista in lista = „cel putin unul dintre" */
  necesita: (string | string[])[];
  bani: boolean;
  intern: boolean;
  client: boolean;
  portat: boolean;
  /** Cheia categoriei (produse, plati, clienti, continut, analiza); null sau lipsa = necunoscuta */
  categorie?: string | null;
  /** O fraza pentru client (pagina „Pluginuri" din adminul site-ului); "" la cele interne */
  scurt?: string;
  /** „Ce poti face": 3–5 randuri scurte; [] la cele interne */
  ce_poti_face?: string[];
}

export interface PachetCms {
  nume: string;
  pluginuri: string[];
  cel_putin_una_din: string[];
  optionale: string[];
}

export interface CategorieCms {
  cheie: string;
  nume: string;
}

export interface CatalogCms {
  sursa: { repo: string; ramura: string; commit: string; generat_la: string };
  /** Categoriile, in ordinea de afisare; lipsa sau [] la un catalog dintr-un CMS mai vechi */
  categorii?: CategorieCms[];
  pluginuri: PluginCms[];
  pachete: Record<string, PachetCms>;
  licente_dev: Record<string, string[]>;
}

// aceeasi cale relativa din src/lib si din dist/lib
const FISIER = fileURLToPath(new URL('../../catalog/cms-pluginuri.json', import.meta.url));

let cache: CatalogCms | null = null;

export function catalogCms(): CatalogCms {
  if (!cache) cache = JSON.parse(fs.readFileSync(FISIER, 'utf8')) as CatalogCms;
  return cache;
}

export function cheiCatalog(): string[] {
  return catalogCms().pluginuri.map((p) => p.cheie);
}
