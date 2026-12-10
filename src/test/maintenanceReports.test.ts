import { describe, expect, it } from "vitest";
import { getWorklistOrders, getCabinetInventory } from "@/lib/maintenanceReports";
import type { PreventiveOrder } from "@/lib/preventiveOrders";
import type { KanbanPart } from "@/lib/kanbanParts";

describe("maintenance report scope", () => {
  it("includes released, waiting-parts and in-progress orders only", () => {
    const orders = ["pending_planning", "planned", "waiting_parts", "in_progress", "completed", "canceled"].map((status, i) => ({ id: String(i), status } as PreventiveOrder));
    expect(getWorklistOrders(orders).map(o => o.id)).toEqual(["1", "2", "3"]);
  });
  it("preserves the already applied sector/type filters across status tabs", () => {
    const filtered = [{ id: "backlog-sector-a", status: "waiting_parts" }, { id: "preventive-sector-a", status: "planned" }] as PreventiveOrder[];
    expect(getWorklistOrders(filtered)).toEqual(filtered);
  });
  it("prints only the selected cabinet and retains identical part codes in different cabinets separately", () => {
    const parts = [{ id: "a", cabinet_id: "one", code: "001", current_quantity: 5 }, { id: "b", cabinet_id: "two", code: "001", current_quantity: 0 }, { id: "c", cabinet_id: "one", code: "002", current_quantity: 0 }] as KanbanPart[];
    expect(getCabinetInventory(parts, "one").map(p => [p.id, p.current_quantity])).toEqual([["a", 5], ["c", 0]]);
  });
});
