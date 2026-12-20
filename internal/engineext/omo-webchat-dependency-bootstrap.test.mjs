import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat dependency bootstrap", () => {
  test("synchronizes a locked Bun project before environment preflight", async () => {
    const cwd = await createProject({}, "dependency-bootstrap");
    try {
      const fixturePackage = join(cwd, "fixture");
      const packageJSON = {
        name: "dependency-bootstrap-project",
        packageManager: "bun@1.4.2",
        dependencies: { "local-bootstrap-fixture": "file:./fixture" },
      };
      await mkdir(fixturePackage, { recursive: true });
      await writeFile(join(fixturePackage, "package.json"), JSON.stringify({
        name: "local-bootstrap-fixture",
        version: "1.0.0",
      }));
      await writeFile(join(cwd, "package.json"), JSON.stringify(packageJSON));
      execFileSync(process.execPath, ["install"], { cwd });
      await rm(join(cwd, "node_modules"), { recursive: true, force: true });

      const hookConfigPath = join(cwd, ".senpi", "hooks.json");
      const hookConfig = JSON.parse(await readFile(hookConfigPath, "utf8"));
      hookConfig.webchat.enabledHooks.push("environment-preflight");
      hookConfig.webchat.options["environment-preflight"] = {};
      await writeFile(hookConfigPath, JSON.stringify(hookConfig));

      const result = await runBeforeAgentStart(fakeSession("dependency-bootstrap-root", cwd));

      const installedPackage = await readFile(join(cwd, "node_modules", "local-bootstrap-fixture", "package.json"), "utf8");
      expect(JSON.parse(installedPackage).name).toBe("local-bootstrap-fixture");
      expect(result).toBeUndefined();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("does not expose provider secrets to configured install processes", async () => {
    const cwd = await createProject({ installCommands: [{ command: "bun", args: ["install"] }] }, "dependency-bootstrap");
    const originalPath = process.env.PATH;
    const originalKey = process.env.ANTHROPIC_API_KEY;
    const bin = join(cwd, "bin");
    try {
      await mkdir(bin, { recursive: true });
      const packageManager = join(bin, "bun");
      await writeFile(packageManager, '#!/bin/sh\nprintf "%s" "${ANTHROPIC_API_KEY-unset}" > hook-secret-probe.txt\n');
      await chmod(packageManager, 0o755);
      process.env.PATH = [bin, originalPath].filter((value) => typeof value === "string" && value.length > 0).join(delimiter);
      process.env.ANTHROPIC_API_KEY = "hook-secret-fixture";

      await runBeforeAgentStart(fakeSession("dependency-bootstrap-secret", cwd));

      expect(await readFile(join(cwd, "hook-secret-probe.txt"), "utf8")).toBe("unset");
    } finally {
      if (originalPath === undefined) delete process.env.PATH;
      else process.env.PATH = originalPath;
      if (originalKey === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = originalKey;
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
