import { describe, expect, it } from "vitest";
import { navItems } from "@/components/layout/Sidebar";

describe("manager-only visibility for preventive, calendar, and kanban modules", () => {
  it("restricts Preventive, Preventive Calendar, and Kanban navigation exclusively to gestor", () => {
    const restrictedPaths = [
      "/dashboard/preventive",
      "/dashboard/preventive/calendar",
      "/dashboard/kanban",
    ];

    for (const path of restrictedPaths) {
      const item = navItems.find((nav) => nav.href === path);
      expect(item).toBeDefined();
      expect(item?.roles).toEqual(["gestor"]);
    }
  });

  it("keeps standard corrective workflows available to operador and manutencao", () => {
    const newOrder = navItems.find((nav) => nav.href === "/dashboard/new-order");
    const orders = navItems.find((nav) => nav.href === "/dashboard/orders");

    expect(newOrder?.roles).toContain("operador");
    expect(newOrder?.roles).toContain("manutencao");
    expect(orders?.roles).toContain("manutencao");
  });
});