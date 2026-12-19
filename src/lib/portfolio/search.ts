import type { PortfolioItem, PortfolioSearchResult } from './types';

function normalize(value: string) {
  return value.trim().toLocaleLowerCase();
}

function contextExcerpt(text: string, needle: string) {
  const normalizedText = text.toLocaleLowerCase();
  const index = normalizedText.indexOf(needle);
  if (index < 0) return text.slice(0, 120);
  const start = Math.max(0, index - 48);
  const end = Math.min(text.length, index + needle.length + 72);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

export function searchPortfolioItems(items: PortfolioItem[], query: string): PortfolioSearchResult[] {
  const needle = normalize(query);
  if (!needle) return items.map((item) => ({ item, matchedFields: [], excerpts: [] }));

  return items.flatMap((item) => {
    const matches = item.searchFields.filter((field) => field.text.toLocaleLowerCase().includes(needle));
    if (matches.length === 0) return [];
    return [{
      item,
      matchedFields: [...new Set(matches.map((field) => field.label))],
      excerpts: matches.slice(0, 3).map((field) => ({
        fieldLabel: field.label,
        text: contextExcerpt(field.text, needle),
      })),
    }];
  });
}
