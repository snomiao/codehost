// Fails when the smoke lines of the two workflows differ:
//
//   node rs/parity/smoke.mjs
//
// rust-npm-release.yml runs them on the packages it has just packed, and
// release.yaml on what npm serves after publishing. 0.42.0 was published with
// the second copy out of date, and its Windows verification failed on lines
// that no longer held. Run by proof.sh, so on every pull request that changes
// either file and before every release. Needs `bun install` (yaml).

import { readFileSync } from "node:fs";
import { parse } from "yaml";

const INPUTS = ["smoke", "smoke-expect", "smoke-extra", "smoke-node-only"];

function lines(file, job) {
  const inputs = parse(readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), "utf8")).jobs[job].with;
  return Object.entries(inputs)
    .filter(([name]) => name.startsWith("smoke"))
    .flatMap(([name, value]) => String(value).trimEnd().split(/\r?\n/).map((line) => `${name}: ${line}`));
}

const built = lines("rust-npm-release.yml", "build");
const published = lines("release.yaml", "verify");
for (const name of INPUTS) {
  if (!built.some((line) => line.startsWith(`${name}: `))) {
    console.error(`rs/parity/smoke.mjs: rust-npm-release.yml has no \`${name}\` lines to compare`);
    process.exit(1);
  }
}
if (built.join("\n") !== published.join("\n")) {
  console.error("The smoke lines of .github/workflows/rust-npm-release.yml (build) and release.yaml (verify) differ:");
  for (const line of built.filter((line) => !published.includes(line))) console.error(`  only in rust-npm-release.yml: ${line}`);
  for (const line of published.filter((line) => !built.includes(line))) console.error(`  only in release.yaml:         ${line}`);
  process.exit(1);
}
console.log(`smoke lines: the same ${built.length} in both workflows`);
