import { useEffect, useMemo, useState } from "react";
import { buildPreventiveWorklistPdf, downloadReport, getWorklistOrders } from "@/lib/maintenanceReports";
import { useToast } from "@/hooks/use-toast";
import { isInReleaseWindow } from "@/lib/preventiveSchedule";
import { Link, useSearchParams } from "react-router-dom";
import { BACKLOG_PERIOD_KEY, BACKLOG_PERIODS, normalizeBacklogPeriod, backlogPeriodRange, matchesBacklogPeriod, describeBacklogPeriod, type BacklogPeriod } from "@/lib/backlogPeriod";
import { Button } from "@/components/ui/button";
import { usePreventiveOrders } from "@/hooks/usePreventiveOrders";
import { useMachines, useSectors } from "@/hooks/useData";
import {
  PREVENTIVE_MAINTENANCE_LABELS,
  PREVENTIVE_ORDER_TYPE_LABELS,
  PREVENTIVE_PRIORITY_LABELS,
  PREVENTIVE_PRIORITY_WEIGHT,
  PreventiveMaintenanceType,
  PreventiveOrder,
  PreventiveOrderType,
  PreventivePriority,
  formatEstimatedMinutes,
  getPreventiveOrderDelayInfo,
} from "@/lib/preventiveOrders";
import { machineLabel } from "@/lib/machineLabel";
import { SectorMultiSelect } from "@/components/technician/SectorMultiSelect";
import { PreventiveOrderCard } from "./PreventiveOrderCard";
import { PreventiveOrderDetailSheet } from "./PreventiveOrderDetailSheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ClipboardList, Factory, Loader2, Printer, Search } from "lucide-react";
import { usePersistedString, usePersistedStringArray } from "@/lib/persistedFilters";

const PREVENTIVE_TABS = ["pending_planning", "waiting_parts", "planned", "in_progress", "completed"] as const;
const ORDER_TYPES: readonly ("all" | PreventiveOrderType)[] = ["all", "backlog", "planned_corrective", "environmental_deviation", "safety_deviation", "preventive"];
const MAINT_TYPES: readonly ("all" | PreventiveMaintenanceType)[] = ["all", "electronic", "mechanical", "metalwork"];
const PRIORITIES: readonly ("all" | PreventivePriority)[] = ["all", "critical", "high", "medium", "low"];

