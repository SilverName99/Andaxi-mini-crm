/**
 * Calculele de preț pentru pluginurile CMS, ca pe server (server/src/lib/preturi-cms.ts):
 * regula R, aceeași în CRM, în CMS și pe andaxi.ro. Aici doar ca ecranul de prețuri
 * să poată recalcula pe loc, din prețurile încă nesalvate.
 */
export type Perioada = 'lunar' | 'sase_luni' | 'anual';

const LUNI: Record<Perioada, number> = { lunar: 1, sase_luni: 6, anual: 12 };

/**
 * Totalul pe perioadă și echivalentul lunar, pentru un preț de listă lunar:
 * b = round((100 − r) × 100); centi = round(lunar × luni × b / 100);
 * total = centi / 100; echivalent = round(centi / luni) / 100.
 */
export function perioada(lunar: number, per: Perioada, reduceri: { sase_luni: number; anual: number }) {
  const luni = LUNI[per];
  const r = per === 'lunar' ? 0 : reduceri[per];
  const b = Math.round((100 - r) * 100);
  const centi = Math.round((lunar * luni * b) / 100);
  return { total: centi / 100, echivalent: Math.round(centi / luni) / 100 };
}

/** 1425 → "1.425", 237.5 → "237,50": zecimale doar când sunt cenți */
export function formatPret(valoare: number): string {
  const intreg = Number.isInteger(valoare);
  return new Intl.NumberFormat('ro-RO', {
    minimumFractionDigits: intreg ? 0 : 2,
    maximumFractionDigits: intreg ? 0 : 2,
    useGrouping: true,
  }).format(valoare);
}

/** "2027-03-01" → "01.03.2027" */
export function dataScurta(iso: string): string {
  const [y, m, d] = iso.split('-');
  return y && m && d ? `${d}.${m}.${y}` : iso;
}
