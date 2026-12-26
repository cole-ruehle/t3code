import { gtLocaleConfig, withBrandName } from "@t3tools/shared/brandName";
import { initializeGT } from "gt-react";

import { APP_BASE_NAME } from "../branding";
import { SUPPORTED_LOCALES } from "./locales";

/** Sets up GT's singletons. `<I18nProvider>` names the locale and GT loads its catalog. */
export function initializeI18n(): void {
  const localeConfig = gtLocaleConfig(SUPPORTED_LOCALES, APP_BASE_NAME);
  initializeGT({
    ...localeConfig,
    loadTranslations: async (locale) => {
      // The source text, which loads no chunk.
      if (locale === localeConfig.defaultLocale) return {};
      const module: { default: unknown } = await import(`./translations/${locale}.json`);
      return withBrandName(module.default, APP_BASE_NAME);
    },
  });
}
