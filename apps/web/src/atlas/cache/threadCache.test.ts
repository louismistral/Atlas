// [Atlas] A16 : les conversations Codex récentes restent visibles dans Cache warm une heure.
import { describe, expect, it } from "vite-plus/test";
import { atlasThreadCacheLeftMs, atlasThreadCacheTtlMs } from "./threadCache";
import type { SidebarThreadSummary } from "../../types";

describe("sidebar cache estimate", () => {
  it("tracks new and active Codex threads for an hour", () => {
    const start = Date.parse("2026-01-01T12:00:00Z");
    const thread = {
      modelSelection: { instanceId: "codex" },
      createdAt: new Date(start).toISOString(),
      latestUserMessageAt: null,
      latestRun: null,
    } as SidebarThreadSummary;
    expect(atlasThreadCacheTtlMs(thread)).toBe(3_600_000);
    expect(atlasThreadCacheLeftMs(thread, start + 1_800_000)).toBe(1_800_000);
    expect(atlasThreadCacheLeftMs(thread, start + 3_600_000)).toBe(0);
    expect(
      atlasThreadCacheLeftMs(
        { ...thread, latestUserMessageAt: new Date(start + 500_000).toISOString() },
        start + 3_600_000,
      ),
    ).toBe(500_000);
  });
});
