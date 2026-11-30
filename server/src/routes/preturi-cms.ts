/**
 * Setari → Preturi pluginuri CMS (doar pentru contul de administrare; requireAuth
 * in app.ts): taxa de baza, pretul fiecarui plugin si cat ar plati fiecare site
 * la preturile de lista.
 *
 *   GET /api/preturi-cms   tot ce arata ecranul
 *   PUT /api/preturi-cms   {bazaLunar, pluginuri: {<cheie>: <pret> | null}}; null =
 *                          inapoi la pretul implicit. Raspunsul e ca la GET.
 *
 * Campurile astea nu sunt in /api/settings: butonul „Salvează setările" nu le atinge.
 */
import { Router } from 'express';
import { z } from 'zod';
import { getSettings, prisma } from '../prisma.js';
import { asyncHandler, HttpError } from '../middleware/errors.js';
import { doarJson } from '../middleware/doar-json.js';
import { round2 } from '../lib/rates.js';
import { CYCLE_MONTHS, isCycle } from '../lib/cycles.js';
import {
  BAZA_IMPLICITA, PRETURI_IMPLICITE, categoriePlugin, categoriiCatalog, incarcaPreturi, numaraPluginuri, pluginuriDePlata,
  stariDinJson, totalLista,
} from '../lib/preturi-cms.js';
import { isoFaraMs } from '../lib/dates.js';

export const preturiCmsRouter = Router();
preturiCmsRouter.use(doarJson);

async function stareEcran() {
  const [stare, sites] = await Promise.all([
    incarcaPreturi(),
    prisma.cmsSite.findMany({
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        slug: true,
        clientId: true,
        plugins: true,
        subscription: { select: { clientId: true, label: true, amountEur: true, cycle: true } },
      },
    }),
  ]);

  return {
    bazaLunar: stare.baza,
    bazaImplicita: BAZA_IMPLICITA,
    reduceri: { sase_luni: stare.reduceri.sase_luni, anual: stare.reduceri.anual },
    actualizatLa: stare.actualizatLa,
    categorii: categoriiCatalog(),
    pluginuri: stare.pluginuri.map((p) => ({
      cheie: p.cheie,
      nume: p.nume,
      categorie: categoriePlugin(p),
      intern: p.intern,
      client: p.client,
      bani: p.bani,
      pret: stare.preturi.get(p.cheie) ?? null,
      pretImplicit: PRETURI_IMPLICITE[p.cheie] ?? null,
      personalizat: stare.suprascrise.has(p.cheie),
    })),
    /** Câte pluginuri are catalogul, fără cele interne: „N active din <total>” */
    pluginuriTotal: numaraPluginuri({}, stare.pluginuri).total,
    siteuri: sites.map((s) => {
      const stari = stariDinJson(s.plugins);
      const pornite = pluginuriDePlata(stari, stare);
      // numarate ca pe CMS: doar „pornit" e activ; „se oprește" separat; fara cele interne
      const numar = numaraPluginuri(stari, stare.pluginuri);
      // ca pe site: un abonament care nu (mai) e al clientului site-ului nu se arata
      const sub = s.subscription && s.clientId && s.subscription.clientId === s.clientId ? s.subscription : null;
      const luni = sub && isCycle(sub.cycle) ? CYCLE_MONTHS[sub.cycle] : 1;
      return {
        id: s.id,
        name: s.name,
        slug: s.slug,
        /** Pluginurile active (doar „pornit”), ca pe CMS; fără cele interne */
        pluginuriActive: numar.active,
        /** Cele care „se opresc” (nu sunt active) */
        pluginuriSeOpresc: numar.seOpresc,
        /** Cheile pornite care se platesc, ca ecranul sa poata recalcula din preturile nesalvate */
        pornite,
        totalLista: totalLista(pornite, stare),
        subscription: sub
          ? { label: sub.label, amountEur: sub.amountEur, cycle: sub.cycle, echivalentLunar: round2(sub.amountEur / luni) }
          : null,
      };
    }),
  };
}

preturiCmsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json(await stareEcran());
  }),
);

const pretSchema = z.number().int('Prețul e în euro întregi').min(0).max(10_000);

const salvareSchema = z.object({
  bazaLunar: pretSchema,
  pluginuri: z.record(pretSchema.nullable()).default({}),
});

preturiCmsRouter.put(
  '/',
  asyncHandler(async (req, res) => {
    const { bazaLunar, pluginuri } = salvareSchema.parse(req.body);
    const stare = await incarcaPreturi();
    const dupaCheie = new Map(stare.pluginuri.map((p) => [p.cheie, p]));
    const necunoscute = Object.keys(pluginuri).filter((k) => !dupaCheie.has(k));
    if (necunoscute.length > 0) throw new HttpError(400, `Pluginuri necunoscute in catalog: ${necunoscute.join(', ')}`);
    if (Object.keys(pluginuri).some((k) => dupaCheie.get(k)?.intern)) throw new HttpError(400, 'Pluginurile interne nu au preț.');

    const user = req.user!;
    const cine = `${user.name} <${user.email}>`;
    await getSettings();
    await prisma.$transaction([
      ...Object.entries(pluginuri).map(([key, pret]) =>
        pret === null
          ? prisma.cmsPluginPrice.deleteMany({ where: { key } })
          : prisma.cmsPluginPrice.upsert({
              where: { key },
              create: { key, priceEur: pret, updatedBy: cine },
              update: { priceEur: pret, updatedBy: cine },
            }),
      ),
      prisma.settings.update({
        where: { id: 'singleton' },
        data: { cmsBaseFeeEur: bazaLunar, cmsPricesUpdatedAt: isoFaraMs() },
      }),
    ]);
    console.log(`[preturi] preturile pluginurilor CMS salvate de ${user.email} (${Object.keys(pluginuri).length} schimbate)`);
    res.json(await stareEcran());
  }),
);
