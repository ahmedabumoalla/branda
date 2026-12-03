import outline from './chart-outline.json';

export type ChartGroups = Record<string, Record<string, string | null>>;
export const chartOutline: ChartGroups = outline;
export type ChartRow = { code: string; name: string; path: string; children: boolean; ancestors: string[] };

export function normalizeAccountQuery(text: string) {
  return text.normalize('NFKC').replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x6f0))
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي').replace(/ة/g, 'ه').trim().replace(/\s+/g, ' ');
}

export function indexChart(groups: ChartGroups, names: Record<string, string>, demo: boolean) {
  const rows = new Map<string, ChartRow>();
  function visit(parent: string, ancestors: string[]) {
    for (const [code, label] of Object.entries(groups[parent] ?? {})) {
      const name = label ?? names[code] ?? (demo ? rows.get(parent)?.name ?? '' : '');
      const path = ancestors.map(key => rows.get(key)!.name).join(' / ');
      rows.set(code, { code, name, path, ancestors, children: code.length <= 4 || !!groups[code] });
      if (groups[code]) visit(code, [...ancestors, code]);
    }
  }
  visit('', []);
  return rows;
}
