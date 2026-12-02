/**
 * GET /api/public/preturi-cms (pentru andaxi.ro, fara cont) si ecranul de preturi
 * din CRM (GET/PUT /api/preturi-cms), pe o baza SQLite temporara facuta cu
 * `prisma db push`. Aplicatia e cea adevarata (app.ts), cu cors()-ul global si
 * CORS_ORIGINS setat, ca sa se vada ca ruta publica nu trimite niciodata
 * Access-Control-Allow-Credentials.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';

const dosar = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-preturi-public-'));
const url = `file:${path.join(dosar, 'test.db')}`;
const serverDir = fileURLToPath(new URL('../..', import.meta.url));

test('preturile pluginurilor: endpoint-ul public si ecranul din CRM', async (t) => {
  const push = spawnSync('npx', ['prisma', 'db', 'push', '--skip-generate'], {
    cwd: serverDir,
    env: { ...process.env, DATABASE_URL: url },
    encoding: 'utf8',
  });
  assert.equal(push.status, 0, push.stderr);

  process.env.DATABASE_URL = url;
  process.env.UPLOAD_DIR = path.join(dosar, 'uploads');
  process.env.LICENTA_CHEIE_PRIVATA = path.join(dosar, 'licenta', 'cheie-privata.pem');
  // o origine de administrare (cu cookie-uri), ca sa se vada ca andaxi.ro nu ajunge acolo
  process.env.CORS_ORIGINS = 'http://localhost:5173';
  delete process.env.PRETURI_ORIGINI;
  const { creeazaAplicatia } = await import('../app.js');
  const { limitaPreturi } = await import('../routes/public.js');
  const { signToken } = await import('../middleware/auth.js');
  const { prisma } = await import('../prisma.js');

  const server = creeazaAplicatia().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const port = (server.address() as AddressInfo).port;
  const baza = `http://127.0.0.1:${port}`;
  const admin = `Bearer ${signToken({ id: 'u1', email: 'owner@exemplu.ro', name: 'Owner' })}`;
  const logOriginal = console.log;
  console.log = () => undefined;

  const cere = async (metoda: string, cale: string, antete: Record<string, string> = {}, corp?: unknown) => {
    const r = await fetch(baza + cale, {
      method: metoda,
      headers: { ...(corp !== undefined ? { 'Content-Type': 'application/json' } : {}), ...antete },
      body: corp === undefined ? undefined : JSON.stringify(corp),
    });
    const text = await r.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* nu e JSON */
    }
    return { status: r.status, text, json, antete: r.headers };
  };
  const preturi = (antete: Record<string, string> = {}) => cere('GET', '/api/public/preturi-cms', antete);
  const ecran = (metoda = 'GET', corp?: unknown) => cere(metoda, '/api/preturi-cms', { Authorization: admin }, corp);

  try {
    await t.test('forma raspunsului: obiectul „preturi" + format + detalii, fara interne', async () => {
      const r = await preturi();
      assert.equal(r.status, 200, r.text);
      assert.equal(r.antete.get('content-type'), 'application/json; charset=utf-8');
      assert.equal(r.antete.get('cache-control'), 'public, max-age=300');
      assert.equal(r.antete.get('x-content-type-options'), 'nosniff');
      assert.deepEqual(Object.keys(r.json), ['format', 'moneda', 'fara_tva', 'baza_lunar', 'reduceri', 'pluginuri', 'actualizat_la', 'detalii']);
      assert.equal(r.json.format, 1);
      assert.equal(r.json.moneda, 'EUR');
      assert.equal(r.json.fara_tva, true);
      assert.equal(r.json.baza_lunar, 50);
      assert.deepEqual(r.json.reduceri, { lunar: 0, sase_luni: 5, anual: 10 });
      assert.equal(r.json.actualizat_la, null);
      assert.equal(r.json.pluginuri.migrare_wordpress, undefined);
      assert.equal(r.json.detalii.migrare_wordpress, undefined);
      assert.deepEqual(Object.keys(r.json.detalii), Object.keys(r.json.pluginuri));
      assert.deepEqual(r.json.detalii.catalog, { nume: 'Catalog produse', categorie: 'produse' });
      assert.deepEqual(r.json.detalii.automatizari, { nume: 'Automatizări newsletter', categorie: 'clienti' });
      assert.deepEqual(r.json.detalii.cadouri_checkout, { nume: 'Cadouri în Checkout', categorie: 'clienti' });
      assert.equal(r.json.pluginuri.cadouri_checkout, 8);
      // pluginul gratuit: pret 0, dar public si listat
      assert.equal(r.json.pluginuri.sertar_oferte, 0);
      assert.equal(r.json.pluginuri.fisiere_cloud, 15, 'cele facute pentru un client apar ca oricare altul');
      assert.equal(Object.values(r.json.pluginuri as Record<string, number>).reduce((a, b) => a + b, 0), 289);
      assert.ok(!r.text.includes('migrare_wordpress'));
    });

    await t.test('CORS: doar pentru andaxi.ro si www, niciodata cu credentials', async () => {
      for (const origine of ['https://andaxi.ro', 'https://www.andaxi.ro']) {
        const r = await preturi({ Origin: origine });
        assert.equal(r.status, 200);
        assert.equal(r.antete.get('access-control-allow-origin'), origine);
        assert.match(r.antete.get('vary') ?? '', /Origin/);
        assert.equal(r.antete.get('access-control-allow-credentials'), null);
      }
      // nici o origine straina, nici una de administrare, nici fara Origin, nici de pe acelasi host
      for (const antete of [
        { Origin: 'https://rau.example' }, { Origin: 'http://andaxi.ro' }, { Origin: 'https://andaxi.ro.rau.example' },
        { Origin: 'http://localhost:5173' }, { Origin: `http://127.0.0.1:${port}` }, {} as Record<string, string>,
      ]) {
        const r = await preturi(antete);
        assert.equal(r.status, 200);
        assert.equal(r.antete.get('access-control-allow-origin'), null, JSON.stringify(antete));
        assert.equal(r.antete.get('access-control-allow-credentials'), null, JSON.stringify(antete));
        assert.match(r.antete.get('vary') ?? '', /Origin/, 'si raspunsul fara antet variaza dupa Origin');
      }
      // andaxi.ro NU primeste nimic de la rutele de administrare
      const adminDinAndaxi = await cere('GET', '/api/preturi-cms', { Origin: 'https://andaxi.ro' });
      assert.equal(adminDinAndaxi.antete.get('access-control-allow-origin'), null);
      assert.equal(adminDinAndaxi.antete.get('access-control-allow-credentials'), null);
      assert.equal(adminDinAndaxi.status, 401);
    });

    await t.test('OPTIONS: 204, GET si 10 minute, doar pentru originile permise', async () => {
      const ok = await cere('OPTIONS', '/api/public/preturi-cms', { Origin: 'https://andaxi.ro', 'Access-Control-Request-Method': 'GET' });
      assert.equal(ok.status, 204);
      assert.equal(ok.antete.get('access-control-allow-origin'), 'https://andaxi.ro');
      assert.equal(ok.antete.get('access-control-allow-methods'), 'GET');
      assert.equal(ok.antete.get('access-control-max-age'), '600');
      assert.equal(ok.antete.get('access-control-allow-credentials'), null);

      const strain = await cere('OPTIONS', '/api/public/preturi-cms', { Origin: 'https://rau.example', 'Access-Control-Request-Method': 'GET' });
      assert.equal(strain.status, 204);
      assert.equal(strain.antete.get('access-control-allow-origin'), null);
      assert.equal(strain.antete.get('access-control-allow-methods'), null);
      assert.equal(strain.antete.get('access-control-allow-credentials'), null);

      assert.equal((await cere('POST', '/api/public/preturi-cms', { Origin: 'https://andaxi.ro' }, {})).status, 404, 'doar citire');
    });

    await t.test('ecranul din CRM: GET cere cont si arata preturile, categoriile si site-urile', async () => {
      assert.equal((await cere('GET', '/api/preturi-cms')).status, 401);
      const client = await prisma.client.create({ data: { name: 'Client Demo' } });
      const sub = await prisma.subscription.create({
        data: { clientId: client.id, label: 'Găzduire', amountEur: 2700, cycle: 'ANNUAL', startDate: '2026-03-01', nextDueDate: '2027-03-01' },
      });
      await prisma.cmsSite.create({
        data: {
          name: 'Site Demo', slug: 'site-demo', clientId: client.id, subscriptionId: sub.id,
          plugins: JSON.stringify({ catalog: 'pornit', magazin: 'pornit', blog: 'se_opreste', migrare_wordpress: 'pornit' }),
        },
      });
      await prisma.cmsSite.create({ data: { name: 'Gol', slug: 'gol' } });

      const r = await ecran();
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.bazaLunar, 50);
      assert.equal(r.json.bazaImplicita, 50);
      assert.deepEqual(r.json.reduceri, { sase_luni: 5, anual: 10 });
      assert.equal(r.json.actualizatLa, null);
      assert.deepEqual(r.json.categorii.map((c: { cheie: string }) => c.cheie), ['produse', 'plati', 'clienti', 'continut', 'analiza']);
      assert.equal(r.json.pluginuri.length, 32);
      assert.deepEqual(r.json.pluginuri.find((p: { cheie: string }) => p.cheie === 'manechin'), {
        cheie: 'manechin', nume: 'Manechin', categorie: 'produse', intern: false, client: true, bani: false,
        pret: 10, pretImplicit: 10, personalizat: false,
      });
      assert.deepEqual(r.json.pluginuri.find((p: { cheie: string }) => p.cheie === 'cadouri_checkout'), {
        cheie: 'cadouri_checkout', nume: 'Cadouri în Checkout', categorie: 'clienti', intern: false, client: false, bani: false,
        pret: 8, pretImplicit: 8, personalizat: false,
      });
      assert.equal(r.json.pluginuri.find((p: { cheie: string }) => p.cheie === 'migrare_wordpress').intern, true);
      // numarate ca pe CMS: 31 fara cel intern; „se oprește” nu e activ; cel intern nu se numara
      assert.equal(r.json.pluginuriTotal, 31);
      const [gol, demo] = r.json.siteuri;
      assert.deepEqual(gol, {
        id: gol.id, name: 'Gol', slug: 'gol', pluginuriActive: 0, pluginuriSeOpresc: 0, pornite: [], totalLista: 50, subscription: null,
      });
      assert.deepEqual(demo.pornite, ['catalog', 'magazin']);
      assert.equal(demo.pluginuriActive, 2);
      assert.equal(demo.pluginuriSeOpresc, 1);
      assert.equal(demo.totalLista, 120);
      assert.deepEqual(demo.subscription, { label: 'Găzduire', amountEur: 2700, cycle: 'ANNUAL', echivalentLunar: 225 });
    });

    await t.test('ecranul din CRM: PUT valideaza cheile, salveaza intr-o tranzactie, null = inapoi la implicit', async () => {
      let r = await ecran('PUT', { bazaLunar: 55, pluginuri: { nu_exista: 3 } });
      assert.equal(r.status, 400);
      r = await ecran('PUT', { bazaLunar: 55, pluginuri: { migrare_wordpress: 3 } });
      assert.equal(r.status, 400);
      assert.equal(r.json.error, 'Pluginurile interne nu au preț.');
      for (const rau of [{ bazaLunar: -1 }, { bazaLunar: 10_001 }, { bazaLunar: 5.5 }, { bazaLunar: 50, pluginuri: { blog: 2.5 } }, { bazaLunar: '50' }]) {
        assert.equal((await ecran('PUT', rau)).status, 400, JSON.stringify(rau));
      }
      assert.equal(await prisma.cmsPluginPrice.count(), 0, 'nimic salvat dupa refuzuri');
      assert.equal((await cere('PUT', '/api/preturi-cms', { Authorization: admin, 'Content-Type': 'text/plain' })).status, 415);

      r = await ecran('PUT', { bazaLunar: 55, pluginuri: { magazin: 70, blog: 0 } });
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.bazaLunar, 55);
      assert.match(r.json.actualizatLa, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      const magazin = r.json.pluginuri.find((p: { cheie: string }) => p.cheie === 'magazin');
      assert.deepEqual([magazin.pret, magazin.pretImplicit, magazin.personalizat], [70, 60, true]);
      assert.equal(r.json.siteuri[1].totalLista, 55 + 10 + 70);
      const rand = await prisma.cmsPluginPrice.findUniqueOrThrow({ where: { key: 'magazin' } });
      assert.equal(rand.updatedBy, 'Owner <owner@exemplu.ro>');

      const pub = await preturi();
      assert.equal(pub.json.baza_lunar, 55);
      assert.equal(pub.json.pluginuri.magazin, 70);
      assert.equal(pub.json.pluginuri.blog, 0, 'pretul 0 e tot un pret');
      assert.equal(pub.json.actualizat_la, r.json.actualizatLa);

      r = await ecran('PUT', { bazaLunar: 55, pluginuri: { magazin: null } });
      assert.equal(r.json.pluginuri.find((p: { cheie: string }) => p.cheie === 'magazin').pret, 60);
      assert.equal(r.json.pluginuri.find((p: { cheie: string }) => p.cheie === 'magazin').personalizat, false);
      assert.equal(await prisma.cmsPluginPrice.count(), 1, 'doar blog a ramas schimbat');
      assert.equal((await preturi()).json.pluginuri.magazin, 60);
    });

    await t.test('„Salvează setările" nu atinge preturile CMS', async () => {
      const setari = await cere('GET', '/api/settings', { Authorization: admin });
      assert.equal(setari.json.cmsBaseFeeEur, 55);
      const r = await cere('PUT', '/api/settings', { Authorization: admin }, { ...setari.json, cmsBaseFeeEur: 999, cmsPricesUpdatedAt: '' });
      assert.equal(r.status, 200, r.text);
      const dupa = await prisma.settings.findUniqueOrThrow({ where: { id: 'singleton' } });
      assert.equal(dupa.cmsBaseFeeEur, 55);
      assert.notEqual(dupa.cmsPricesUpdatedAt, '');
    });

    await t.test('limita: 120 de cereri in 10 minute de pe un IP', async () => {
      limitaPreturi.reset();
      for (let i = 0; i < 120; i++) assert.equal((await preturi()).status, 200, `cererea ${i + 1}`);
      const blocat = await preturi({ Origin: 'https://andaxi.ro' });
      assert.equal(blocat.status, 429);
      assert.ok(Number(blocat.antete.get('retry-after')) > 0);
      assert.equal(blocat.antete.get('access-control-allow-origin'), 'https://andaxi.ro', 'browserul poate citi si refuzul');
      assert.equal(blocat.antete.get('access-control-allow-credentials'), null);
      limitaPreturi.reset();
    });
  } finally {
    console.log = logOriginal;
    server.close();
    await prisma.$disconnect();
    fs.rmSync(dosar, { recursive: true, force: true });
  }
});
