/**
 * Preturile pluginurilor CMS (preturi-cms.ts), fara baza de date: preturile
 * implicite fata de catalog, setul de referinta (21 de pluginuri + baza = 250 €/luna),
 * regula R de rotunjire, ce iese in obiectul „preturi" (fara interne, fara cele
 * fara pret), categoriile de rezerva si generatorul catalogului (PHP, sarit fara php).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { catalogCms, type PluginCms } from './catalog-cms.js';
import {
  BAZA_IMPLICITA, CATEGORIE_IMPLICITA, CATEGORII_IMPLICITE, PRETURI_IMPLICITE, categoriePlugin, categoriiCatalog,
  numaraPluginuri, obiectPreturi, perioada, pluginuriDePlata, preturiEfective, pretListaSite, stariDinJson, totalLista,
  type StarePreturi,
} from './preturi-cms.js';

const catalog = catalogCms();

function stare(suprascrieri: Record<string, number> = {}, pluginuri: PluginCms[] = catalog.pluginuri, baza = BAZA_IMPLICITA): StarePreturi {
  return {
    baza,
    reduceri: { lunar: 0, sase_luni: 5, anual: 10 },
    actualizatLa: null,
    preturi: preturiEfective(suprascrieri, pluginuri),
    suprascrise: new Set(Object.keys(suprascrieri)),
    pluginuri,
  };
}

/** Setul de referinta: un site cu 21 de pluginuri pornite, calibrat la 250 €/luna */
const SETUL_DE_REFERINTA = [
  'catalog', 'magazin', 'plata_stripe', 'plata_euplatesc', 'plata_bt', 'link_plata', 'erp', 'precomenzi', 'oferte_bbd',
  'produse_promo', 'livrare_fan', 'cupoane', 'fidelitate', 'recenzii', 'newsletter', 'blog', 'chat_live',
  'conturi_clienti', 'manechin', 'acorduri_gdpr', 'statistici',
];

test('fiecare plugin din catalog are un pret implicit; cel intern are 0 si nu apare niciodata in afara', () => {
  for (const p of catalog.pluginuri) {
    assert.equal(typeof PRETURI_IMPLICITE[p.cheie], 'number', `${p.cheie} n-are pret implicit`);
    assert.ok(Number.isInteger(PRETURI_IMPLICITE[p.cheie]) && PRETURI_IMPLICITE[p.cheie] >= 0);
  }
  const interne = catalog.pluginuri.filter((p) => p.intern);
  assert.deepEqual(interne.map((p) => p.cheie), ['migrare_wordpress']);
  assert.equal(PRETURI_IMPLICITE.migrare_wordpress, 0);
  assert.deepEqual(Object.keys(PRETURI_IMPLICITE).sort(), catalog.pluginuri.map((p) => p.cheie).sort(), 'aceleasi chei ca in catalog');

  const publice = obiectPreturi(stare());
  assert.equal(publice.pluginuri.migrare_wordpress, undefined);
  assert.deepEqual(Object.keys(publice.pluginuri), catalog.pluginuri.filter((p) => !p.intern).map((p) => p.cheie));
  // nici cu un pret pus de mana un plugin intern nu iese
  assert.equal(obiectPreturi(stare({ migrare_wordpress: 30 })).pluginuri.migrare_wordpress, undefined);
  // cele facute pentru un client se arata ca oricare altul
  for (const k of ['fisiere_cloud', 'concurenta', 'manechin', 'acorduri_gdpr']) assert.equal(typeof publice.pluginuri[k], 'number', k);
});

test('setul de referinta: 21 de pluginuri = 200 €, plus baza 50 = 250 €/luna; 6 luni 1.425 €, anual 2.700 €', () => {
  assert.equal(SETUL_DE_REFERINTA.length, 21);
  const s = stare();
  assert.equal(SETUL_DE_REFERINTA.reduce((suma, k) => suma + (s.preturi.get(k) as number), 0), 200);
  assert.equal(totalLista(SETUL_DE_REFERINTA, s), 250);
  assert.deepEqual(perioada(250, 'sase_luni', s.reduceri), { total: 1425, echivalent: 237.5 });
  assert.deepEqual(perioada(250, 'anual', s.reduceri), { total: 2700, echivalent: 225 });

  const stari = Object.fromEntries([...SETUL_DE_REFERINTA, 'pachete_produse'].map((k) => [k, 'pornit']));
  stari.pachete_produse = 'se_opreste';
  stari.migrare_wordpress = 'pornit';
  assert.deepEqual(pretListaSite(stari, s), {
    lunar: 250,
    sase_luni: { total: 1425, echivalent: 237.5 },
    anual: { total: 2700, echivalent: 225 },
    faraPret: [],
  });
  // toate pluginurile publice: 50 + 289
  assert.equal(totalLista(catalog.pluginuri.map((p) => p.cheie), s), 339);
  assert.equal(totalLista([], s), 50, 'un site fara pluginuri plateste doar baza');
});

