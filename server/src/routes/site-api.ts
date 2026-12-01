/**
 * API-ul pe care il cheama site-urile CMS (nu contul de administrare), toate cu
 * cheia site-ului: Authorization: Bearer <cheia site-ului> (LICENTA_CHEIE din
 * .env-ul site-ului).
 *
 *   GET  /api/site/licenta        licenta curenta (cea mai mare versiune), exact
 *                                 textul semnat, neschimbat. Site-ul o accepta doar
 *                                 daca semnatura Ed25519 se verifica
 *                                 (scripts/licenta-sincronizare.php din CMS); cheia
 *                                 doar spune ce site intreaba.
 *   GET  /api/site/abonament      preturile de lista ale pluginurilor, abonamentul
 *                                 ales pentru site, adresa de contact (pagina
 *                                 „Pluginuri" din adminul site-ului) si daca pagina
 *                                 se vede (pagina_pluginuri, comutatorul site-ului)
 *   POST /api/site/cerere-plugin  „Vreau acest plugin": un task in CRM si un email
 *
 * Aparari, aceleasi pentru toate (autentificaSite): doar HTTPS in productie
 * (antetul pus de nginx); o limita larga pe IP inainte de autentificare (toate
 * site-urile unei gazduiri pleaca de pe acelasi IP), una stransa pentru cheile
 * gresite (care nu refuza niciodata o cheie buna), comparatia cheii in timp
 * constant, apoi o limita pe site, a fiecarui endpoint. Cheia niciodata in
 * jurnal. Fiecare cerere se scrie in jurnal.
 */
import express, { Router, type Request, type Response } from 'express';
import type { CmsSite } from '@prisma/client';
import { getSettings, prisma } from '../prisma.js';
import { asyncHandler } from '../middleware/errors.js';
import { env } from '../env.js';
import {
  cheiaSePotriveste, cheieIp, citesteCheie, creeazaFereastra, ipClient, type Fereastra,
} from '../lib/site-api.js';
import { catalogCms } from '../lib/catalog-cms.js';
import { incarcaPreturi, obiectPreturi, stariDinJson } from '../lib/preturi-cms.js';
import { round2 } from '../lib/rates.js';
import { addDays, isoFaraMs, ziLocala } from '../lib/dates.js';
import { trimiteEmail } from '../lib/mailer.js';
import {
  cererePluginSchema, dependenteNeindeplinite, detaliiCerere, emailCerere, emailValid, titluCerere, type DateCerere,
} from '../lib/cereri-pluginuri.js';

export const siteApiRouter = Router();

/**
 * Inainte de autentificare, pe IP (IPv6 pe /64): larga, fiindca toate site-urile de pe
 * o gazduire comuna (Hostinger) pleaca de pe acelasi IP. Comuna tuturor endpoint-urilor.
 */
export const limitaIp = creeazaFereastra(300, 10 * 60_000);
/** Dupa ce cheia se potriveste, pe site: un cron la 5 minute plus „Verifica acum" ajung din plin */
export const limitaSite = creeazaFereastra(30, 10 * 60_000);
/** Cheile gresite: 10 in 15 minute pe IP; apoi o cheie gresita primeste 429, una buna trece. Comuna. */
export const limitaEsecuri = creeazaFereastra(10, 15 * 60_000);
/** GET /abonament, pe site: tot cronul de 5 minute plus „Verifica acum" */
export const limitaAbonament = creeazaFereastra(30, 10 * 60_000);
/** POST /cerere-plugin, pe site; peste ea, cel mult 5 cereri noi in 24 de ore (numarate in baza) */
export const limitaCereriPlugin = creeazaFereastra(10, 60 * 60_000);

/** Cate cereri de pluginuri noi poate trimite un site in 24 de ore */
export const CERERI_PE_ZI = 5;
/** Cel mai mare corp acceptat la POST /cerere-plugin */
const CORP_MAXIM = 8 * 1024;

function refuza(res: Response, status: number, mesaj: string, asteptare = 0): void {
  if (asteptare > 0) res.setHeader('Retry-After', String(asteptare));
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json({ error: mesaj });
}

function esteHttps(req: Request): boolean {
  if (!env.isProduction) return true;
  // nginx pune X-Forwarded-Proto; Node insusi nu vorbeste TLS
  return String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() === 'https';
}

/** Raspuns JSON care nu se pastreaza nicaieri (are date despre un singur site) */
function trimiteJson(res: Response, status: number, corp: unknown): void {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.status(status).send(JSON.stringify(corp));
}

