/**
 * Ce poate citi oricine, fara cont si fara cheie. Acum doar:
 *
 *   GET /api/public/preturi-cms   preturile de lista ale pluginurilor CMS, pentru
 *                                 andaxi.ro (din browser si din scriptul lui de
 *                                 actualizare)
 *
 * Doar citire (GET si preflight-ul OPTIONS), doar preturi de lista si nume de
 * pluginuri; cookie-urile nu se citesc. CORS doar pentru originile din
 * PRETURI_ORIGINI, niciodata cu Access-Control-Allow-Credentials. Routerul se
 * monteaza INAINTEA cors()-ului global (app.ts), ca acela sa nu adauge
 * antetele lui (cu credentials) pe aceste raspunsuri. Limita: 120 de cereri in
 * 10 minute de pe un IP.
 */
import { Router, type Request, type Response } from 'express';
import { asyncHandler } from '../middleware/errors.js';
import { env } from '../env.js';
import { cheieIp, creeazaFereastra, ipClient } from '../lib/site-api.js';
import { categoriePlugin, incarcaPreturi, obiectPreturi, pluginuriPublice } from '../lib/preturi-cms.js';

export const publicRouter = Router();

/** Pe IP (IPv6 pe /64): o pagina deschisa de multi vizitatori ai aceleiasi retele ajunge din plin */
export const limitaPreturi = creeazaFereastra(120, 10 * 60_000);

/**
 * Antetele CORS, doar pentru originile permise. Vary: Origin merge mereu: un cache
 * din drum nu are voie sa dea raspunsul fara antet unui browser de pe andaxi.ro.
 */
function cors(req: Request, res: Response): boolean {
  res.vary('Origin');
  const origine = req.headers.origin;
  if (!origine || !env.preturiOrigini.includes(origine)) return false;
  res.setHeader('Access-Control-Allow-Origin', origine);
  return true;
}

function limitat(req: Request, res: Response): boolean {
  const asteptare = limitaPreturi.cerere(cheieIp(ipClient(req.socket.remoteAddress, req.headers['x-real-ip'])));
  if (asteptare <= 0) return false;
  res.setHeader('Retry-After', String(asteptare));
  res.setHeader('Cache-Control', 'no-store');
  res.status(429).json({ error: 'Prea multe cereri. Incearca mai tarziu.' });
  return true;
}

publicRouter.options('/preturi-cms', (req, res) => {
  if (cors(req, res)) {
    res.setHeader('Access-Control-Allow-Methods', 'GET');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  res.status(204).end();
});

publicRouter.get(
  '/preturi-cms',
  asyncHandler(async (req, res) => {
    cors(req, res);
    if (limitat(req, res)) return;

    const stare = await incarcaPreturi();
    const preturi = obiectPreturi(stare);
    const detalii: Record<string, { nume: string; categorie: string | null }> = {};
    for (const p of pluginuriPublice(stare)) detalii[p.cheie] = { nume: p.nume, categorie: categoriePlugin(p) };

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(JSON.stringify({ format: 1, ...preturi, detalii }));
  }),
);
