const SOURCE_BRAND_NAME = "T3 Code";

// German writes the name hyphenated in compounds ("T3-Code-Server").
const SOURCE_BRAND_PATTERN = /\bT3[ -]Code\b/g;
const RENAMED_SOURCE_LOCALE = "en-GB";

/** Puts `brandName` in place of "T3 Code" in every string of a translation catalog. */
export function withBrandName(catalog: unknown, brandName: string): unknown {
  if (brandName === SOURCE_BRAND_NAME) return catalog;
  if (typeof catalog === "string") return catalog.replace(SOURCE_BRAND_PATTERN, brandName);
  if (Array.isArray(catalog)) return catalog.map((entry) => withBrandName(entry, brandName));
  if (typeof catalog !== "object" || catalog === null) return catalog;
  return Object.fromEntries(
    Object.entries(catalog).map(([key, entry]) => [key, withBrandName(entry, brandName)]),
  );
}

/**
 * GT's locales for an English-source app. GT renders its default locale from source without a
 * catalog, so a renamed app defaults to British English and loads en.json for English (as en-US):
 * GT does not translate between locales of one dialect, so the regions must differ.
 */
export function gtLocaleConfig(locales: ReadonlyArray<string>, brandName: string) {
  if (brandName === SOURCE_BRAND_NAME) return { defaultLocale: "en", locales: [...locales] };
  return {
    defaultLocale: RENAMED_SOURCE_LOCALE,
    locales: [RENAMED_SOURCE_LOCALE, ...locales],
    customMapping: { en: { code: "en-US" } },
  };
}
