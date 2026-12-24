/** A case-insensitive "contains" filter that treats the search text literally. */
export const contains = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
