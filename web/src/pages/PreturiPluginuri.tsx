import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, Calculator, Home, Lock, Save, Tags } from 'lucide-react';
import { api } from '../lib/api';
import { keys, useCrudMutation, usePreturiCms } from '../lib/queries';
import { PageHeader } from '../components/Layout';
import { Badge, Button, Card, CardTitle, ErrorBlock, Field, Input, LoadingBlock, useToast } from '../components/ui';
import { formatDateTime } from '../lib/format';
import { formatPret, perioada } from '../lib/preturi';
import { cn } from '../lib/cn';
import { textActive, textSeOpresc } from '../lib/pluginuri';
import type { Cycle, PluginCuPret, PreturiCms, SitePreturi } from '../lib/types';

/** Ce ai schimbat la un plugin și încă n-ai salvat */
interface Modificare {
  text: string;
  /** Ai apăsat „Implicit”: înapoi la prețul implicit */
  implicit: boolean;
}

const MAX = 10_000;
const PE_CICLU: Record<Cycle, string> = { MONTHLY: 'lună', SEMIANNUAL: '6 luni', ANNUAL: 'an' };

function procent(valoare: number): string {
  return new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 2 }).format(valoare);
}

/** Un număr întreg între 0 și 10.000, sau null dacă textul nu e așa ceva */
function intreg(text: string): number | null {
  const curat = text.trim();
  if (!/^\d{1,5}$/.test(curat)) return null;
  const n = Number(curat);
  return n <= MAX ? n : null;
}

/** Prețul cu modificările nesalvate: undefined = text greșit, null = fără preț */
function pretEditat(p: PluginCuPret, m: Modificare | undefined): number | null | undefined {
  if (!m) return p.pret;
  if (m.implicit || m.text.trim() === '') return p.pretImplicit;
  return intreg(m.text) ?? undefined;
}

/** Ce pleacă la salvare pentru un plugin: un preț, null (înapoi la implicit) sau nimic */
function deTrimis(p: PluginCuPret, m: Modificare | undefined): number | null | undefined {
  if (!m) return undefined;
  if (m.implicit || m.text.trim() === '') return p.personalizat ? null : undefined;
  const n = intreg(m.text);
  if (n === null) return undefined;
  // prețul implicit scris de mână = înapoi la implicit (nu o copie a lui)
  if (n === p.pretImplicit) return p.personalizat ? null : undefined;
  if (p.personalizat && n === p.pret) return undefined;
  return n;
}

function RandPlugin({
  plugin,
  modificare,
  onText,
  onImplicit,
}: {
  plugin: PluginCuPret;
  modificare: Modificare | undefined;
  onText: (text: string) => void;
  onImplicit: () => void;
}) {
  const pret = pretEditat(plugin, modificare);
  const valoare = modificare ? modificare.text : plugin.pret === null ? '' : String(plugin.pret);
  const laImplicit = modificare ? modificare.implicit || pret === plugin.pretImplicit : !plugin.personalizat;
  return (
    <li className="grid grid-cols-1 gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-6">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="text-sm font-bold text-slate-800">{plugin.nume}</p>
          {plugin.client && <Badge className="bg-violet-100 text-violet-700">făcut pentru un client</Badge>}
          {plugin.bani && <Badge className="bg-emerald-100 text-emerald-700">bani</Badge>}
          {pret === null && (
            <span title="Nu apare pe andaxi.ro; pe site scrie „Preț la cerere”.">
              <Badge className="bg-amber-100 text-amber-800">Fără preț</Badge>
            </span>
          )}
        </div>
        <p className="truncate font-mono text-[11px] text-slate-400" title={plugin.cheie}>{plugin.cheie}</p>
      </div>
      <div className="flex items-center justify-between gap-2 sm:justify-end">
        <span className="whitespace-nowrap text-xs text-slate-400">
          {plugin.pretImplicit === null ? 'fără implicit' : `implicit ${formatPret(plugin.pretImplicit)} €`}
        </span>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Input
              type="number"
              min={0}
              max={MAX}
              step={1}
              inputMode="numeric"
              aria-label={`Prețul pentru ${plugin.nume}, euro pe lună`}
              value={valoare}
              onChange={(e) => onText(e.target.value)}
              className={cn('w-32 pr-14 text-right tabular-nums', pret === undefined && 'border-red-300 focus:border-red-400')}
            />
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">€/lună</span>
          </div>
          <Button size="sm" variant="secondary" disabled={laImplicit} onClick={onImplicit}>
            Implicit
          </Button>
        </div>
      </div>
    </li>
  );
}