interface Jurnal {
  /** Ex. „[licente]" */
  prefix: string;
  /** Ex. „preluare" sau „cerere" */
  actiune: string;
}

/**
 * Lantul de autentificare al site-urilor, in ordine: HTTPS → limita pe IP →
 * cheia (comparata in timp constant) → limita cheilor gresite → limita pe site a
 * endpoint-ului. Intoarce site-ul si IP-ul, sau null dupa ce a raspuns deja cu
 * refuzul (403, 401 sau 429 cu Retry-After). Cheia nu ajunge niciodata in jurnal.
 */
async function autentificaSite(
  req: Request,
  res: Response,
  fereastraSite: Fereastra,
  { prefix, actiune }: Jurnal,
): Promise<{ site: CmsSite; ip: string } | null> {
  const ip = ipClient(req.socket.remoteAddress, req.headers['x-real-ip']);
  if (!esteHttps(req)) {
    console.log(`${prefix} ${actiune} refuzata (fara HTTPS) de la ${ip}`);
    refuza(res, 403, 'Doar prin HTTPS.');
    return null;
  }
  const cheieLimita = cheieIp(ip);
  const asteptareIp = limitaIp.cerere(cheieLimita);
  if (asteptareIp > 0) {
    console.log(`${prefix} ${actiune} refuzata (prea multe cereri de pe IP) de la ${ip}`);
    refuza(res, 429, 'Prea multe cereri. Incearca mai tarziu.', asteptareIp);
    return null;
  }

  const cheie = citesteCheie(req.headers.authorization);
  const site = cheie ? await prisma.cmsSite.findUnique({ where: { id: cheie.siteId } }) : null;
  // comparatia se face si cand site-ul nu exista (cu un hash fix), ca timpul sa nu spuna nimic
  if (!cheie || !cheiaSePotriveste(cheie.cheie, site?.fetchKeyHash) || !site) {
    // dupa prea multe chei gresite de pe acelasi IP: 429 (fara sa spuna daca si asta era gresita)
    const asteptareEsecuri = limitaEsecuri.asteptare(cheieLimita) || limitaEsecuri.cerere(cheieLimita);
    console.log(`${prefix} ${actiune} refuzata (cheie ${cheie ? 'gresita' : 'lipsa sau fara forma'}) de la ${ip}`);
    if (asteptareEsecuri > 0) refuza(res, 429, 'Prea multe cereri. Incearca mai tarziu.', asteptareEsecuri);
    else refuza(res, 401, 'Cheie lipsa sau gresita.');
    return null;
  }
  const asteptareSite = fereastraSite.cerere(site.id);
  if (asteptareSite > 0) {
    console.log(`${prefix} ${actiune} ${site.slug} refuzata (prea multe cereri pentru site) de la ${ip}`);
    refuza(res, 429, 'Prea multe cereri. Incearca mai tarziu.', asteptareSite);
    return null;
  }
  return { site, ip };
}

/* ---------------------------------------------------------------- licenta */

siteApiRouter.get(
  '/licenta',
  asyncHandler(async (req, res) => {
    const auth = await autentificaSite(req, res, limitaSite, { prefix: '[licente]', actiune: 'preluare' });
    if (!auth) return;
    const { site, ip } = auth;

    const licenta = await prisma.cmsLicense.findFirst({
      where: { siteId: site.id },
      orderBy: { version: 'desc' },
      select: { version: true, content: true },
    });
    if (!licenta) {
      console.log(`[licente] preluare ${site.slug}: nicio licenta emisa inca (de la ${ip})`);
      return refuza(res, 404, 'Site-ul nu are inca nicio licenta emisa.');
    }

    await prisma.cmsSite.update({
      where: { id: site.id },
      data: { lastFetchAt: new Date(), lastFetchVersion: licenta.version, lastFetchIp: ip },
    });
    console.log(`[licente] preluare ${site.slug} v${licenta.version} de la ${ip}`);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(licenta.content);
  }),
);

/* -------------------------------------------------------------- abonament */

const PERIOADE: Record<string, { perioada: 'lunar' | 'sase_luni' | 'anual'; luni: number }> = {
  MONTHLY: { perioada: 'lunar', luni: 1 },
  SEMIANNUAL: { perioada: 'sase_luni', luni: 6 },
  ANNUAL: { perioada: 'anual', luni: 12 },
};

const STARI_ABONAMENT: Record<string, 'activ' | 'suspendat' | 'anulat'> = {
  ACTIVE: 'activ',
  PAUSED: 'suspendat',
  CANCELLED: 'anulat',
};

