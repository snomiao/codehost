import type { CommandModule } from "yargs";
import { upgradeCodehost } from "../self-update";

interface UpgradeArgs {
  check?: boolean;
  to?: string | string[];
}

// `codehost upgrade` updates codehost itself, with the package manager that
// installed this copy (bun, npm or pnpm, told apart by where the copy is).
// `codehost update` is a different thing: it fetches the VS Code CLI.
export const upgradeCommand: CommandModule<{}, UpgradeArgs> = {
  command: "upgrade",
  describe: "Update codehost itself, with the package manager that installed it",
  builder: (y) =>
    y
      .option("check", {
        describe: "Only say whether a newer codehost is out",
        type: "boolean",
      })
      .option("to", {
        describe: "A version or dist-tag to install instead of latest",
        type: "string",
      }) as any,
  handler: async (a) => {
    // yargs makes an array of an option given twice; the last one counts.
    const to = Array.isArray(a.to) ? a.to[a.to.length - 1] : a.to;
    const args = [...(a.check ? ["--check"] : []), ...(to === undefined ? [] : ["--to", to])];
    process.exit(await upgradeCodehost(args));
  },
};
