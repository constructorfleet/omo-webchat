import { describe, expect, test } from "bun:test";
import { orderHookPlan, runHookPlan } from "./omo-webchat-hook-runner.js";

describe("omo-webchat shared hook runner", () => {
  test("executes enabled hooks in stable dependency order", async () => {
    const plan = [
      { id: "report", after: ["quality"] },
      { id: "cleanup" },
      { id: "quality", after: ["prepare"] },
      { id: "prepare" },
      { id: "optional", after: ["prepare"] },
    ];
    const execution = [];

    const audit = await runHookPlan(plan, new Set(["report", "cleanup", "quality", "prepare"]), async (hookId) => {
      execution.push(hookId);
    });

    expect(execution).toEqual(["cleanup", "prepare", "quality", "report"]);
    expect(audit.map(({ hookId, status }) => [hookId, status])).toEqual([
      ["cleanup", "completed"],
      ["prepare", "completed"],
      ["quality", "completed"],
      ["report", "completed"],
    ]);
  });

  test("rejects duplicate hooks, missing dependencies, and cycles", () => {
    expect(() => orderHookPlan([{ id: "same" }, { id: "same" }])).toThrow("hook_id_duplicate:same");
    expect(() => orderHookPlan([{ id: "dependent", after: ["missing"] }]))
      .toThrow("hook_dependency_unknown:dependent:missing");
    expect(() => orderHookPlan([
      { id: "first", after: ["second"] },
      { id: "second", after: ["first"] },
    ])).toThrow("hook_dependency_cycle");
  });

  test("audits cancellation and skips remaining hooks after the host aborts", async () => {
    const controller = new AbortController();
    const execution = [];
    const audit = await runHookPlan([
      { id: "first" },
      { id: "second", after: ["first"] },
    ], new Set(["first", "second"]), async (hookId) => {
      execution.push(hookId);
      controller.abort();
    }, { signal: controller.signal });

    expect(execution).toEqual(["first"]);
    expect(audit.map(({ hookId, status }) => [hookId, status])).toEqual([
      ["first", "cancelled"],
      ["second", "cancelled"],
    ]);
  });
});