/** Cel mai lung nume de abonament pe care il primeste site-ul (CMS-ul refuza tot raspunsul peste) */
const DENUMIRE_MAXIMA = 200;

/**
 * Numele abonamentului, cum il primeste site-ul: fara spatii la capete, cel mult
 * 200 de caractere (CMS-ul respinge tot raspunsul, cu preturi cu tot, pentru un
 * nume gol sau mai lung), „Abonament" daca denumirea e goala.
 */
export function denumireAbonament(label: string): string {
  const curat = Array.from(label.trim()).slice(0, DENUMIRE_MAXIMA).join('').trim();
  return curat || 'Abonament';
}

/**
 * Ce vede clientul sus pe pagina „Pluginuri" din adminul site-ului: preturile de
 * lista, abonamentul ales pentru site (doar daca e al clientului site-ului) si
 * adresa de contact. Merge si inainte de prima licenta (nu e niciodata 404 pentru
 * un site cunoscut). `pagina_pluginuri`: comutatorul site-ului din CRM (oprit
 * implicit); CMS-ul arata pagina doar cu `true` (lipsa, de la un CRM vechi, = ascunsa).
 */
siteApiRouter.get(
  '/abonament',
  asyncHandler(async (req, res) => {
    const auth = await autentificaSite(req, res, limitaAbonament, { prefix: '[abonament]', actiune: 'preluare' });
    if (!auth) return;
    const { site, ip } = auth;

    const [preturi, settings, sub] = await Promise.all([
      incarcaPreturi(),
      getSettings(),
      site.subscriptionId ? prisma.subscription.findUnique({ where: { id: site.subscriptionId } }) : null,
    ]);
    const alClientului = sub && site.clientId && sub.clientId === site.clientId ? sub : null;
    const ciclu = alClientului ? PERIOADE[alClientului.cycle] ?? PERIOADE.MONTHLY : null;

    const corp = {
      format: 1,
      site: site.slug,
      generat_la: isoFaraMs(),
      preturi: obiectPreturi(preturi),
      abonament:
        alClientului && ciclu
          ? {
              denumire: denumireAbonament(alClientului.label),
              valoare: round2(alClientului.amountEur),
              perioada: ciclu.perioada,
              luni: ciclu.luni,
              echivalent_lunar: round2(alClientului.amountEur / ciclu.luni),
              urmatoarea_plata: alClientului.nextDueDate || null,
              stare: STARI_ABONAMENT[alClientului.status] ?? 'suspendat',
            }
          : null,
      contact_email: settings.companyEmail || null,
      pagina_pluginuri: site.showPluginsPage,
    };
    console.log(`[abonament] preluare ${site.slug} de la ${ip}`);
    trimiteJson(res, 200, corp);
  }),
);

/* --------------------------------------------------------- cerere plugin */

/** Cererile aceluiasi site, una dupa alta: doua apasari deodata nu fac doua task-uri */
const cozi = new Map<string, Promise<unknown>>();
function peRand<T>(cheie: string, fn: () => Promise<T>): Promise<T> {
  const inainte = cozi.get(cheie) ?? Promise.resolve();
  const acum = inainte.then(fn, fn);
  const coada = acum.catch(() => undefined);
  cozi.set(cheie, coada);
  void coada.then(() => {
    if (cozi.get(cheie) === coada) cozi.delete(cheie);
  });
  return acum;
}

/** Citeste corpul JSON (cel mult 8 KB), daca nu l-a citit deja altcineva; false = a raspuns deja */
const citesteJson = express.json({ limit: CORP_MAXIM });
function citesteCorp(req: Request, res: Response): Promise<boolean> {
  if (Number(req.headers['content-length'] ?? 0) > CORP_MAXIM) {
    refuza(res, 413, 'Cererea e prea mare.');
    return Promise.resolve(false);
  }
  return new Promise((rezolva) => {
    citesteJson(req, res, (err?: unknown) => {
      if (!err) {
        // citit mai devreme de alt parser (fara limita noastra): masuram ce a iesit
        if (Buffer.byteLength(JSON.stringify(req.body ?? null)) > CORP_MAXIM) {
          refuza(res, 413, 'Cererea e prea mare.');
          return rezolva(false);
        }
        return rezolva(true);
      }
      const tip = (err as { type?: string }).type;
      if (tip === 'entity.too.large') refuza(res, 413, 'Cererea e prea mare.');
      else refuza(res, 400, 'Cerere invalida.');
      rezolva(false);
    });
  });
}

