// oxlint-disable effecttsgo/node-builtin-import -- lit les sources de T3 où la barre est branchée.
// [Atlas] A42 : protège la barre des tâches planifiées (modèles, groupes, liste normale, branchements).
import * as NodeFS from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import { moveSelection, newerModel, versionOf } from "./models";
import {
  durationLabel,
  groupTasks,
  runsByTask,
  titleInProject,
  whenLabel,
  withoutScheduledRuns,
} from "./tasks";

const effort = (currentValue: string, ids = ["low", "medium", "high", "xhigh"]) => ({
  optionDescriptors: [
    {
      id: "effort",
      label: "Effort",
      type: "select",
      options: ids.map((id) => ({ id, label: id, isDefault: id === currentValue })),
    },
  ],
});
const model = (slug: string, capabilities: unknown = null, isCustom = false) =>
  ({ slug, name: slug, isCustom, capabilities }) as never;
const claude = [
  model("claude-opus-5-5", effort("medium")),
  model("claude-opus-5-6", effort("medium")),
  model("claude-opus-5-20260101"),
  model("claude-sonnet-5-5", effort("high")),
  model("claude-sonnet-5-6", effort("medium")),
  model("claude-opus-9-9", null, true),
];

describe("modèles", () => {
  it("propose la version suivante de la même famille, jamais une autre", () => {
    expect(newerModel(claude, "claude-opus-5-5")?.slug).toBe("claude-opus-5-6");
    expect(newerModel(claude, "claude-sonnet-5-5")?.slug).toBe("claude-sonnet-5-6");
    expect(newerModel(claude, "claude-opus-5-6")).toBeNull();
    const codex = [model("gpt-6.2-sol"), model("gpt-6.1-terra"), model("gpt-6.3-astra")];
    expect(newerModel(codex, "gpt-6.2-sol")).toBeNull();
    expect(newerModel(codex, "gpt-6.1-sol")?.slug).toBe("gpt-6.2-sol");
    expect(newerModel(codex, "default")).toBeNull();
    expect(versionOf("claude-opus-5-6")).toBe("5.6");
  });
  it("garde l'effort, même celui qui venait du défaut de l'ancien modèle", () => {
    const provider = { driver: "claudeAgent", models: claude } as never;
    const next = claude[4]!;
    const move = (options?: unknown) =>
      moveSelection(
        { instanceId: "a", model: "claude-sonnet-5-5", ...(options ? { options } : {}) } as never,
        provider,
        next,
      );
    expect(move()).toEqual({
      instanceId: "a",
      model: "claude-sonnet-5-6",
      options: [{ id: "effort", value: "high" }],
    });
    expect(
      move([
        { id: "effort", value: "xhigh" },
        { id: "fastMode", value: false },
      ]).options,
    ).toEqual([{ id: "effort", value: "xhigh" }]);
  });
});

const task = (id: string, type: string, more: object = {}) =>
  ({
    id,
    schedule: { type },
    nextRunAt: "2027-01-02T20:00:00Z",
    lastRunAt: null,
    ...more,
  }) as never;
const run = (taskId: string, threadId: string) => ({
  taskId,
  threadId,
  startedAt: "2027-01-01T20:00:00Z",
  completedAt: "2027-01-01T20:36:00Z",
  status: "completed",
});

describe("tâches", () => {
  it("range par déclencheur, et sort une tâche unique déjà partie", () => {
    const groups = groupTasks(
      [
        task("daily", "fixed_time"),
        task("gated", "interval", { gateScript: "x" }),
        task("order", "interval"),
        task("hook", "webhook"),
        task("later", "once"),
        task("gone", "once", { nextRunAt: null, lastRunAt: "2026-12-01T00:00:00Z" }),
        task("missed", "once", { nextRunAt: null }),
      ],
      { order: { onOrder: true } },
    );
    const ids = (list: ReadonlyArray<{ id: string }>) => list.map(({ id }) => id);
    expect(ids(groups.recurring)).toEqual(["daily"]);
    expect(ids(groups.condition)).toEqual(["gated", "order", "hook"]);
    expect(ids(groups.once)).toEqual(["later", "missed"]);
  });
  it("retire du titre le nom du projet, déjà dit par l'icône", () => {
    expect(titleInProject("Redline — lot quotidien", "Redline Editions")).toBe("Lot quotidien");
    expect(titleInProject("File Drawer : passe", "The File Drawer")).toBe("Passe");
    expect(titleInProject("Dictionnaire : passe", "Central")).toBe("Dictionnaire : passe");
    expect(titleInProject("Préparer la mise à jour", "Atlas")).toBe("Préparer la mise à jour");
  });
  it("une session reprise à chaque passage n'apparaît qu'une fois", () => {
    expect(runsByTask([run("a", "t"), run("a", "t"), run("a", "u")]).get("a")).toHaveLength(2);
  });
  it("écrit l'heure et la durée en court", () => {
    const now = new Date(2027, 0, 1, 18, 0).getTime();
    const at = (day: number, month = 0) => new Date(2027, month, day, 21, 0).toISOString();
    expect(whenLabel(at(1), now, false)).toBe("21:00");
    expect(whenLabel(at(2), now, false)).toBe("Sat 21:00");
    expect(whenLabel(at(15, 1), now, false)).toBe("15 Feb");
    expect(durationLabel(run("a", "t"))).toBe("36 min");
  });
});

describe("liste normale", () => {
  const thread = (id: string, more: object = {}) => ({
    id,
    pinnedAt: null,
    latestUserAuthoredMessageAt: null,
    lineage: { rootThreadId: id, relationshipToParent: null },
    status: "ready",
    ...more,
  });
  it("cache les sessions récurrentes, sauf celles qui ont besoin de Louis ou où il a écrit", () => {
    const threads = [
      thread("normal"),
      thread("daily"),
      thread("asks", { status: "input" }),
      thread("failed", { status: "failed" }),
      thread("answered", { latestUserAuthoredMessageAt: "2027-01-01T21:00:00Z" }),
      thread("pinned", { pinnedAt: "2027-01-01T21:00:00Z" }),
      thread("once"),
      thread("child", { lineage: { rootThreadId: "daily", relationshipToParent: "subagent" } }),
    ];
    const runs = ["daily", "asks", "failed", "answered", "pinned"].map((id) => run("r", id));
    const shown = withoutScheduledRuns(
      threads,
      [task("r", "fixed_time"), task("o", "once")],
      [...runs, run("o", "once")],
      (one) => one.status as never,
    );
    expect(shown.map(({ id }) => id)).toEqual([
      "normal",
      "asks",
      "failed",
      "answered",
      "pinned",
      "once",
    ]);
  });
});

it("la barre, le bouton et le panneau sont branchés dans T3", () => {
  const read = (path: string) =>
    NodeFS.readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  expect(read("components/AppSidebarLayout.tsx")).toContain("<ScheduledBar />");
  expect(read("components/Sidebar.tsx")).toContain("<ScheduledBarButton />");
  expect(read("components/Sidebar.tsx")).toContain("useWithoutScheduledRuns(");
  expect(read("components/sidebar/mainAppLocation.ts")).toContain("scheduled");
  expect(read("routeTree.gen.ts")).toContain("/_chat/scheduled");
});
