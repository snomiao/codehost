import { readFileSync } from "node:fs";

/** The version of this copy of codehost, from its package.json (the release
 *  pipeline writes the version there), or null when it cannot be read. */
export const CODEHOST_VERSION: string | null = (() => {
  try {
    const version = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"))?.version;
    return typeof version === "string" ? version : null;
  } catch {
    return null;
  }
})();
