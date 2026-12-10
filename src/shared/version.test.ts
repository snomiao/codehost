import { describe, expect, test } from "bun:test";
import { ROOM_PROTOCOL } from "./signaling";
import { compareVersions, daemonRefusal, minimumVersion, newestVersion, versionNote, versioned } from "./version";

describe("compareVersions", () => {
  test("semver order, numbers as numbers, a prerelease before its release", () => {
    expect(compareVersions("1.2.10", "1.2.9")).toBe(1);
    expect(compareVersions("v2.0.0", "1.99.99")).toBe(1);
    expect(compareVersions("1.2.3", "1.2.3-beta.1")).toBe(1);
    expect(compareVersions("1.0.0-beta.2", "1.0.0-beta.10")).toBe(-1);
    expect(compareVersions("1.0.0-alpha", "1.0.0-alpha.1")).toBe(-1);
    expect(compareVersions("1.0.0-1", "1.0.0-alpha")).toBe(-1);
    expect(compareVersions("1.2.3+build.5", "1.2.3")).toBe(0);
    expect(compareVersions("99999999999999999999.0.0", "99999999999999999998.0.0")).toBe(1);
  });

  test("an unreadable version on either side is never older or newer", () => {
    expect(compareVersions("latest", "1.0.0")).toBe(0);
    expect(compareVersions("1.0.0", "")).toBe(0);
  });

  test("newestVersion skips what cannot be read", () => {
    expect(newestVersion("0.41.0", null, "0.42.0", undefined, "nope")).toBe("0.42.0");
    expect(newestVersion(null, undefined)).toBeNull();
  });
});

describe("P1: the daemon's meta", () => {
  test("carries the codehost version and the room protocol", () => {
    expect(versioned({ name: "box", host: "box" }, "0.42.0")).toEqual({ name: "box", host: "box", version: "0.42.0", protocol: ROOM_PROTOCOL });
    expect(ROOM_PROTOCOL).toBe(1);
  });

  test("without a version when it cannot be read, still with the protocol", () => {
    expect(versioned({ name: "box" }, null)).toEqual({ name: "box", protocol: ROOM_PROTOCOL });
  });
});

describe("P3: the room's minimum version", () => {
  test("unset, empty or not a version: no minimum", () => {
    expect(minimumVersion(undefined)).toBeNull();
    expect(minimumVersion("")).toBeNull();
    expect(minimumVersion("  ")).toBeNull();
    expect(minimumVersion("latest")).toBeNull();
    expect(minimumVersion(" 0.42.0 ")).toBe("0.42.0");
  });

  test("no minimum admits every daemon, with a version or without", () => {
    expect(daemonRefusal({ name: "box", version: "0.1.0" }, null)).toBeNull();
    expect(daemonRefusal({ name: "box" }, null)).toBeNull();
    expect(daemonRefusal(null, null)).toBeNull();
  });

  test("a minimum admits that version and newer ones", () => {
    expect(daemonRefusal({ name: "box", version: "0.42.0" }, "0.42.0")).toBeNull();
    expect(daemonRefusal({ name: "box", version: "0.42.1" }, "0.42.0")).toBeNull();
    expect(daemonRefusal({ name: "box", version: "1.0.0-beta.1" }, "0.42.0")).toBeNull();
  });

  test("an older daemon is refused, with its version, the minimum and how to update", () => {
    const r = daemonRefusal({ name: "box", version: "0.41.3" }, "0.42.0");
    expect(r?.reason).toBe(
      "codehost 0.41.3 is older than 0.42.0, the oldest version this room accepts. Update it with the package manager that installed it (bun add -g codehost@latest or npm i -g codehost@latest), then start the daemon again (e.g. codehost setup).",
    );
    expect(r?.close).toBe("codehost 0.41.3 is older than 0.42.0, this room's minimum: update it (bun add -g or npm i -g codehost@latest)");
    // A prerelease of the minimum comes before it.
    expect(daemonRefusal({ name: "box", version: "0.42.0-beta.2" }, "0.42.0")).not.toBeNull();
  });

  test("a daemon without a version, or with one that cannot be read, counts as older", () => {
    expect(daemonRefusal({ name: "box" }, "0.42.0")?.close).toBe(
      "codehost without a version is older than 0.42.0, this room's minimum: update it (bun add -g or npm i -g codehost@latest)",
    );
    expect(daemonRefusal(null, "0.42.0")).not.toBeNull();
    expect(daemonRefusal({ name: "box", version: "dev" }, "0.42.0")?.reason).toStartWith("codehost dev is older than 0.42.0");
  });

  test("the close reason fits a WebSocket close frame (123 bytes) whatever the peer sends", () => {
    for (const version of ["0.41.0-beta.123456789.abcdefghij", "x".repeat(500), "😀".repeat(100)]) {
      const r = daemonRefusal({ name: "box", version }, "0.42.0-rc.1");
      expect(new TextEncoder().encode(r!.close).length).toBeLessThanOrEqual(123);
      expect(r!.reason.length).toBeLessThan(400);
    }
  });
});

describe("P2: a server's version on the page", () => {
  test("the same as or newer than the newest the page knows of: shown, not marked", () => {
    expect(versionNote({ name: "box", version: "0.42.0" }, "0.42.0")).toEqual({ text: "v0.42.0", older: false, title: "codehost 0.42.0" });
    expect(versionNote({ name: "box", version: "0.43.0-beta.1" }, "0.42.0").older).toBe(false);
    expect(versionNote({ name: "box", version: "0.42.0" }, null).older).toBe(false);
  });

  test("older: marked, with the newer version and how to update", () => {
    const note = versionNote({ name: "box", version: "0.41.0" }, "0.42.0");
    expect(note.older).toBe(true);
    expect(note.text).toBe("v0.41.0 · 0.42.0 is out");
    expect(note.title).toContain("bun add -g codehost@latest or npm i -g codehost@latest");
  });

  test("a server without a version runs an older codehost", () => {
    const note = versionNote({ name: "box" }, "0.42.0");
    expect(note).toMatchObject({ text: "old codehost, no version", older: true });
    expect(note.title).toContain("older than 0.42.0");
    expect(versionNote(null, null).older).toBe(true);
  });
});
