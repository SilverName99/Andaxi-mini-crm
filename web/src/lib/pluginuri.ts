/**
 * Câte pluginuri are un site, numărate exact ca pe pagina „Pluginuri” a CMS-ului
 * (și ca pe server: numaraPluginuri din server/src/lib/preturi-cms.ts):
 * - în total intră doar pluginurile din catalog care nu sunt interne (și nu sunt
 *   marcate neportate), deci „din 29”, nu „din 30”;
 * - activ = doar „pornit”; unul care „se oprește” nu e activ, se numără separat;
 * - ce nu mai e în catalog nu se numără.
 */
import type { PluginCms, StarePlugin } from './types';

export interface NumarPluginuri {
  active: number;
  seOpresc: number;
  total: number;
}

/** Pluginurile care se numără (și se arată clientului pe CMS) */
export function seNumara(plugin: Pick<PluginCms, 'intern' | 'portat'>): boolean {
  return !plugin.intern && plugin.portat !== false;
}

export function numaraPluginuri(
  stari: Record<string, StarePlugin | string | undefined>,
  pluginuri: readonly Pick<PluginCms, 'cheie' | 'intern' | 'portat'>[],
): NumarPluginuri {
  const numarate = pluginuri.filter(seNumara);
  return {
    active: numarate.filter((p) => stari[p.cheie] === 'pornit').length,
    seOpresc: numarate.filter((p) => stari[p.cheie] === 'se_opreste').length,
    total: numarate.length,
  };
}

/** „21 active din 29”, „1 activ din 29” */
export function textActive({ active, total }: Pick<NumarPluginuri, 'active' | 'total'>): string {
  return `${active} ${active === 1 ? 'activ' : 'active'} din ${total}`;
}

/** „1 se oprește”, „2 se opresc” */
export function textSeOpresc(seOpresc: number): string {
  return `${seOpresc} ${seOpresc === 1 ? 'se oprește' : 'se opresc'}`;
}

/** „21 active din 29 · 1 se oprește” (partea a doua doar dacă e cazul) */
export function textNumar(n: NumarPluginuri): string {
  return n.seOpresc > 0 ? `${textActive(n)} · ${textSeOpresc(n.seOpresc)}` : textActive(n);
}
