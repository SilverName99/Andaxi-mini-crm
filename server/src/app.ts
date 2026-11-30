/**
 * Aplicatia Express, fara pornirea serverului (aceea e in index.ts): asa o pot
 * folosi si testele, cu exact aceeasi ordine a middleware-urilor ca in productie.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import express, { type Request } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { env } from './env.js';
import { requireAuth } from './middleware/auth.js';
import { errorHandler } from './middleware/errors.js';
import { ensureUploadDir } from './lib/uploads.js';
import { getSettings } from './prisma.js';
import { authRouter } from './routes/auth.js';
import { clientsRouter } from './routes/clients.js';
import { subscriptionsRouter } from './routes/subscriptions.js';
import { billingRouter } from './routes/billing.js';
import { calendarRouter } from './routes/calendar.js';
import { workLogsRouter } from './routes/worklogs.js';
import { tasksRouter } from './routes/tasks.js';
import { hourPackagesRouter } from './routes/hour-packages.js';
import { settingsRouter } from './routes/settings.js';
import { dashboardRouter } from './routes/dashboard.js';
import { monthlyDiscountRouter } from './routes/monthly-discount.js';
import { monthlyDocumentsRouter } from './routes/monthly-documents.js';
import { monthlySheetRouter } from './routes/monthly-sheet.js';
import { monthlyApprovalRouter } from './routes/monthly-approval.js';
import { monthReportRouter } from './routes/month-report.js';
import { portalRouter } from './routes/portal.js';
import { sitesRouter } from './routes/sites.js';
import { siteApiRouter } from './routes/site-api.js';
import { publicRouter } from './routes/public.js';
import { preturiCmsRouter } from './routes/preturi-cms.js';

/**
 * In productie frontend-ul e servit de acelasi proces, deci Origin-ul cererilor
 * este chiar host-ul aplicatiei; il acceptam mereu. In rest permitem doar
 * originile din CORS_ORIGINS (serverul de dezvoltare Vite, de exemplu).
 */
const corsDelegate: cors.CorsOptionsDelegate<Request> = (req, callback) => {
  const origin = req.headers.origin;
  if (!origin) return callback(null, { origin: true, credentials: true });

  const host = req.headers.host;
  const sameOrigin = host ? origin === `http://${host}` || origin === `https://${host}` : false;
  if (sameOrigin || env.corsOrigins.includes(origin)) {
    return callback(null, { origin: true, credentials: true });
  }
  callback(null, { origin: false });
};

export function creeazaAplicatia(): express.Express {
  const app = express();

  // ce poate citi oricine (preturile pluginurilor pentru andaxi.ro): inaintea cors()-ului
  // global, ca acela sa nu puna niciodata Access-Control-Allow-Credentials pe ele;
  // routerul isi pune singur antetele CORS, doar pentru originile din PRETURI_ORIGINI
  app.use('/api/public', publicRouter);

  app.use(cors(corsDelegate));

  // site-urile CMS isi preiau licenta (si preturile, si trimit cereri de pluginuri) cu
  // cheia lor (Authorization: Bearer), nu cu contul de administrare. Inaintea
  // parserului JSON global: corpul se citeste abia dupa ce cheia s-a verificat, cu
  // limita lui (8 KB)
  app.use('/api/site', siteApiRouter);

  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'andaxi-mini-crm' }));

  /** Datele de identitate vizibile inainte de autentificare (sigla de pe pagina de login) */
  app.get('/api/branding', async (_req, res, next) => {
    try {
      const settings = await getSettings();
      res.json({ companyName: settings.companyName, logoUrl: settings.logoUrl });
    } catch (error) {
      next(error);
    }
  });

  // fisierele incarcate (sigla). CSP-ul face inofensiv un SVG cu script, daca
  // cineva deschide fisierul direct in browser.
  app.use(
    '/uploads',
    express.static(ensureUploadDir(), {
      maxAge: '30d',
      setHeaders: (res) => res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'"),
    }),
  );

  app.use('/api/auth', authRouter);
  // portalul clientilor: are autentificarea lui (link + PIN), separata de cea de administrare
  app.use('/api/portal', portalRouter);
  app.use('/api/clients', requireAuth, clientsRouter);
  app.use('/api/subscriptions', requireAuth, subscriptionsRouter);
  app.use('/api/billing', requireAuth, billingRouter);
  app.use('/api/calendar', requireAuth, calendarRouter);
  app.use('/api/worklogs', requireAuth, workLogsRouter);
  app.use('/api/tasks', requireAuth, tasksRouter);
  app.use('/api/hour-packages', requireAuth, hourPackagesRouter);
  app.use('/api/settings', requireAuth, settingsRouter);
  app.use('/api/dashboard', requireAuth, dashboardRouter);
  app.use('/api/monthly-sheet', requireAuth, monthlySheetRouter);
  app.use('/api/monthly-documents', requireAuth, monthlyDocumentsRouter);
  app.use('/api/monthly-discount', requireAuth, monthlyDiscountRouter);
  app.use('/api/monthly-approval', requireAuth, monthlyApprovalRouter);
  app.use('/api/month-report', requireAuth, monthReportRouter);
  app.use('/api/sites', requireAuth, sitesRouter);
  app.use('/api/preturi-cms', requireAuth, preturiCmsRouter);

  // In productie servim si build-ul de frontend din acelasi proces (un singur port de expus)
  const webDist = path.resolve(fileURLToPath(new URL('../../web/dist', import.meta.url)));
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
  }

  app.use(errorHandler);
  return app;
}
