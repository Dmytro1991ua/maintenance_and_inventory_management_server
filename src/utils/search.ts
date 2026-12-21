// LIKE's wildcards and its escape character.
const LIKE_SPECIAL_CHARACTERS = /[\\%_]/g;

/** Escapes a value so LIKE / ILIKE (and Prisma's `contains`) match it literally. */
const escapeLikePattern = (value: string): string => value.replace(LIKE_SPECIAL_CHARACTERS, "\\$&");

/** A search box value ready for a substring match: trimmed, escaped, or undefined when blank. */
export const normalizeSearch = (search?: string): string | undefined => {
  const trimmed = search?.trim();

  return trimmed ? escapeLikePattern(trimmed) : undefined;
};
