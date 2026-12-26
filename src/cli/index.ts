#!/usr/bin/env bun
import "./tempenv"; // must be first: repair an unexpanded TEMP/TMP before any
// native dep (node-datachannel/bun-pty) or child process reads it.
import yargs from "yargs";
import { hideBin } from "yargs/helpers";
import { isUpgrade, onStart } from "../../updates.mjs";
import { LEVEL, PKG, TOOL, updatesEnv } from "./self-update";
import { CODEHOST_VERSION } from "./version";
import { setupCommand } from "./commands/setup";
import { initCommand } from "./commands/init";
import { serveCommand } from "./commands/serve";
import { devCommand } from "./commands/dev";
import { exposeCommand } from "./commands/expose";
import { openCommand } from "./commands/open";
import { listCommand } from "./commands/list";
import { stopCommand } from "./commands/stop";
import { updateCommand } from "./commands/update";
import { upgradeCommand } from "./commands/upgrade";
import { superviseCommand } from "./commands/supervise";

// Update checks (see self-update.ts): at most once a day a background check,
// which installs a newer release into a global install (level auto), and the
// notice on stderr after the command's output. Nothing for a checkout, an
// npx/bunx run or a project's copy, nor in CI or under sudo. Not for
// `upgrade`, which checks and installs for itself: a background check at level
// auto would install beside it.
if (!isUpgrade(hideBin(process.argv))) {
  onStart({ pkg: PKG, tool: TOOL, from: import.meta.url, level: LEVEL, env: updatesEnv() });
}

yargs(hideBin(process.argv))
  .scriptName("codehost")
  .usage("$0 <command> [options]")
  .command(setupCommand)
  .command(initCommand)
  .command(serveCommand)
  .command(devCommand)
  .command(exposeCommand)
  .command(openCommand)
  .command(listCommand)
  .command(stopCommand)
  .command(updateCommand)
  .command(upgradeCommand)
  .command(superviseCommand)
  .demandCommand(1, "Specify a command, e.g. `codehost serve`")
  .strict()
  .help()
  .alias("h", "help")
  // yargs would look for a package.json around itself, which in a global
  // install is not codehost's.
  .version(CODEHOST_VERSION ?? "unknown")
  .parse();
