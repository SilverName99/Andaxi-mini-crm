/**
 * Cererile de pluginuri trimise de pe un site CMS (POST /api/site/cerere-plugin):
 * corpul cererii, textul task-ului si emailul catre tine. Totul aici e fara baza
 * de date, ca sa se poata testa direct.
 *
 * Tot ce vine de pe site (numele si emailul celui care cere, mesajul) e text
 * liber: are lungimi maxime (numarate in caractere, ca in CMS), pierde
 * caracterele de control si e scapat (escapeHtml) inainte sa intre in emailul
 * HTML. Niciun link nu se face din antetele cererii.
 */
import { z } from 'zod';
import type { PluginCms } from './catalog-cms.js';
import { escapeHtml, sablonEmail } from './mailer.js';

export type TipCerere = 'activare' | 'pastrare';

/** Fara caractere de control, cu exceptia lui \n (CRLF si CR devin \n); fara spatii la capete */
export function curataText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029]/g, '')
    .trim();
}

/** Ca mai sus, dar pe un singur rand (nume, email) */
function curataRand(text: string): string {
  return curataText(text).replace(/\s+/g, ' ');
}

/**
 * Lungimea in caractere (puncte de cod), ca mb_strlen/mb_substr din CMS: un emoji
 * e un caracter, nu doua (cat ar numara .length in JavaScript). Altfel un mesaj
 * taiat de CMS la 1000 de caractere ar putea fi refuzat aici.
 */
export function caractere(text: string): number {
  return Array.from(text).length;
}

const text = (max: number, unRand: boolean) =>
  z
    .string()
    .transform(unRand ? curataRand : curataText)
    .pipe(z.string().refine((s) => caractere(s) <= max, `Cel mult ${max} de caractere`));

const FORMA_PLUGIN = /^[a-z0-9_]{1,40}$/;

export const cererePluginSchema = z.object({
  plugin: z.string().refine((s) => FORMA_PLUGIN.test(s)),
  tip: z.enum(['activare', 'pastrare']).default('activare'),
  mesaj: text(1000, false).default(''),
  cerut_de: z
    .object({
      nume: text(120, true).default(''),
      email: text(200, true).default(''),
    })
    .nullish(),
});

export type CererePlugin = z.infer<typeof cererePluginSchema>;

/** Emailul celui care cere, doar daca arata a adresa de email (altfel nu-l folosim) */
export function emailValid(email: string | undefined | null): string | null {
  if (!email) return null;
  return z.string().email().safeParse(email).success ? email : null;
}

/**
 * Ce dependente ale pluginului nu sunt pornite pe site, cu numele lor (o lista
 * in lista = „unul dintre"). Doar „pornit" conteaza: un plugin care se opreste
 * nu ajuta un plugin nou.
 */
export function dependenteNeindeplinite(
  plugin: Pick<PluginCms, 'necesita'>,
  stari: Record<string, string>,
  nume: (cheie: string) => string,
): string[] {
  const pornit = (k: string) => stari[k] === 'pornit';
  return plugin.necesita
    .filter((n) => (Array.isArray(n) ? !n.some(pornit) : !pornit(n)))
    .map((n) => (Array.isArray(n) ? `unul dintre ${n.map(nume).join(' / ')}` : nume(n)));
}

export interface DateCerere {
  site: { name: string; domain: string };
  plugin: Pick<PluginCms, 'cheie' | 'nume'>;
  tip: TipCerere;
  /** Pretul de lista al pluginului (EUR/luna) sau null daca nu are */
  pret: number | null;
  /** Numele dependentelor care nu sunt pornite */
  lipsa: string[];
  cerutDe: { nume: string; email: string | null } | null;
  mesaj: string;
}

/** O singura linie, pentru subiect si titlu: fara rand nou */
function pePrimulRand(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').trim();
}

export function titluCerere(d: Pick<DateCerere, 'tip' | 'plugin' | 'site'>): string {
  const ce = d.tip === 'pastrare' ? 'Păstrare plugin' : 'Cerere plugin';
  return pePrimulRand(`${ce}: ${d.plugin.nume} (${d.site.name})`);
}

function cineCere(cerutDe: DateCerere['cerutDe']): string {
  if (!cerutDe) return '—';
  const { nume, email } = cerutDe;
  if (nume && email) return `${nume} <${email}>`;
  return nume || email || '—';
}

/** Randurile din detaliile task-ului (si din email), in ordine */
export function randuriCerere(d: DateCerere): [string, string][] {
  return [
    ['Site', d.site.domain ? `${d.site.name} (${d.site.domain})` : d.site.name],
    ['Plugin', `${d.plugin.nume} (${d.plugin.cheie})`],
    ['Ce vrea', d.tip === 'pastrare' ? 'să nu fie oprit' : 'să fie pornit'],
    ['Preț de listă', d.pret === null ? 'nestabilit' : `${d.pret} €/lună`],
    ['Are nevoie și de', d.lipsa.length > 0 ? d.lipsa.join(', ') : '—'],
    ['Cerut de', cineCere(d.cerutDe)],
    ['Mesaj', d.mesaj || '—'],
  ];
}

export function detaliiCerere(d: DateCerere): string {
  return randuriCerere(d)
    .map(([eticheta, valoare]) => `${eticheta}: ${valoare}`)
    .join('\n');
}

export const FINAL_EMAIL = 'Cererea e în CRM, la Task-uri.';

/** Emailul catre tine: subiect, text simplu, HTML (cu fiecare valoare scapata) si Reply-To */
export function emailCerere(d: DateCerere): { subject: string; text: string; html: string; replyTo?: string } {
  const ce = d.tip === 'pastrare' ? 'Păstrare plugin' : 'Cerere plugin';
  const subject = pePrimulRand(`${ce}: ${d.plugin.nume} — ${d.site.name}`);
  const randuri = randuriCerere(d);
  const html = sablonEmail(escapeHtml(subject), [
    ...randuri.map(
      ([eticheta, valoare]) => `<strong>${escapeHtml(eticheta)}:</strong> ${escapeHtml(valoare).replace(/\n/g, '<br>')}`,
    ),
    escapeHtml(FINAL_EMAIL),
  ]);
  const replyTo = emailValid(d.cerutDe?.email ?? null) ?? undefined;
  return {
    subject,
    text: `${detaliiCerere(d)}\n\n${FINAL_EMAIL}`,
    html,
    ...(replyTo ? { replyTo } : {}),
  };
}