/**
 * „Vreau acest plugin" de pe pagina „Pluginuri" a site-ului: un task in CRM,
 * legat de client si de site (nevazut in portalul clientului), si un email catre
 * tine. Daca pluginul e deja pornit sau exista deja o cerere deschisa pentru el,
 * nu se face nimic nou.
 */
siteApiRouter.post(
  '/cerere-plugin',
  asyncHandler(async (req, res) => {
    const auth = await autentificaSite(req, res, limitaCereriPlugin, { prefix: '[cereri]', actiune: 'cerere' });
    if (!auth) return;
    const { site, ip } = auth;

    if (!req.is('application/json')) return refuza(res, 415, 'Cererea trebuie trimisa ca JSON.');
    if (!(await citesteCorp(req, res))) return;
    const parsat = cererePluginSchema.safeParse(req.body);
    if (!parsat.success) return refuza(res, 400, 'Cerere invalida.');
    const cerere = parsat.data;

    const catalog = catalogCms().pluginuri;
    const plugin = catalog.find((p) => p.cheie === cerere.plugin);
    if (!plugin || plugin.intern) return refuza(res, 400, 'Plugin necunoscut.');

    console.log(`[cereri] ${site.slug} cere ${plugin.cheie} (${cerere.tip}) de la ${ip}`);
    await peRand(site.id, async () => {
      // starea de acum (nu cea de la autentificare): poate s-a salvat intre timp
      const curent = await prisma.cmsSite.findUnique({ where: { id: site.id } });
      if (!curent) return refuza(res, 401, 'Cheie lipsa sau gresita.');
      const stari = stariDinJson(curent.plugins);
      if (stari[plugin.cheie] === 'pornit') {
        console.log(`[cereri] ${site.slug}: ${plugin.cheie} e deja pornit`);
        return trimiteJson(res, 200, { stare: 'deja_activ' });
      }

      const deschisa = await prisma.task.findFirst({
        where: { done: false, cmsSiteId: curent.id, pluginKey: plugin.cheie },
        orderBy: { createdAt: 'asc' },
      });
      if (deschisa) {
        console.log(`[cereri] ${site.slug}: ${plugin.cheie} e deja cerut`);
        return trimiteJson(res, 200, { stare: 'deja_cerut', cerut_la: ziLocala(deschisa.createdAt) });
      }

      const azi = await prisma.task.count({
        where: { cmsSiteId: curent.id, pluginKey: { not: null }, createdAt: { gte: new Date(Date.now() - 24 * 3_600_000) } },
      });
      if (azi >= CERERI_PE_ZI) {
        console.log(`[cereri] ${site.slug}: refuzata (${azi} cereri in 24 de ore)`);
        return refuza(res, 429, 'Prea multe cereri azi. Incearca maine.', 3600);
      }

      const [preturi, settings] = await Promise.all([incarcaPreturi(), getSettings()]);
      const nume = (k: string) => catalog.find((p) => p.cheie === k)?.nume ?? k;
      const emailCerut = emailValid(cerere.cerut_de?.email);
      const date: DateCerere = {
        site: { name: curent.name, domain: curent.domain },
        plugin,
        tip: cerere.tip,
        pret: preturi.preturi.get(plugin.cheie) ?? null,
        lipsa: dependenteNeindeplinite(plugin, stari, nume),
        cerutDe: cerere.cerut_de && (cerere.cerut_de.nume || emailCerut) ? { nume: cerere.cerut_de.nume, email: emailCerut } : null,
        mesaj: cerere.mesaj,
      };

      const acum = new Date();
      const task = await prisma.task.create({
        data: {
          clientId: curent.clientId,
          cmsSiteId: curent.id,
          pluginKey: plugin.cheie,
          pluginAction: cerere.tip,
          title: titluCerere(date),
          details: detaliiCerere(date),
          priority: 'MEDIUM',
          dueDate: addDays(ziLocala(acum), 2),
          // doar pentru tine: nu apare in portalul clientului
          fromPortal: false,
          sharedWithClient: false,
        },
      });

      // o problema de posta nu trebuie sa strice cererea
      void trimiteEmail({ to: settings.notifyEmail || settings.companyEmail || settings.smtpUser, ...emailCerere(date) });
      console.log(`[cereri] ${site.slug}: task ${task.id} pentru ${plugin.cheie}`);
      trimiteJson(res, 201, { stare: 'trimisa', cerut_la: ziLocala(task.createdAt) });
    });
  }),
);