test('regula R: exemplele din contract si rotunjirea la cent', () => {
  const r = { sase_luni: 5, anual: 10 };
  assert.deepEqual(perioada(250, 'lunar', r), { total: 250, echivalent: 250 });
  assert.deepEqual(perioada(250, 'sase_luni', r), { total: 1425, echivalent: 237.5 });
  assert.deepEqual(perioada(250, 'anual', r), { total: 2700, echivalent: 225 });
  assert.deepEqual(perioada(5, 'sase_luni', r), { total: 28.5, echivalent: 4.75 });
  assert.deepEqual(perioada(5, 'anual', r), { total: 54, echivalent: 4.5 });
  assert.deepEqual(perioada(8, 'sase_luni', r), { total: 45.6, echivalent: 7.6 });
  assert.deepEqual(perioada(3, 'anual', r), { total: 32.4, echivalent: 2.7 });
  // reduceri cu zecimale (din 0,5 in 0,5) si echivalent rotunjit la cent, in sus de la jumatate
  assert.deepEqual(perioada(7, 'sase_luni', { sase_luni: 7.5, anual: 0 }), { total: 38.85, echivalent: 6.48 });
  assert.deepEqual(perioada(1, 'anual', { sase_luni: 0, anual: 12.5 }), { total: 10.5, echivalent: 0.88 });
  assert.deepEqual(perioada(0, 'anual', r), { total: 0, echivalent: 0 });
});

test('un pret schimbat ia locul celui implicit; un plugin fara pret nu apare in afara si face totalul null', () => {
  const schimbat = stare({ blog: 7 });
  assert.equal(schimbat.preturi.get('blog'), 7);
  assert.equal(obiectPreturi(schimbat).pluginuri.blog, 7);
  assert.equal(preturiEfective({ nu_e_in_catalog: 3 }).has('nu_e_in_catalog'), false, 'cheile din afara catalogului se ignora');

  // un plugin nou in catalog, fara pret implicit si fara pret pus: fara pret
  const nou: PluginCms = {
    cheie: 'plugin_nou', nume: 'Plugin nou', descriere: '', necesita: [], bani: false, intern: false, client: false, portat: true,
  };
  const cuNou = stare({}, [...catalog.pluginuri, nou]);
  assert.equal(cuNou.preturi.get('plugin_nou'), null);
  assert.equal('plugin_nou' in obiectPreturi(cuNou).pluginuri, false);
  assert.equal(totalLista(['blog', 'plugin_nou'], cuNou), null);
  assert.deepEqual(pretListaSite({ blog: 'pornit', plugin_nou: 'pornit' }, cuNou).faraPret, ['plugin_nou']);
  assert.equal(pretListaSite({ blog: 'pornit', plugin_nou: 'pornit' }, cuNou).lunar, 55, 'suma doar din cele cu pret');
  // cu un pret pus, apare
  assert.equal(obiectPreturi(stare({ plugin_nou: 12 }, [...catalog.pluginuri, nou])).pluginuri.plugin_nou, 12);
});

test('obiectul „preturi": exact campurile din contract', () => {
  const o = obiectPreturi({ ...stare({}, catalog.pluginuri, 60), actualizatLa: '2026-11-30T09:00:00Z' });
  assert.deepEqual(Object.keys(o), ['moneda', 'fara_tva', 'baza_lunar', 'reduceri', 'pluginuri', 'actualizat_la']);
  assert.equal(o.moneda, 'EUR');
  assert.equal(o.fara_tva, true);
  assert.equal(o.baza_lunar, 60);
  assert.deepEqual(o.reduceri, { lunar: 0, sase_luni: 5, anual: 10 });
  assert.equal(o.actualizat_la, '2026-11-30T09:00:00Z');
  assert.equal(o.pluginuri.magazin, 60);
  assert.equal(o.pluginuri.automatizari, 8);
  assert.equal(obiectPreturi(stare()).actualizat_la, null);
});

test('categoriile: din catalog daca le are, altfel harta de rezerva', () => {
  for (const p of catalog.pluginuri) {
    const c = categoriePlugin(p);
    assert.ok(c && CATEGORII_IMPLICITE.some((k) => k.cheie === c), `${p.cheie} fara categorie`);
  }
  assert.deepEqual(Object.keys(CATEGORIE_IMPLICITA).sort(), catalog.pluginuri.map((p) => p.cheie).sort());
  assert.equal(categoriePlugin({ cheie: 'magazin' }), 'produse');
  assert.equal(categoriePlugin({ cheie: 'magazin', categorie: 'plati' }), 'plati', 'catalogul are intaietate');
  assert.equal(categoriePlugin({ cheie: 'plugin_nou', categorie: null }), null);
  assert.deepEqual(categoriiCatalog({}).map((c) => c.cheie), ['produse', 'plati', 'clienti', 'continut', 'analiza']);
  assert.deepEqual(categoriiCatalog({ categorii: [] }).map((c) => c.nume)[1], 'Plăți și livrare');
  assert.deepEqual(categoriiCatalog({ categorii: [{ cheie: 'x', nume: 'X' }] }), [{ cheie: 'x', nume: 'X' }]);
});