/** Pluginurile active ale unui site, ca pe CMS: „21 din 29”, cu cele care se opresc dedesubt */
function ActiveSite({ site, total }: { site: SitePreturi; total: number }) {
  return (
    <>
      <span className="whitespace-nowrap tabular-nums">
        <strong className="font-semibold text-slate-800">{site.pluginuriActive}</strong>
        <span className="text-slate-400"> din {total}</span>
      </span>
      {site.pluginuriSeOpresc > 0 && (
        <span className="block whitespace-nowrap text-xs font-medium text-amber-700">{textSeOpresc(site.pluginuriSeOpresc)}</span>
      )}
    </>
  );
}

/** Abonamentul ales pentru site, cu echivalentul lunar dacă nu e lunar */
function AbonamentSite({ site }: { site: SitePreturi }) {
  if (!site.subscription) return <span className="text-slate-400">—</span>;
  const sub = site.subscription;
  return (
    <>
      <span className="block font-medium text-slate-700">{sub.label}</span>
      <span className="whitespace-nowrap">{formatPret(sub.amountEur)} €/{PE_CICLU[sub.cycle] ?? 'lună'}</span>
      {sub.cycle !== 'MONTHLY' && (
        <span className="whitespace-nowrap text-slate-400"> ({formatPret(sub.echivalentLunar)} €/lună)</span>
      )}
    </>
  );
}

