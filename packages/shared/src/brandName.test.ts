import { describe, expect, it } from "vite-plus/test";

import { gtLocaleConfig, withBrandName } from "./brandName.ts";

describe("withBrandName", () => {
  it("renames the app in string leaves and keeps the catalog's structure", () => {
    const catalog = {
      a: "Restart T3 Code. T3 Code will reopen.",
      b: ["T3 Code ", ["_gt_1"], " ist bereit"],
      c: { k: "T3 Code는 준비되었습니다", n: 2, v: null },
      d: "Sign in to T3 Connect or T3 Chat",
      e: "T3 Codex stays",
      f: "Der T3-Code-Server",
    };

    expect(withBrandName(catalog, "ColeCode")).toEqual({
      a: "Restart ColeCode. ColeCode will reopen.",
      b: ["ColeCode ", ["_gt_1"], " ist bereit"],
      c: { k: "ColeCode는 준비되었습니다", n: 2, v: null },
      d: "Sign in to T3 Connect or T3 Chat",
      e: "T3 Codex stays",
      f: "Der ColeCode-Server",
    });
  });

  it("returns the catalog itself when the brand is T3 Code", () => {
    const catalog = { a: "T3 Code" };
    expect(withBrandName(catalog, "T3 Code")).toBe(catalog);
  });
});

describe("gtLocaleConfig", () => {
  it("keeps English as the source unless the app is renamed", () => {
    expect(gtLocaleConfig(["en", "de"], "T3 Code")).toEqual({
      defaultLocale: "en",
      locales: ["en", "de"],
    });
    expect(gtLocaleConfig(["en", "de"], "ColeCode")).toEqual({
      defaultLocale: "en-GB",
      locales: ["en-GB", "en", "de"],
      customMapping: { en: { code: "en-US" } },
    });
  });
});