test('pluginurile de plata ale unui site: doar cele pornite, din catalog, care nu sunt interne', () => {
  const s = stare();
  assert.deepEqual(
    pluginuriDePlata({ blog: 'pornit', magazin: 'se_opreste', catalog: 'oprit', migrare_wordpress: 'pornit', disparut: 'pornit' }, s),
    ['blog'],
  );
  assert.deepEqual(stariDinJson('{"blog":"pornit"}'), { blog: 'pornit' });
  assert.deepEqual(stariDinJson('nu e json'), {});
  assert.deepEqual(stariDinJson('[1,2]'), {});
});

test('numaratoarea ca pe CMS: doar „pornit” e activ, „se oprește” separat, fara cele interne in total', () => {
  const catalog = catalogCms().pluginuri;
  // site-ul din raport: 21 pornite + campanii se_opreste + cel intern pornit -> pe CMS „21 active din 30”
  const referinta = [
    'catalog', 'magazin', 'plata_stripe', 'plata_euplatesc', 'plata_bt', 'link_plata', 'erp', 'precomenzi', 'oferte_bbd',
    'produse_promo', 'livrare_fan', 'cupoane', 'fidelitate', 'recenzii', 'newsletter', 'blog', 'chat_live',
    'conturi_clienti', 'manechin', 'acorduri_gdpr', 'statistici',
  ];
  const stari: Record<string, string> = Object.fromEntries(referinta.map((k) => [k, 'pornit']));
  stari.campanii = 'se_opreste';
  stari.migrare_wordpress = 'pornit';
  stari.disparut = 'pornit';
  assert.equal(catalog.length, 31);
  assert.deepEqual(numaraPluginuri(stari, catalog), { active: 21, seOpresc: 1, total: 30 });
  assert.deepEqual(numaraPluginuri({}, catalog), { active: 0, seOpresc: 0, total: 30 });
  // un plugin marcat neportat nu apare pe pagina CMS-ului, deci nici aici
  const cuNeportat = [...catalog, { cheie: 'nou', intern: false, portat: false }];
  assert.deepEqual(numaraPluginuri({ nou: 'pornit' }, cuNeportat), { active: 0, seOpresc: 0, total: 30 });
});

/* ------------------------------------------------- generatorul catalogului */

const php = spawnSync('php', ['-v'], { encoding: 'utf8' });
const faraPhp = php.status !== 0 ? 'fara php' : false;
const SCRIPT = fileURLToPath(new URL('../../scripts/catalog-cms.php', import.meta.url));

test('catalog-cms.php exporta categoria, textele pentru client si lista categoriilor', { skip: faraPhp }, () => {
  const dosar = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-catalog-'));
  try {
    fs.mkdirSync(path.join(dosar, 'config'));
    fs.writeFileSync(
      path.join(dosar, 'config', 'plugins.php'),
      `<?php
return [
    'categorii' => ['produse' => 'Produse și vânzare', 'plati' => 'Plăți și livrare'],
    'pluginuri' => [
        'catalog' => ['nume' => 'Catalog', 'categorie' => 'produse', 'scurt' => 'Produsele tale pe site.',
            'ce_poti_face' => ['Adaugi produse.', 'Le așezi pe categorii.', 'Vizitatorii caută.']],
        'vechi' => ['nume' => 'Vechi', 'necesita' => ['catalog']],
        'intern' => ['nume' => 'Intern', 'intern' => true, 'categorie' => 'produse', 'scurt' => '', 'ce_poti_face' => []],
    ],
];
`,
    );
    const r = spawnSync('php', [SCRIPT, dosar], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const c = JSON.parse(r.stdout);
    assert.deepEqual(c.categorii, [
      { cheie: 'produse', nume: 'Produse și vânzare' },
      { cheie: 'plati', nume: 'Plăți și livrare' },
    ]);
    const [catalogNou, vechi, intern] = c.pluginuri;
    assert.equal(catalogNou.categorie, 'produse');
    assert.equal(catalogNou.scurt, 'Produsele tale pe site.');
    assert.deepEqual(catalogNou.ce_poti_face, ['Adaugi produse.', 'Le așezi pe categorii.', 'Vizitatorii caută.']);
    assert.equal(vechi.categorie, null, 'fara categorie: null');
    assert.equal(vechi.scurt, '');
    assert.deepEqual(vechi.ce_poti_face, []);
    assert.deepEqual(vechi.necesita, ['catalog']);
    assert.equal(intern.intern, true);

    // un CMS fara „categorii" (ca cel de acum): lista goala
    fs.writeFileSync(path.join(dosar, 'config', 'plugins.php'), "<?php return ['pluginuri' => ['blog' => ['nume' => 'Blog']]];\n");
    const vechiCms = JSON.parse(spawnSync('php', [SCRIPT, dosar], { encoding: 'utf8' }).stdout);
    assert.deepEqual(vechiCms.categorii, []);
    assert.equal(vechiCms.pluginuri[0].categorie, null);
  } finally {
    fs.rmSync(dosar, { recursive: true, force: true });
  }
});