export function PreventiveDashboard() {
  const { toast } = useToast();
  const { orders, loading, refetch } = usePreventiveOrders();
  const { sectors } = useSectors();
  const { machines } = useMachines(undefined, false);

  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const [activeTab, setActiveTab] = usePersistedString("cmms.preventive.tab", "pending_planning", PREVENTIVE_TABS);
  const [search, setSearch] = usePersistedString("cmms.preventive.search", "");
  const [sectorIds, setSectorIds] = usePersistedStringArray("cmms.preventive.sectors");
  const [typeFilter, setTypeFilter] = usePersistedString<"all" | PreventiveOrderType>("cmms.preventive.type", "all", ORDER_TYPES);
  const [maintFilter, setMaintFilter] = usePersistedString<"all" | PreventiveMaintenanceType>("cmms.preventive.maintType", "all", MAINT_TYPES);
  const [priorityFilter, setPriorityFilter] = usePersistedString<"all" | PreventivePriority>("cmms.preventive.priority", "all", PRIORITIES);
  const [now, setNow] = useState(() => new Date());
  const [params, setParams] = useSearchParams();
  const [savedPeriod] = useState(() => {
    try { return normalizeBacklogPeriod(JSON.parse(localStorage.getItem(BACKLOG_PERIOD_KEY) || "null")); }
    catch { return normalizeBacklogPeriod(null); }
  });
  const period = useMemo(() => params.has("period") ? normalizeBacklogPeriod({
    preset: params.get("period") as BacklogPeriod["preset"], from: params.get("from") || "", to: params.get("to") || "",
  }) : savedPeriod, [params, savedPeriod]);
  useEffect(() => {
    try { localStorage.setItem(BACKLOG_PERIOD_KEY, JSON.stringify(period)); } catch { /* Storage may be unavailable. */ }
  }, [period]);
  function changePeriod(next: BacklogPeriod) {
    setParams(previous => {
      const nextParams = new URLSearchParams(previous);
      nextParams.set("period", next.preset);
      if (next.preset === "custom") {
        nextParams.set("from", next.from);
        nextParams.set("to", next.to);
      } else {
        nextParams.delete("from");
        nextParams.delete("to");
      }
      return nextParams;
    }, { replace: true });
  }

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const machineMap = useMemo(() => new Map(machines.map((m) => [m.id, m])), [machines]);
  const sectorMap = useMemo(() => new Map(sectors.map((s) => [s.id, s.name])), [sectors]);

  const getSectorId = (o: PreventiveOrder) =>
    o.sector_id || (o.machine_id ? machineMap.get(o.machine_id)?.sector_id ?? null : null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (!matchesBacklogPeriod(o, period, now)) return false;
      if (o.order_type === "preventive" && o.scheduled_date && (o.status === "planned" || o.status === "pending_planning") && !isInReleaseWindow(o.scheduled_date)) return false;
      if (typeFilter !== "all" && o.order_type !== typeFilter) return false;
      if (maintFilter !== "all" && o.maintenance_type !== maintFilter) return false;
      if (priorityFilter !== "all" && o.priority !== priorityFilter) return false;
      if (sectorIds.length > 0) {
        const sid = getSectorId(o);
        if (!sid || !sectorIds.includes(sid)) return false;
      }
      if (q) {
        const m = o.machine_id ? machineMap.get(o.machine_id) : null;
        const hay = `${o.title} ${o.description} ${o.machine_number || ""} ${m?.model || ""} ${o.opener_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [orders, typeFilter, maintFilter, priorityFilter, sectorIds, search, machineMap, period, now]);

  const sortPriorityThenOldest = (a: PreventiveOrder, b: PreventiveOrder) => {
    const pw = PREVENTIVE_PRIORITY_WEIGHT[a.priority] - PREVENTIVE_PRIORITY_WEIGHT[b.priority];
    if (pw !== 0) return pw;
    return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
  };

  const pendingOrders = useMemo(
    () => filtered.filter((o) => o.status === "pending_planning").sort(sortPriorityThenOldest),
    [filtered]
  );
  const waitingPartsOrders = useMemo(
    () =>
      filtered
        .filter((o) => o.status === "waiting_parts")
        .sort((a, b) => {
          if (a.parts_expected_date && b.parts_expected_date) {
            const cmp = a.parts_expected_date.localeCompare(b.parts_expected_date);
            if (cmp !== 0) return cmp;
          } else if (a.parts_expected_date) {
            return -1;
          } else if (b.parts_expected_date) {
            return 1;
          }
          return sortPriorityThenOldest(a, b);
        }),
    [filtered]
  );
  const plannedOrders = useMemo(
    () => filtered.filter((o) => o.status === "planned").sort(sortPriorityThenOldest),
    [filtered]
  );
  const inProgressOrders = useMemo(
    () => filtered.filter((o) => o.status === "in_progress").sort(sortPriorityThenOldest),
    [filtered]
  );
  const completedOrders = useMemo(
    () =>
      filtered
        .filter((o) => o.status === "completed" || o.status === "canceled")
        .sort((a, b) => new Date(b.finished_at || b.updated_at).getTime() - new Date(a.finished_at || a.updated_at).getTime()),
    [filtered]
  );

  const plannedTotalMinutes = useMemo(
    () => plannedOrders.reduce((acc, o) => acc + (o.estimated_minutes || 0), 0),
    [plannedOrders]
  );
  const waitingPartsOverdueCount = useMemo(
    () => waitingPartsOrders.filter((o) => getPreventiveOrderDelayInfo(o, now).isPartsOverdue).length,
    [waitingPartsOrders, now]
  );
  const plannedOverdueCount = useMemo(
    () => plannedOrders.filter((o) => getPreventiveOrderDelayInfo(o, now).isDateOverdue).length,
    [plannedOrders, now]
  );
  const inProgressExceededCount = useMemo(
    () => inProgressOrders.filter((o) => getPreventiveOrderDelayInfo(o, now).isTimeExceeded).length,
    [inProgressOrders, now]
  );
  const completedExceededCount = useMemo(
    () => completedOrders.filter((o) => getPreventiveOrderDelayInfo(o, now).isTimeExceeded).length,
    [completedOrders, now]
  );

  const selectedOrder = orders.find((o) => o.id === selectedOrderId) ?? null;

  async function printWorklist() {
    try {
      const filters = [
        `Período: ${describeBacklogPeriod(period, now)} (ativas: abertura ou programação; concluídas: encerramento)`,
        `Setores: ${sectorIds.length ? sectorIds.map(id => sectorMap.get(id) || id).join(", ") : "Todos"}`,
        `Tipo: ${typeFilter === "all" ? "Todos" : PREVENTIVE_ORDER_TYPE_LABELS[typeFilter]}`,
        `Especialidade: ${maintFilter === "all" ? "Todas" : PREVENTIVE_MAINTENANCE_LABELS[maintFilter]}`,
        `Prioridade: ${priorityFilter === "all" ? "Todas" : PREVENTIVE_PRIORITY_LABELS[priorityFilter]}`,
        `Busca: ${search.trim() || "Sem busca"}`,
        "Inclui os três status, independente da aba selecionada",
      ].join(" | ");
      await downloadReport(buildPreventiveWorklistPdf(filtered, machines, sectors, filters), "Roteiro_Ordens_a_Fazer");
    } catch {
      toast({ title: "Não foi possível gerar o roteiro", variant: "destructive" });
    }
  }

  function openOrder(order: PreventiveOrder) {
    setSelectedOrderId(order.id);
    setSheetOpen(true);
  }

  function renderGrouped(list: PreventiveOrder[], emptyText: string) {
    if (list.length === 0) {
      return (
        <div className="text-center py-12">
          <ClipboardList className="w-14 h-14 mx-auto text-muted-foreground/40 mb-3" />
          <p className="text-muted-foreground">{emptyText}</p>
        </div>
      );
    }

    const bySector = new Map<string, PreventiveOrder[]>();
    for (const o of list) {
      const key = getSectorId(o) || "none";
      const arr = bySector.get(key) ?? [];
      arr.push(o);
      bySector.set(key, arr);
    }

    const groups: { id: string; name: string; items: PreventiveOrder[] }[] = [];
    for (const s of sectors) {
      const items = bySector.get(s.id);
      if (items?.length) groups.push({ id: s.id, name: s.name, items });
    }
    const ungrouped = bySector.get("none");
    if (ungrouped?.length) groups.push({ id: "none", name: "Sem setor", items: ungrouped });

    return (
      <div className="space-y-6">
        {groups.map((g) => (
          <section key={g.id} className="space-y-3">
            <div className="flex items-center gap-2 border-b border-border pb-2">
              <Factory className="w-4 h-4 text-primary" />
              <h2 className="text-base font-bold uppercase tracking-tight">{g.name}</h2>
              <span className="text-xs text-muted-foreground">({g.items.length})</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {g.items.map((o) => {
                const m = o.machine_id ? machineMap.get(o.machine_id) : null;
                const mText = m ? machineLabel(m) : o.machine_number || "Geral do setor";
                return (
                  <PreventiveOrderCard
                    key={o.id}
                    order={o}
                    machineLabelText={mText}
                    sectorNameText={sectorMap.get(getSectorId(o) || "")}
                    now={now}
                    onClick={() => openOrder(o)}
                  />
                );
              })}
            </div>
          </section>
        ))}
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight">Backlog</h1>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={printWorklist} disabled={!getWorklistOrders(filtered).length}>
            <Printer className="w-4 h-4 mr-2" /> Imprimir Roteiro / A Fazer
          </Button>
          <Button asChild variant="outline"><Link to="/dashboard/preventive/calendar">Calendário de Preventivas</Link></Button>
        </div>
      </div>

      <div className="industrial-card p-3 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">Período de análise</span>
          <Select value={period.preset} onValueChange={preset => changePeriod({ ...period, preset: preset as BacklogPeriod["preset"] })}>
            <SelectTrigger aria-label="Período de análise" className="w-[180px] h-9"><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.entries(BACKLOG_PERIODS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
            </SelectContent>
          </Select>
          {period.preset === "custom" && <>
            <label className="flex items-center gap-2 text-xs">De<Input aria-label="Data inicial" type="date" value={period.from} max={period.to || undefined} onChange={e => changePeriod({ ...period, from: e.target.value })} className="w-[165px] h-9" /></label>
            <label className="flex items-center gap-2 text-xs">Até<Input aria-label="Data final" type="date" value={period.to} min={period.from || undefined} onChange={e => changePeriod({ ...period, to: e.target.value })} className="w-[165px] h-9" /></label>
          </>}
          <span className="text-xs text-muted-foreground">{describeBacklogPeriod(period, now)}</span>
        </div>
        <p className="text-xs text-muted-foreground">Ordens ativas: abertura ou data programada no período. Concluídas: data de encerramento. Para ver pendências antigas, selecione Todo o Período.</p>
        {period.preset === "custom" && !backlogPeriodRange(period, now) && <p role="alert" className="text-xs text-destructive">Selecione as duas datas, com a data final igual ou posterior à inicial.</p>}
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="industrial-card p-3.5">
          <p className="text-xs uppercase text-muted-foreground font-semibold">Aguard. Planejamento</p>
          <p className="text-2xl font-bold text-amber-400 mt-1">{pendingOrders.length}</p>
        </div>
        <div className="industrial-card p-3.5">
          <p className="text-xs uppercase text-muted-foreground font-semibold">Aguard. Peças</p>
          <p className="text-2xl font-bold text-status-open mt-1">{waitingPartsOrders.length}</p>
          {waitingPartsOverdueCount > 0 && (
            <p className="text-xs font-semibold text-destructive mt-1">
              {waitingPartsOverdueCount} com prazo vencido
            </p>
          )}
        </div>
        <div className="industrial-card p-3.5">
          <p className="text-xs uppercase text-muted-foreground font-semibold">Liberadas</p>
          <p className="text-2xl font-bold text-primary mt-1">
            {plannedOrders.length}
            {plannedTotalMinutes > 0 && (
              <span className="text-xs font-normal text-muted-foreground ml-2">
                ({formatEstimatedMinutes(plannedTotalMinutes)})
              </span>
            )}
          </p>
          {plannedOverdueCount > 0 && (
            <p className="text-xs font-semibold text-destructive mt-1">
              {plannedOverdueCount} com data vencida
            </p>
          )}
        </div>
        <div className="industrial-card p-3.5">
          <p className="text-xs uppercase text-muted-foreground font-semibold">Em Andamento</p>
          <p className="text-2xl font-bold text-status-progress mt-1">{inProgressOrders.length}</p>
          {inProgressExceededCount > 0 && (
            <p className="text-xs font-semibold text-destructive mt-1">
              {inProgressExceededCount} com tempo excedido
            </p>
          )}
        </div>
        <div className="industrial-card p-3.5">
          <p className="text-xs uppercase text-muted-foreground font-semibold">Concluídas</p>
          <p className="text-2xl font-bold text-status-closed mt-1">{completedOrders.length}</p>
          {completedExceededCount > 0 && (
            <p className="text-xs font-semibold text-status-open mt-1">
              {completedExceededCount} acima do previsto
            </p>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="industrial-card p-2.5 flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Buscar título, máquina ou descrição..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 h-8 text-sm"
          />
        </div>
        <SectorMultiSelect sectors={sectors} selected={sectorIds} onChange={setSectorIds} />
        <Select value={typeFilter} onValueChange={(v) => setTypeFilter(v as "all" | PreventiveOrderType)}>
          <SelectTrigger className="w-[190px] h-8 text-xs"><SelectValue placeholder="Classificação" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos os tipos</SelectItem>
            {(Object.keys(PREVENTIVE_ORDER_TYPE_LABELS) as PreventiveOrderType[]).map((k) => (
              <SelectItem key={k} value={k}>{PREVENTIVE_ORDER_TYPE_LABELS[k]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={maintFilter} onValueChange={(v) => setMaintFilter(v as "all" | PreventiveMaintenanceType)}>
          <SelectTrigger className="w-[145px] h-8 text-xs"><SelectValue placeholder="Área" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas as áreas</SelectItem>
            {(Object.keys(PREVENTIVE_MAINTENANCE_LABELS) as PreventiveMaintenanceType[]).map((k) => (
              <SelectItem key={k} value={k}>{PREVENTIVE_MAINTENANCE_LABELS[k]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={priorityFilter} onValueChange={(v) => setPriorityFilter(v as "all" | PreventivePriority)}>
          <SelectTrigger className="w-[125px] h-8 text-xs"><SelectValue placeholder="Prioridade" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas prior.</SelectItem>
            {(Object.keys(PREVENTIVE_PRIORITY_LABELS) as PreventivePriority[]).map((k) => (
              <SelectItem key={k} value={k}>{PREVENTIVE_PRIORITY_LABELS[k]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Workflow Tabs */}
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as (typeof PREVENTIVE_TABS)[number])} className="w-full">
        <TabsList className="grid w-full grid-cols-2 sm:grid-cols-5 h-auto gap-1 p-1">
          <TabsTrigger value="pending_planning" className="text-xs sm:text-sm py-1.5">
            Planejar ({pendingOrders.length})
          </TabsTrigger>
          <TabsTrigger value="waiting_parts" className="text-xs sm:text-sm py-1.5">
            Aguard. Peças ({waitingPartsOrders.length})
          </TabsTrigger>
          <TabsTrigger value="planned" className="text-xs sm:text-sm py-1.5">
            Liberadas ({plannedOrders.length})
          </TabsTrigger>
          <TabsTrigger value="in_progress" className="text-xs sm:text-sm py-1.5">
            Em Andamento ({inProgressOrders.length})
          </TabsTrigger>
          <TabsTrigger value="completed" className="text-xs sm:text-sm py-1.5">
            Concluídas ({completedOrders.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="pending_planning" className="mt-4">
          {renderGrouped(pendingOrders, "Nenhuma ordem aguardando planejamento.")}
        </TabsContent>
        <TabsContent value="waiting_parts" className="mt-4">
          {renderGrouped(waitingPartsOrders, "Nenhuma ordem aguardando compra de peças.")}
        </TabsContent>
        <TabsContent value="planned" className="mt-4">
          {renderGrouped(plannedOrders, "Nenhuma ordem liberada aguardando execução.")}
        </TabsContent>
        <TabsContent value="in_progress" className="mt-4">
          {renderGrouped(inProgressOrders, "Nenhuma ordem em andamento no momento.")}
        </TabsContent>
        <TabsContent value="completed" className="mt-4">
          {renderGrouped(completedOrders, "Nenhuma ordem concluída encontrada.")}
        </TabsContent>
      </Tabs>

      <PreventiveOrderDetailSheet
        order={selectedOrder}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        sectors={sectors}
        machines={machines}
        onUpdate={refetch}
      />
    </div>
  );
}