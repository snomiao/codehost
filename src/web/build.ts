// The codehost version in package.json when this page was built, from
// vite.config.ts `define`. The site deploys from the commit a release is made
// from, before the release commits its new version, so this is the latest
// release before that commit: a version that exists, if not always the newest.
// null outside a vite build (bun test).
declare const __CODEHOST_VERSION__: string | undefined;

export const PAGE_VERSION: string | null = typeof __CODEHOST_VERSION__ === "string" ? __CODEHOST_VERSION__ : null;