function Ecran({ data }: { data: PreturiCms }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [baza, setBaza] = useState<string | null>(null);
  const [modificari, setModificari] = useState<Record<string, Modificare>>({});
  const [error, setError] = useState('');
  const save = useCrudMutation((payload: { bazaLunar: number; pluginuri: Record<string, number | null> }) =>
    api.put<PreturiCms>('/preturi-cms', payload),
  );

  const bazaText = baza ?? String(data.bazaLunar);
  const bazaNoua = intreg(bazaText);
  const publice = data.pluginuri.filter((p) => !p.intern);
  const interne = data.pluginuri.filter((p) => p.intern);
  const dupaCheie = new Map(data.pluginuri.map((p) => [p.cheie, p]));

  const deSalvat: Record<string, number | null> = {};
  for (const p of publice) {
    const v = deTrimis(p, modificari[p.cheie]);
    if (v !== undefined) deSalvat[p.cheie] = v;
  }
  const gresite = publice.filter((p) => pretEditat(p, modificari[p.cheie]) === undefined);
  const dirty = bazaNoua !== data.bazaLunar || Object.keys(deSalvat).length > 0 || gresite.length > 0;

  const pretAcum = (cheie: string) => {
    const p = dupaCheie.get(cheie);
    return p ? pretEditat(p, modificari[cheie]) : undefined;
  };

  /** Lista lunară a unui site la prețurile de pe ecran (și nesalvate); null = vreun plugin fără preț */
  const listaSite = (pornite: string[]): { lunar: number | null; faraPret: string[] } => {
    let lunar = bazaNoua ?? data.bazaLunar;
    const faraPret: string[] = [];
    for (const cheie of pornite) {
      const pret = pretAcum(cheie);
      if (typeof pret === 'number') lunar += pret;
      else faraPret.push(dupaCheie.get(cheie)?.nume ?? cheie);
    }
    return { lunar: faraPret.length > 0 ? null : lunar, faraPret };
  };

  const renunta = () => {
    setBaza(null);
    setModificari({});
    setError('');
  };

  const salveaza = async () => {
    setError('');
    if (bazaNoua === null) return setError('Taxa de bază trebuie să fie un număr întreg de euro, între 0 și 10.000.');
    if (gresite.length > 0) {
      return setError(`Prețurile sunt în euro întregi, între 0 și 10.000. Verifică: ${gresite.map((p) => p.nume).join(', ')}.`);
    }
    try {
      const salvate = await save.mutateAsync({ bazaLunar: bazaNoua, pluginuri: deSalvat });
      // ecranul arata pe loc ce s-a salvat, fara sa astepte reincarcarea
      queryClient.setQueryData(keys.preturiCms, salvate);
      renunta();
      toast('Prețurile s-au salvat. Site-urile cu preluare automată le iau în cel mult 5 minute.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Eroare la salvare');
    }
  };

  const categorii = [
    ...data.categorii,
    // un plugin cu o categorie necunoscută (sau fără) nu se pierde
    ...(publice.some((p) => !data.categorii.some((c) => c.cheie === p.categorie)) ? [{ cheie: '', nume: 'Altele' }] : []),
  ];

  return (
    <>
      {error && <div className="mb-4"><ErrorBlock message={error} /></div>}

      {/* editorul de prețuri pe toată lățimea; tabelul site-urilor dedesubt, alături doar pe ecranele foarte late */}
      <div className="grid grid-cols-1 gap-5 min-[1600px]:grid-cols-[minmax(0,1fr)_minmax(0,40rem)]">
        <div className="flex min-w-0 flex-col gap-5">
          <Card>
            <CardTitle icon={<Home className="h-5 w-5" />} title="Taxa de bază" subtitle="Orice site o plătește, cu sau fără pluginuri" />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] md:items-start">
              <Field
                label="Găzduire și mentenanță pentru un site fără pluginuri (€/lună)"
                hint={`Implicit ${formatPret(data.bazaImplicita)} €`}
              >
                <Input
                  type="number"
                  min={0}
                  max={MAX}
                  step={1}
                  inputMode="numeric"
                  value={bazaText}
                  onChange={(e) => setBaza(e.target.value)}
                  className={cn('w-40 tabular-nums', bazaNoua === null && 'border-red-300')}
                />
              </Field>
              <div>
                <p className="rounded-2xl bg-slate-50 p-3 text-sm text-slate-600">
                  Reduceri: {procent(data.reduceri.sase_luni)}% la plata la 6 luni, {procent(data.reduceri.anual)}% la plata anuală. Se
                  schimbă din{' '}
                  <Link to="/setari" className="font-semibold text-indigo-600 hover:underline">Setări</Link> → Prețuri pe utilizator —
                  ERP și CRM.
                </p>
                <p className="mt-2 text-xs text-slate-400">
                  {data.actualizatLa ? `Ultima salvare: ${formatDateTime(data.actualizatLa)}.` : 'Prețurile sunt încă cele implicite.'}
                </p>
              </div>
            </div>
          </Card>

          {categorii.map((c) => {
            const dinCategorie = publice.filter((p) =>
              c.cheie ? p.categorie === c.cheie : !data.categorii.some((k) => k.cheie === p.categorie),
            );
            if (dinCategorie.length === 0) return null;
            return (
              <Card key={c.cheie || 'altele'}>
                <CardTitle
                  icon={<Tags className="h-5 w-5" />}
                  title={c.nume}
                  subtitle={`${dinCategorie.length} ${dinCategorie.length === 1 ? 'plugin' : 'pluginuri'}`}
                />
                <ul className="divide-y divide-slate-100">
                  {dinCategorie.map((p) => (
                    <RandPlugin
                      key={p.cheie}
                      plugin={p}
                      modificare={modificari[p.cheie]}
                      onText={(text) => setModificari((prev) => ({ ...prev, [p.cheie]: { text, implicit: false } }))}
                      onImplicit={() =>
                        setModificari((prev) => ({
                          ...prev,
                          [p.cheie]: { text: p.pretImplicit === null ? '' : String(p.pretImplicit), implicit: true },
                        }))
                      }
                    />
                  ))}
                </ul>
              </Card>
            );
          })}

          {interne.length > 0 && (
            <Card>
              <CardTitle
                icon={<Lock className="h-5 w-5" />}
                title="Interne ANDAXI (nu se arată nicăieri)"
                subtitle="Nu au preț, nu se facturează și nu intră în numărul pluginurilor unui site"
              />
              <ul className="flex flex-wrap gap-2">
                {interne.map((p) => (
                  <li key={p.cheie}>
                    <Badge className="bg-slate-100 text-slate-600">{p.nume}</Badge>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>

        <div className="min-w-0">
          <Card className="min-[1600px]:sticky min-[1600px]:top-6">
            <CardTitle
              icon={<Calculator className="h-5 w-5" />}
              title="Cât ar plăti fiecare site la prețurile de listă"
              subtitle={`Taxa de bază + pluginurile active (din ${data.pluginuriTotal}); se recalculează pe loc, din prețurile de pe ecran`}
            />
            {data.siteuri.length === 0 ? (
              <p className="text-sm text-slate-500">Niciun site încă.</p>
            ) : (
              <>
                {/* telefon: câte un bloc pe site */}
                <ul className="divide-y divide-slate-100 sm:hidden">
                  {data.siteuri.map((s) => {
                    const { lunar, faraPret } = listaSite(s.pornite);
                    return (
                      <li key={s.id} className="flex flex-col gap-1 py-3 text-sm">
                        <div className="flex items-baseline justify-between gap-3">
                          <Link to={`/site-uri/${s.id}`} title={s.slug} className="min-w-0 font-semibold text-slate-800 hover:text-indigo-600">
                            {s.name}
                          </Link>
                          {lunar !== null && (
                            <span className="shrink-0 whitespace-nowrap font-bold tabular-nums text-slate-900">{formatPret(lunar)} €/lună</span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500">
                          {textActive({ active: s.pluginuriActive, total: data.pluginuriTotal })}
                          {s.pluginuriSeOpresc > 0 && (
                            <span className="font-medium text-amber-700"> · {textSeOpresc(s.pluginuriSeOpresc)}</span>
                          )}
                        </p>
                        {lunar === null ? (
                          <p className="text-xs text-amber-700">Fără preț: {faraPret.join(', ')}</p>
                        ) : (
                          <p className="text-xs tabular-nums text-slate-600">
                            La 6 luni {formatPret(perioada(lunar, 'sase_luni', data.reduceri).echivalent)} €/lună · anual{' '}
                            {formatPret(perioada(lunar, 'anual', data.reduceri).echivalent)} €/lună
                          </p>
                        )}
                        <p className="text-xs text-slate-600">
                          <span className="text-slate-400">Abonament afișat: </span>
                          {s.subscription ? (
                            <>
                              {s.subscription.label}, {formatPret(s.subscription.amountEur)} €/{PE_CICLU[s.subscription.cycle] ?? 'lună'}
                            </>
                          ) : (
                            'niciunul'
                          )}
                        </p>
                      </li>
                    );
                  })}
                </ul>

                {/* de la sm în sus: tabel */}
                <div className="-mx-2 hidden overflow-x-auto sm:block">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="whitespace-nowrap text-xs font-semibold uppercase tracking-wide text-slate-400">
                        <th className="px-2 py-2">Site</th>
                        <th className="px-2 py-2 text-right">Active</th>
                        <th className="px-2 py-2 text-right">Listă / lună</th>
                        <th className="px-2 py-2 text-right" title="Echivalentul lunar la plata la 6 luni">6 luni / lună</th>
                        <th className="px-2 py-2 text-right" title="Echivalentul lunar la plata anuală">Anual / lună</th>
                        <th className="px-2 py-2">Abonament afișat</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.siteuri.map((s) => {
                        const { lunar, faraPret } = listaSite(s.pornite);
                        return (
                          <tr key={s.id} className="align-top">
                            <td className="px-2 py-2.5">
                              <Link to={`/site-uri/${s.id}`} title={s.slug} className="font-semibold text-slate-800 hover:text-indigo-600">
                                {s.name}
                              </Link>
                            </td>
                            <td className="px-2 py-2.5 text-right">
                              <ActiveSite site={s} total={data.pluginuriTotal} />
                            </td>
                            {lunar === null ? (
                              <td colSpan={3} className="px-2 py-2.5 text-right text-xs text-amber-700">
                                Fără preț: {faraPret.join(', ')}
                              </td>
                            ) : (
                              <>
                                <td className="whitespace-nowrap px-2 py-2.5 text-right font-bold tabular-nums text-slate-900">
                                  {formatPret(lunar)} €
                                </td>
                                <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums">
                                  {formatPret(perioada(lunar, 'sase_luni', data.reduceri).echivalent)} €
                                </td>
                                <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums">
                                  {formatPret(perioada(lunar, 'anual', data.reduceri).echivalent)} €
                                </td>
                              </>
                            )}
                            <td className="px-2 py-2.5 text-xs text-slate-600">
                              <AbonamentSite site={s} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="mt-3 text-xs text-slate-400">
                  Numărate ca pe CMS: activ = „pornit”; unul care „se oprește” nu e activ și nu intră în preț. Cele interne nu se
                  numără.
                </p>
              </>
            )}
          </Card>
        </div>
      </div>

      {dirty && (
        <>
          {/* loc sub ultimul card, ca bara să nu-l acopere */}
          <div className="h-24" />
          {/* in body: animatia paginii (transform) ar lega altfel „fixed” de pagina, nu de ecran */}
          {createPortal(
            <div className="fixed inset-x-4 bottom-4 z-40 mx-auto flex max-w-xl items-center justify-between gap-3 rounded-3xl bg-slate-900 px-4 py-3 text-white shadow-soft sm:px-5">
              <p className="min-w-0 text-sm font-semibold">Modificări nesalvate</p>
              <div className="flex shrink-0 gap-2">
                <Button size="sm" variant="ghost" className="text-slate-200 hover:bg-white/10" onClick={renunta}>
                  Renunță
                </Button>
                <Button size="sm" icon={<Save className="h-3.5 w-3.5" />} loading={save.isPending} onClick={salveaza}>
                  Salvează prețurile
                </Button>
              </div>
            </div>,
            document.body,
          )}
        </>
      )}
    </>
  );
}

export function PreturiPluginuri() {
  const { data, isLoading, error } = usePreturiCms();

  return (
    <div className="animate-fade-up">
      <Link to="/setari" className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" /> Înapoi la setări
      </Link>
      <PageHeader
        title="Prețuri pluginuri CMS"
        subtitle="În euro pe lună, fără TVA. Se văd pe pagina „Pluginuri” din adminul fiecărui site și pe andaxi.ro."
      />
      {isLoading ? (
        <LoadingBlock />
      ) : error || !data ? (
        <ErrorBlock message={error instanceof Error ? error.message : 'Eroare la încărcare'} />
      ) : (
        // cheia: după salvare, ecranul pornește curat de la ce e salvat
        <Ecran key={data.actualizatLa ?? 'implicit'} data={data} />
      )}
    </div>
  );
}
