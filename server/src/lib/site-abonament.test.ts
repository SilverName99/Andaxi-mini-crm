/**
 * GET /api/site/abonament si POST /api/site/cerere-plugin (cheia site-ului), plus
 * abonamentul ales pe site si campurile noi din Site-uri, pe o baza SQLite temporara
 * facuta cu `prisma db push` (ca la deploy). Aplicatia e cea adevarata (app.ts, cu
 * ordinea middleware-urilor din productie), pe un port liber; contul de administrare
 * intra cu un token semnat ca la login. Emailul nu pleaca (SMTP neconfigurat); ce ar
 * contine se verifica direct pe constructorul lui.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { caractere, cererePluginSchema, curataText, emailCerere, FINAL_EMAIL, type DateCerere } from './cereri-pluginuri.js';
import { escapeHtml } from './mailer.js';
import { addDays, ziLocala } from './dates.js';

/* --------------------------------------------------- emailul si corpul cererii */

test('escapeHtml scapa tot ce poate deschide HTML', () => {
  assert.equal(escapeHtml(`<a href="x" onclick='y'>&</a>`), '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
});

test('emailul cererii: fiecare valoare de pe site e scapata, fara linkuri, Reply-To doar cu email valid', () => {
  const date: DateCerere = {
    site: { name: 'Site <img src=x onerror=alert(1)>', domain: 'exemplu.ro' },
    plugin: { cheie: 'recenzii', nume: 'Recenzii produse' },
    tip: 'activare',
    pret: 5,
    lipsa: ['Magazin online'],
    cerutDe: { nume: '"><script>alert(1)</script>', email: 'admin@exemplu.ro' },
    mesaj: 'Vreau & repede\n<b>azi</b>',
  };
  const e = emailCerere(date);
  assert.equal(e.subject, 'Cerere plugin: Recenzii produse — Site <img src=x onerror=alert(1)>');
  assert.equal(e.replyTo, 'admin@exemplu.ro');
  assert.ok(!/<script|<img|<b>/i.test(e.html), 'nimic din cerere nu ajunge ca HTML');
  assert.match(e.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(e.html, /Vreau &amp; repede<br>&lt;b&gt;azi&lt;\/b&gt;/);
  assert.match(e.html, /Cererea e în CRM, la Task-uri\./);
  assert.ok(!/href=|https?:\/\//.test(e.html), 'niciun link');
  assert.ok(e.text.endsWith(`\n\n${FINAL_EMAIL}`));
  assert.match(e.text, /^Site: Site <img src=x onerror=alert\(1\)> \(exemplu\.ro\)\nPlugin: Recenzii produse \(recenzii\)\nCe vrea: să fie pornit\nPreț de listă: 5 €\/lună\nAre nevoie și de: Magazin online\nCerut de: "><script>alert\(1\)<\/script> <admin@exemplu\.ro>\nMesaj: Vreau & repede\n<b>azi<\/b>/);

  const pastrare = emailCerere({ ...date, tip: 'pastrare', pret: null, lipsa: [], cerutDe: { nume: 'Ana', email: null }, mesaj: '', site: { name: 'Linie\nnoua', domain: '' } });
  assert.equal(pastrare.subject, 'Păstrare plugin: Recenzii produse — Linie noua', 'subiectul ramane pe un rand');
  assert.equal(pastrare.replyTo, undefined);
  assert.match(pastrare.text, /Ce vrea: să nu fie oprit\nPreț de listă: nestabilit\nAre nevoie și de: —\nCerut de: Ana\nMesaj: —/);
  assert.match(pastrare.text, /^Site: Linie\nnoua\n/);
  assert.equal(emailCerere({ ...date, cerutDe: null }).replyTo, undefined);
});

test('corpul cererii: forma pluginului, tipul, lungimile, caracterele de control', () => {
  assert.equal(curataText('  a\r\nb\u0007\tc\u0000 '), 'a\nbc');
  const ok = cererePluginSchema.parse({ plugin: 'recenzii' });
  assert.deepEqual(ok, { plugin: 'recenzii', tip: 'activare', mesaj: '' });
  const cuTot = cererePluginSchema.parse({ plugin: 'a_1', tip: 'pastrare', mesaj: ' x\u0001 ', cerut_de: { nume: ' Ana\n Pop ', email: ' a@b.ro ' } });
  assert.deepEqual(cuTot, { plugin: 'a_1', tip: 'pastrare', mesaj: 'x', cerut_de: { nume: 'Ana Pop', email: 'a@b.ro' } });
  for (const rau of [
    {}, { plugin: '' }, { plugin: 'Magazin' }, { plugin: 'a-b' }, { plugin: 'x'.repeat(41) }, { plugin: 'blog', tip: 'altceva' },
    { plugin: 'blog', mesaj: 'x'.repeat(1001) }, { plugin: 'blog', cerut_de: { nume: 'x'.repeat(121) } },
    { plugin: 'blog', cerut_de: { email: 'x'.repeat(201) } }, { plugin: 'blog', mesaj: 5 },
  ]) {
    assert.equal(cererePluginSchema.safeParse(rau).success, false, JSON.stringify(rau).slice(0, 60));
  }
  assert.equal(cererePluginSchema.safeParse({ plugin: 'blog', mesaj: ` ${'x'.repeat(1000)}\u0007 ` }).success, true, 'lungimea dupa curatare');
  // lungimile in caractere, ca mb_substr din CMS: un emoji e un singur caracter
  assert.equal(caractere('a😀ș'), 3);
  const emoji = cererePluginSchema.safeParse({ plugin: 'blog', mesaj: '😀'.repeat(1000), cerut_de: { nume: '😀'.repeat(120), email: '' } });
  assert.equal(emoji.success, true, '1000 de emoji in mesaj si 120 in nume trec');
  assert.equal(cererePluginSchema.safeParse({ plugin: 'blog', mesaj: '😀'.repeat(1001) }).success, false);
  assert.equal(cererePluginSchema.safeParse({ plugin: 'blog', cerut_de: { nume: '😀'.repeat(121) } }).success, false);
});

/* ------------------------------------------------------- rutele, cap-coada */

const dosar = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-site-abonament-'));
const url = `file:${path.join(dosar, 'test.db')}`;
const serverDir = fileURLToPath(new URL('../..', import.meta.url));

test('abonamentul pe site, GET /api/site/abonament, POST /api/site/cerere-plugin', async (t) => {
  const push = spawnSync('npx', ['prisma', 'db', 'push', '--skip-generate'], {
    cwd: serverDir,
    env: { ...process.env, DATABASE_URL: url },
    encoding: 'utf8',
  });
  assert.equal(push.status, 0, push.stderr);

  // inainte de importul aplicatiei: prisma.ts, env.ts si uploads.ts citesc mediul la import
  process.env.DATABASE_URL = url;
  process.env.UPLOAD_DIR = path.join(dosar, 'uploads');
  process.env.LICENTA_CHEIE_PRIVATA = path.join(dosar, 'licenta', 'cheie-privata.pem');
  const { creeazaAplicatia } = await import('../app.js');
  const { limitaIp, limitaSite, limitaEsecuri, limitaAbonament, limitaCereriPlugin } = await import('../routes/site-api.js');
  const { signToken } = await import('../middleware/auth.js');
  const { signPortalSession, PORTAL_COOKIE } = await import('./portal.js');
  const { prisma } = await import('../prisma.js');

  const server = creeazaAplicatia().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const baza = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const admin = `Bearer ${signToken({ id: 'u1', email: 'owner@exemplu.ro', name: 'Owner' })}`;

  const jurnal: string[] = [];
  const logOriginal = console.log;
  console.log = (...args: unknown[]) => {
    jurnal.push(args.map(String).join(' '));
  };

  const cere = async (metoda: string, cale: string, corp?: unknown, antete: Record<string, string> = {}) => {
    const r = await fetch(baza + cale, {
      method: metoda,
      headers: {
        ...(corp !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(cale.startsWith('/api/site/') ? {} : { Authorization: admin }),
        ...antete,
      },
      body: corp === undefined ? undefined : typeof corp === 'string' ? corp : JSON.stringify(corp),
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
  const abonament = (cheie?: string) => cere('GET', '/api/site/abonament', undefined, cheie ? { Authorization: `Bearer ${cheie}` } : {});
  const cerePlugin = (cheie: string, corp: unknown, antete: Record<string, string> = {}) =>
    cere('POST', '/api/site/cerere-plugin', corp, { Authorization: `Bearer ${cheie}`, ...antete });
  const resetLimite = () => {
    for (const l of [limitaIp, limitaSite, limitaEsecuri, limitaAbonament, limitaCereriPlugin]) l.reset();
  };

  try {
    const clientA = await prisma.client.create({ data: { name: 'Client A', company: 'Firma Demo A' } });
    const clientB = await prisma.client.create({ data: { name: 'Client B', company: 'Firma Demo B' } });
    const sub = (clientId: string, label: string, amountEur: number, cycle: string, status: string) =>
      prisma.subscription.create({ data: { clientId, label, amountEur, cycle, status, startDate: '2026-03-01', nextDueDate: '2027-03-01' } });
    const anual = await sub(clientA.id, 'Găzduire și mentenanță', 2700, 'ANNUAL', 'ACTIVE');
    const sase = await sub(clientA.id, 'La 6 luni', 1425, 'SEMIANNUAL', 'PAUSED');
    const lunar = await sub(clientA.id, 'Lunar', 250, 'MONTHLY', 'CANCELLED');
    const alB = await sub(clientB.id, 'Al lui B', 100, 'MONTHLY', 'ACTIVE');

    let site: any;
    let cheie = '';

    await t.test('Site-uri: abonamentul ales trebuie sa fie al clientului site-ului', async () => {
      const strain = await cere('POST', '/api/sites', { name: 'Demo', slug: 'demo', clientId: clientA.id, subscriptionId: alB.id });
      assert.equal(strain.status, 400);
      assert.equal(strain.json.error, 'Abonamentul ales nu e al clientului site-ului.');
      const faraClient = await cere('POST', '/api/sites', { name: 'Demo', slug: 'demo', subscriptionId: anual.id });
      assert.equal(faraClient.status, 400);
      const inexistent = await cere('POST', '/api/sites', { name: 'Demo', slug: 'demo', clientId: clientA.id, subscriptionId: 'nu-exista' });
      assert.equal(inexistent.status, 400);

      const r = await cere('POST', '/api/sites', {
        name: 'Firma Demo', slug: 'firma-demo', domain: 'firma-demo.ro', clientId: clientA.id, subscriptionId: '',
        plugins: { catalog: 'pornit', blog: 'se_opreste' },
      });
      assert.equal(r.status, 201, r.text);
      site = r.json;
      assert.equal(site.subscriptionId, null);
      assert.equal(site.subscription, null);
      assert.equal(site.showPluginsPage, false, 'pagina „Pluginuri" e oprita implicit');
      assert.deepEqual(site.cereriPluginuri, []);
      assert.deepEqual(site.pretLista, {
        lunar: 60, sase_luni: { total: 342, echivalent: 57 }, anual: { total: 648, echivalent: 54 }, faraPret: [],
      });

      let p = await cere('PUT', `/api/sites/${site.id}`, { subscriptionId: alB.id });
      assert.equal(p.status, 400);
      p = await cere('PUT', `/api/sites/${site.id}`, { subscriptionId: anual.id });
      assert.equal(p.status, 200, p.text);
      assert.equal(p.json.subscriptionId, anual.id);
      assert.deepEqual(p.json.subscription, {
        id: anual.id, label: 'Găzduire și mentenanță', amountEur: 2700, cycle: 'ANNUAL', nextDueDate: '2027-03-01', status: 'ACTIVE',
      });
      p = await cere('PUT', `/api/sites/${site.id}`, { name: 'Firma Demo' });
      assert.equal(p.json.subscriptionId, anual.id, 'fara client si fara abonament in cerere: ramane');
    });

    await t.test('Site-uri: schimbarea clientului scoate abonamentul care nu mai e al lui', async () => {
      let p = await cere('PUT', `/api/sites/${site.id}`, { clientId: clientB.id });
      assert.equal(p.status, 200, p.text);
      assert.equal(p.json.subscriptionId, null);
      p = await cere('PUT', `/api/sites/${site.id}`, { clientId: clientB.id, subscriptionId: alB.id });
      assert.equal(p.json.subscriptionId, alB.id);
      p = await cere('PUT', `/api/sites/${site.id}`, { clientId: clientB.id });
      assert.equal(p.json.subscriptionId, alB.id, 'acelasi client: abonamentul ramane');
      p = await cere('PUT', `/api/sites/${site.id}`, { clientId: clientA.id, subscriptionId: alB.id });
      assert.equal(p.status, 400, 'clientul nou si abonamentul celui vechi');
      p = await cere('PUT', `/api/sites/${site.id}`, { clientId: '' });
      assert.equal(p.json.clientId, null);
      assert.equal(p.json.subscriptionId, null, 'fara client, fara abonament');
      p = await cere('PUT', `/api/sites/${site.id}`, { clientId: clientA.id, subscriptionId: '' });
      assert.equal(p.json.subscriptionId, null);
      assert.equal(p.json.clientId, clientA.id);
    });

    await t.test('cheia site-ului', async () => {
      const r = await cere('POST', `/api/sites/${site.id}/cheie-site`, {});
      assert.equal(r.status, 201, r.text);
      cheie = r.json.cheie;
    });

    await t.test('GET /api/site/abonament: fara cheie sau cu una gresita → 401', async () => {
      assert.equal((await abonament()).status, 401);
      assert.equal((await abonament('nu-are-forma')).status, 401);
      const [id, secret] = cheie.split('.');
      const gresita = await abonament(`${id}.${secret[0] === 'A' ? 'B' : 'A'}${secret.slice(1)}`);
      assert.equal(gresita.status, 401);
      assert.deepEqual(gresita.json, { error: 'Cheie lipsa sau gresita.' });
      resetLimite();
    });

    await t.test('GET /api/site/abonament: forma raspunsului, fara abonament ales, inainte de orice licenta', async () => {
      const r = await abonament(cheie);
      assert.equal(r.status, 200, r.text);
      assert.equal(r.antete.get('content-type'), 'application/json; charset=utf-8');
      assert.equal(r.antete.get('cache-control'), 'no-store');
      assert.equal(r.antete.get('x-content-type-options'), 'nosniff');
      assert.deepEqual(Object.keys(r.json), ['format', 'site', 'generat_la', 'preturi', 'abonament', 'contact_email', 'pagina_pluginuri']);
      assert.equal(r.json.pagina_pluginuri, false, 'comutatorul paginii „Pluginuri", oprit implicit');
      assert.equal(r.json.format, 1);
      assert.equal(r.json.site, 'firma-demo');
      assert.match(r.json.generat_la, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      assert.deepEqual(Object.keys(r.json.preturi), ['moneda', 'fara_tva', 'baza_lunar', 'reduceri', 'pluginuri', 'actualizat_la']);
      assert.equal(r.json.preturi.baza_lunar, 50);
      assert.deepEqual(r.json.preturi.reduceri, { lunar: 0, sase_luni: 5, anual: 10 });
      assert.equal(r.json.preturi.pluginuri.magazin, 60);
      assert.equal(r.json.preturi.pluginuri.migrare_wordpress, undefined, 'internele niciodata');
      assert.equal(Object.keys(r.json.preturi.pluginuri).length, 31);
      assert.equal(r.json.preturi.pluginuri.cadouri_checkout, 8);
      assert.equal(r.json.preturi.actualizat_la, null);
      assert.equal(r.json.abonament, null);
      assert.equal(r.json.contact_email, null);
      assert.equal(await prisma.cmsLicense.count({ where: { siteId: site.id } }), 0, 'merge si fara licenta');
    });

    await t.test('GET /api/site/abonament: abonamentul ales, perioada si starea', async () => {
      await prisma.settings.update({ where: { id: 'singleton' }, data: { companyEmail: 'contact@exemplu.ro' } });
      await cere('PUT', `/api/sites/${site.id}`, { subscriptionId: anual.id });
      let r = await abonament(cheie);
      assert.equal(r.json.contact_email, 'contact@exemplu.ro');
      assert.deepEqual(r.json.abonament, {
        denumire: 'Găzduire și mentenanță', valoare: 2700, perioada: 'anual', luni: 12, echivalent_lunar: 225,
        urmatoarea_plata: '2027-03-01', stare: 'activ',
      });

      await cere('PUT', `/api/sites/${site.id}`, { subscriptionId: sase.id });
      r = await abonament(cheie);
      assert.deepEqual(
        { perioada: r.json.abonament.perioada, luni: r.json.abonament.luni, echivalent: r.json.abonament.echivalent_lunar, stare: r.json.abonament.stare },
        { perioada: 'sase_luni', luni: 6, echivalent: 237.5, stare: 'suspendat' },
      );

      await cere('PUT', `/api/sites/${site.id}`, { subscriptionId: lunar.id });
      r = await abonament(cheie);
      assert.deepEqual(
        { perioada: r.json.abonament.perioada, luni: r.json.abonament.luni, valoare: r.json.abonament.valoare, stare: r.json.abonament.stare },
        { perioada: 'lunar', luni: 1, valoare: 250, stare: 'anulat' },
      );

      // o denumire lunga sau doar cu spatii: CMS-ul ar respinge tot raspunsul (si preturile);
      // site-ul primeste cel mult 200 de caractere, fara spatii la capete
      await prisma.subscription.update({ where: { id: lunar.id }, data: { label: `  ${'Ă'.repeat(150)}${'😀'.repeat(100)}  ` } });
      r = await abonament(cheie);
      assert.equal(Array.from(r.json.abonament.denumire).length, 200);
      assert.equal(r.json.abonament.denumire, `${'Ă'.repeat(150)}${'😀'.repeat(50)}`);
      await prisma.subscription.update({ where: { id: lunar.id }, data: { label: '   ' } });
      r = await abonament(cheie);
      assert.equal(r.json.abonament.denumire, 'Abonament');
      await prisma.subscription.update({ where: { id: lunar.id }, data: { label: 'Lunar' } });

      // abonamentul trecut intre timp la alt client: site-ul nu-l mai primeste
      await prisma.subscription.update({ where: { id: lunar.id }, data: { clientId: clientB.id } });
      r = await abonament(cheie);
      assert.equal(r.status, 200);
      assert.equal(r.json.abonament, null);
      assert.equal((await cere('GET', `/api/sites/${site.id}`)).json.subscription, null, 'nici in CRM nu se arata');
      await prisma.subscription.update({ where: { id: lunar.id }, data: { clientId: clientA.id } });
      await cere('PUT', `/api/sites/${site.id}`, { subscriptionId: anual.id });
    });

    await t.test('comutatorul paginii „Pluginuri": PUT showPluginsPage, pagina_pluginuri la GET /api/site/abonament', async () => {
      resetLimite();
      const licenteInainte = await prisma.cmsLicense.count({ where: { siteId: site.id } });
      let p = await cere('PUT', `/api/sites/${site.id}`, { showPluginsPage: true });
      assert.equal(p.status, 200, p.text);
      assert.equal(p.json.showPluginsPage, true);
      assert.equal(p.json.licentaNoua, null, 'comutatorul nu emite licenta');
      let r = await abonament(cheie);
      assert.equal(r.status, 200);
      assert.equal(r.json.pagina_pluginuri, true);
      assert.equal(r.json.format, 1, 'tot formatul 1: un CMS vechi lasa campul deoparte');
      assert.deepEqual(r.json.abonament?.denumire, 'Găzduire și mentenanță', 'restul raspunsului neschimbat');

      p = await cere('PUT', `/api/sites/${site.id}`, { name: 'Firma Demo', notes: 'nota' });
      assert.equal(p.json.showPluginsPage, true, 'o salvare fara camp il lasa cum era');
      assert.equal((await cere('GET', `/api/sites/${site.id}`)).json.showPluginsPage, true);
      assert.equal((await cere('GET', '/api/sites')).json.find((s: { id: string }) => s.id === site.id)?.showPluginsPage, true);

      for (const rau of ['da', 1, null]) {
        const g = await cere('PUT', `/api/sites/${site.id}`, { showPluginsPage: rau });
        assert.equal(g.status, 400, `showPluginsPage: ${JSON.stringify(rau)}`);
      }
      assert.equal((await abonament(cheie)).json.pagina_pluginuri, true, 'o valoare respinsa nu schimba nimic');

      p = await cere('PUT', `/api/sites/${site.id}`, { showPluginsPage: false });
      assert.equal(p.json.showPluginsPage, false);
      r = await abonament(cheie);
      assert.equal(r.json.pagina_pluginuri, false);
      assert.equal(await prisma.cmsLicense.count({ where: { siteId: site.id } }), licenteInainte, 'nicio licenta noua');

      const nou = await cere('POST', '/api/sites', { name: 'Zeta Demo', slug: 'zeta-demo', showPluginsPage: true });
      assert.equal(nou.status, 201, nou.text);
      assert.equal(nou.json.showPluginsPage, true, 'se poate porni si la creare');
      assert.ok(jurnal.some((l) => l.startsWith('[abonament] preluare firma-demo')), 'preluarea se scrie in jurnal');
      resetLimite();
    });

    await t.test('GET /api/site/abonament: limita pe site (30 in 10 minute), separata de cea a licentei', async () => {
      resetLimite();
      for (let i = 0; i < 30; i++) assert.equal((await abonament(cheie)).status, 200, `cererea ${i + 1}`);
      const blocat = await abonament(cheie);
      assert.equal(blocat.status, 429);
      assert.ok(Number(blocat.antete.get('retry-after')) > 0);
      assert.equal(blocat.antete.get('cache-control'), 'no-store');
      const licenta = await cere('GET', '/api/site/licenta', undefined, { Authorization: `Bearer ${cheie}` });
      assert.equal(licenta.status, 404, 'licenta are fereastra ei: 404 (nicio licenta), nu 429');
      resetLimite();
    });

    await t.test('limitele comune: cheile gresite si IP-ul se numara pe toate endpoint-urile', async () => {
      resetLimite();
      for (let i = 0; i < 10; i++) assert.equal((await abonament('gresita')).status, 401);
      assert.equal((await cere('GET', '/api/site/licenta', undefined, { Authorization: 'Bearer gresita' })).status, 429);
      assert.equal((await cerePlugin(`${site.id}.${'A'.repeat(43)}`, { plugin: 'blog' })).status, 429);
      assert.equal((await abonament(cheie)).status, 200, 'cheia buna trece');

      resetLimite();
      for (let i = 0; i < 300; i++) await cere('GET', i % 2 ? '/api/site/licenta' : '/api/site/abonament');
      const r = await cerePlugin(cheie, { plugin: 'blog' });
      assert.equal(r.status, 429, 'a 301-a cerere de pe IP, chiar cu cheia buna');
      assert.ok(Number(r.antete.get('retry-after')) > 0);
      resetLimite();
    });

    await t.test('POST /api/site/cerere-plugin: 401, 415, 413, 400', async () => {
      resetLimite();
      assert.equal((await cere('POST', '/api/site/cerere-plugin', { plugin: 'blog' })).status, 401);

      const text = await cerePlugin(cheie, 'plugin=blog', { 'Content-Type': 'application/x-www-form-urlencoded' });
      assert.equal(text.status, 415);
      assert.deepEqual(text.json, { error: 'Cererea trebuie trimisa ca JSON.' });
      assert.equal((await cerePlugin(cheie, 'x', { 'Content-Type': 'text/plain' })).status, 415);

      const mare = await cerePlugin(cheie, { plugin: 'blog', mesaj: 'x'.repeat(9000) });
      assert.equal(mare.status, 413);

      for (const rau of ['{"plugin":', '"blog"', { plugin: 'Blog' }, { plugin: 'blog', tip: 'oprire' }, { plugin: 'blog', mesaj: 'x'.repeat(1001) }, []]) {
        const r = await cerePlugin(cheie, rau);
        assert.equal(r.status, 400, JSON.stringify(rau));
        assert.deepEqual(r.json, { error: 'Cerere invalida.' });
      }
      resetLimite();
      for (const plugin of ['nu_exista', 'migrare_wordpress']) {
        const r = await cerePlugin(cheie, { plugin });
        assert.equal(r.status, 400, plugin);
        assert.deepEqual(r.json, { error: 'Plugin necunoscut.' });
      }
      assert.equal(await prisma.task.count(), 0, 'niciun task din cererile refuzate');
      resetLimite();
    });

    await t.test('POST /api/site/cerere-plugin: pluginul deja pornit → deja_activ', async () => {
      resetLimite();
      const r = await cerePlugin(cheie, { plugin: 'catalog' });
      assert.equal(r.status, 200);
      assert.deepEqual(r.json, { stare: 'deja_activ' });
      assert.equal(r.antete.get('cache-control'), 'no-store');
      assert.equal(await prisma.task.count(), 0);
    });

    let taskId = '';
    await t.test('POST /api/site/cerere-plugin: 201 face task-ul (doar pentru tine), apoi deja_cerut', async () => {
      resetLimite();
      const r = await cerePlugin(cheie, {
        plugin: 'link_plata',
        mesaj: 'Vrem\r\nplata cu link\u0007',
        cerut_de: { nume: 'Ana Pop', email: 'ana@exemplu.ro' },
      });
      assert.equal(r.status, 201, r.text);
      assert.deepEqual(r.json, { stare: 'trimisa', cerut_la: ziLocala() });

      const task = await prisma.task.findFirstOrThrow({ where: { pluginKey: 'link_plata' } });
      taskId = task.id;
      assert.equal(task.clientId, clientA.id);
      assert.equal(task.cmsSiteId, site.id);
      assert.equal(task.pluginAction, 'activare');
      assert.equal(task.title, 'Cerere plugin: Link de plată pentru diferențe (Firma Demo)');
      assert.equal(
        task.details,
        [
          'Site: Firma Demo (firma-demo.ro)',
          'Plugin: Link de plată pentru diferențe (link_plata)',
          'Ce vrea: să fie pornit',
          'Preț de listă: 5 €/lună',
          'Are nevoie și de: Magazin online, unul dintre Plată cu cardul – EuPlătesc / Plată Banca Transilvania / Plată cu cardul – Stripe',
          'Cerut de: Ana Pop <ana@exemplu.ro>',
          'Mesaj: Vrem\nplata cu link',
        ].join('\n'),
      );
      assert.equal(task.priority, 'MEDIUM');
      assert.equal(task.dueDate, addDays(ziLocala(), 2));
      assert.equal(task.done, false);
      assert.equal(task.fromPortal, false);
      assert.equal(task.sharedWithClient, false);

      // nu se vede in portalul clientului
      const portal = await prisma.clientPortal.create({ data: { clientId: clientA.id, token: 'token-demo-1234567890' } });
      const me = await cere('GET', '/api/portal/me', undefined, {
        Cookie: `${PORTAL_COOKIE}=${signPortalSession({ portalId: portal.id, clientId: clientA.id })}`,
      });
      assert.equal(me.status, 200, me.text);
      assert.deepEqual(me.json.requests, [], 'nicio cerere in portal');

      // a doua oara: deja cerut, fara task nou
      const iar = await cerePlugin(cheie, { plugin: 'link_plata', tip: 'pastrare' });
      assert.equal(iar.status, 200);
      assert.deepEqual(iar.json, { stare: 'deja_cerut', cerut_la: ziLocala(task.createdAt) });
      assert.equal(await prisma.task.count(), 1);

      // in Task-uri (cu bulina) si pe site
      const tasks = (await cere('GET', '/api/tasks?done=false')).json;
      assert.equal(tasks[0].pluginKey, 'link_plata');
      const dto = (await cere('GET', `/api/sites/${site.id}`)).json;
      assert.deepEqual(dto.cereriPluginuri, [{ taskId: task.id, plugin: 'link_plata', tip: 'activare', cerutLa: ziLocala(task.createdAt) }]);
    });

    await t.test('POST /api/site/cerere-plugin: pastrare, email nevalid ignorat, doua apasari deodata', async () => {
      resetLimite();
      const r = await cerePlugin(cheie, { plugin: 'blog', tip: 'pastrare', cerut_de: { nume: '', email: 'nu e email' } });
      assert.equal(r.status, 201, r.text);
      const task = await prisma.task.findFirstOrThrow({ where: { pluginKey: 'blog' } });
      assert.equal(task.title, 'Păstrare plugin: Blog (Firma Demo)');
      assert.equal(task.pluginAction, 'pastrare');
      assert.match(task.details, /Ce vrea: să nu fie oprit\nPreț de listă: 5 €\/lună\nAre nevoie și de: —\nCerut de: —\nMesaj: —$/);

      const [a, b] = await Promise.all([cerePlugin(cheie, { plugin: 'cupoane' }), cerePlugin(cheie, { plugin: 'cupoane' })]);
      assert.deepEqual([a.json.stare, b.json.stare].sort(), ['deja_cerut', 'trimisa']);
      assert.equal(await prisma.task.count({ where: { pluginKey: 'cupoane' } }), 1);

      const dto = (await cere('GET', `/api/sites/${site.id}`)).json;
      assert.deepEqual(dto.cereriPluginuri.map((c: { plugin: string; tip: string }) => `${c.plugin}:${c.tip}`), [
        'link_plata:activare', 'blog:pastrare', 'cupoane:activare',
      ]);
    });

    await t.test('POST /api/site/cerere-plugin: un task finalizat nu mai e „deja cerut"', async () => {
      resetLimite();
      await cere('PUT', `/api/tasks/${taskId}`, { done: true });
      const r = await cerePlugin(cheie, { plugin: 'link_plata' });
      assert.equal(r.status, 201, r.text);
      assert.equal(await prisma.task.count({ where: { pluginKey: 'link_plata' } }), 2);
    });

    await t.test('POST /api/site/cerere-plugin: cel mult 5 cereri noi in 24 de ore, numarate in baza', async () => {
      resetLimite();
      // pana acum: link_plata (de doua ori), blog, cupoane = 4
      assert.equal((await cerePlugin(cheie, { plugin: 'fidelitate' })).status, 201);
      const r = await cerePlugin(cheie, { plugin: 'chat_live' });
      assert.equal(r.status, 429);
      assert.deepEqual(r.json, { error: 'Prea multe cereri azi. Incearca maine.' });
      assert.equal(r.antete.get('retry-after'), '3600');
      assert.equal((await cerePlugin(cheie, { plugin: 'blog' })).json.stare, 'deja_cerut', 'ce e deja cerut raspunde tot asa');
      assert.equal(await prisma.task.count(), 5);
      // cererile mai vechi de 24 de ore nu mai conteaza
      await prisma.task.updateMany({ data: { createdAt: new Date(Date.now() - 25 * 3_600_000) } });
      assert.equal((await cerePlugin(cheie, { plugin: 'chat_live' })).status, 201);
    });

    await t.test('POST /api/site/cerere-plugin: limita pe site, 10 in 60 de minute', async () => {
      resetLimite();
      for (let i = 0; i < 10; i++) assert.equal((await cerePlugin(cheie, { plugin: 'catalog' })).status, 200);
      const blocat = await cerePlugin(cheie, { plugin: 'catalog' });
      assert.equal(blocat.status, 429);
      assert.ok(Number(blocat.antete.get('retry-after')) > 60);
      assert.equal((await abonament(cheie)).status, 200, 'abonamentul are fereastra lui');
      resetLimite();
    });

    await t.test('Site-uri: pretul de lista al pluginurilor pornite', async () => {
      const r = await cere('PUT', `/api/sites/${site.id}`, { plugins: { catalog: 'pornit', magazin: 'pornit', blog: 'se_opreste', migrare_wordpress: 'pornit' } });
      assert.equal(r.status, 200, r.text);
      assert.deepEqual(r.json.pretLista, {
        lunar: 120, sase_luni: { total: 684, echivalent: 114 }, anual: { total: 1296, echivalent: 108 }, faraPret: [],
      });
      const lista = (await cere('GET', '/api/sites')).json;
      assert.equal(lista[0].pretLista.lunar, 120);
      assert.equal(lista[0].subscription.label, 'Găzduire și mentenanță');
    });

    await t.test('jurnalul are fiecare cerere, dar niciodata cheia', () => {
      const tot = jurnal.join('\n');
      assert.match(tot, /\[abonament\] preluare firma-demo de la 127\.0\.0\.1/);
      assert.match(tot, /\[abonament\] preluare refuzata \(cheie gresita\) de la 127\.0\.0\.1/);
      assert.match(tot, /\[cereri\] firma-demo cere link_plata \(activare\) de la 127\.0\.0\.1/);
      assert.match(tot, /\[cereri\] firma-demo cere blog \(pastrare\) de la 127\.0\.0\.1/);
      assert.ok(!tot.includes(cheie.split('.')[1]), 'cheia nu e in jurnal');
    });
  } finally {
    console.log = logOriginal;
    server.close();
    await prisma.$disconnect();
    fs.rmSync(dosar, { recursive: true, force: true });
  }
});
