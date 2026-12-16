import { describe, expect, it } from "vitest";
import { backlogPeriodRange, DEFAULT_BACKLOG_PERIOD, matchesBacklogPeriod, normalizeBacklogPeriod } from "@/lib/backlogPeriod";

const now = new Date(2026, 11, 16, 12);
const order = { status: "planned" as const, created_at: "2026-11-10T10:00:00", scheduled_date: null, finished_at: null, updated_at: "2026-12-16T10:00:00" };
describe("Backlog period rules", () => {
  it("defaults to the full current month, including future dates this month", () => {
    const period = normalizeBacklogPeriod(null);
    expect(period.preset).toBe("monthly");
    expect(backlogPeriodRange(period, now)?.start).toEqual(new Date(2026, 11, 1));
    expect(matchesBacklogPeriod({ ...order, created_at: "2026-12-31T23:59:59" }, period, now)).toBe(true);
    expect(matchesBacklogPeriod(order, period, now)).toBe(false);
  });
  it("includes active orders opened OR scheduled in the selected period", () => {
    expect(matchesBacklogPeriod({ ...order, scheduled_date: "2026-12-20" }, DEFAULT_BACKLOG_PERIOD, now)).toBe(true);
    expect(matchesBacklogPeriod({ ...order, created_at: "2026-12-01T00:00:00" }, DEFAULT_BACKLOG_PERIOD, now)).toBe(true);
  });
  it("filters completed orders by completion, not opening or schedule", () => {
    expect(matchesBacklogPeriod({ ...order, status: "completed", finished_at: "2026-12-05T09:00:00" }, DEFAULT_BACKLOG_PERIOD, now)).toBe(true);
    expect(matchesBacklogPeriod({ ...order, status: "completed", created_at: "2026-12-05T09:00:00", finished_at: "2027-01-01T00:00:00" }, DEFAULT_BACKLOG_PERIOD, now)).toBe(false);
  });
  it("uses cancellation update date only when no finish timestamp exists", () => {
    expect(matchesBacklogPeriod({ ...order, status: "canceled" }, DEFAULT_BACKLOG_PERIOD, now)).toBe(true);
    expect(matchesBacklogPeriod({ ...order, status: "completed" }, DEFAULT_BACKLOG_PERIOD, now)).toBe(false);
  });
  it("includes both full boundary days in a custom range", () => {
    const period = { preset: "custom" as const, from: "2026-12-10", to: "2026-12-12" };
    expect(matchesBacklogPeriod({ ...order, created_at: "2026-12-10T00:00:00" }, period, now)).toBe(true);
    expect(matchesBacklogPeriod({ ...order, created_at: "2026-12-12T23:59:59" }, period, now)).toBe(true);
    expect(matchesBacklogPeriod({ ...order, created_at: "2026-12-13T00:00:00" }, period, now)).toBe(false);
  });
  it("rejects incomplete or reversed custom ranges", () => {
    expect(backlogPeriodRange({ preset: "custom", from: "", to: "2026-12-12" }, now)).toBeUndefined();
    expect(matchesBacklogPeriod(order, { preset: "custom", from: "2026-12-12", to: "2026-12-10" }, now)).toBe(false);
  });
  it("shows old pending orders when All is selected and resets invalid presets", () => {
    expect(matchesBacklogPeriod(order, { preset: "all", from: "", to: "" }, now)).toBe(true);
    expect(normalizeBacklogPeriod({ preset: "bad" as never })).toEqual(DEFAULT_BACKLOG_PERIOD);
  });
});