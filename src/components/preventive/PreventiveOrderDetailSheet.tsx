import { useEffect, useState } from "react";
import type jsPDF from "jspdf";
import { buildPreventiveOrderPdf, downloadReport } from "@/lib/maintenanceReports";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { getActiveOrderConsumptions, type KanbanMovement, type KanbanPart, type KanbanCabinet } from "@/lib/kanbanParts";
import type { PreventiveWorkLog } from "@/lib/preventiveOrders";
import { PERIODICITIES } from "@/lib/preventiveSchedule";
import { format, parseISO } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { useAppAuth } from "@/hooks/useAppAuth";
import { usePreventiveWorkLogs } from "@/hooks/usePreventiveOrders";
import type { Machine, Sector } from "@/hooks/useData";
import {
  PREVENTIVE_MAINTENANCE_LABELS,
  PREVENTIVE_ORDER_TYPE_LABELS,
  PREVENTIVE_PRIORITY_LABELS,
  PREVENTIVE_STATUS_LABELS,
  PreventiveOrder,
  formatEstimatedMinutes,
  getPreventiveOrderDelayInfo,
} from "@/lib/preventiveOrders";
import { machineLabel } from "@/lib/machineLabel";
import { SapStatusBadge } from "@/components/shared/SapStatusBadge";
import { PreventiveEditForm } from "./PreventiveEditForm";
import { PreventivePlanningCard } from "./PreventivePlanningCard";
import { PreventiveWorkPanel } from "./PreventiveWorkPanel";
import { OrderKanbanPartsPanel } from "@/components/kanban/OrderKanbanPartsPanel";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { AlertTriangle, Package, Pencil, Printer, ShoppingCart, TimerOff, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDateTime } from "@/lib/dateUtils";

interface PreventiveOrderDetailSheetProps {
  order: PreventiveOrder | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sectors: Sector[];
  machines: Machine[];
  onUpdate: () => void;
}

export function PreventiveOrderDetailSheet({
  order,
  open,
  onOpenChange,
  sectors,
  machines,
  onUpdate,
}: PreventiveOrderDetailSheetProps) {
  const { role } = useAppAuth();
  const { toast } = useToast();
  const { workLogs, refetch: refetchLogs } = usePreventiveWorkLogs(order?.id);
  const [editMode, setEditMode] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [readyPdf, setReadyPdf] = useState<{ orderId: string; doc: jsPDF } | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (!open || order?.status !== "in_progress") return;
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, [open, order?.status, order?.id]);

  useEffect(() => {
    if (order) {
      setEditMode(false);
    }
  }, [order?.id]);

  if (!order) return null;

  const machine = machines.find((m) => m.id === order.machine_id);
  const sector = sectors.find((s) => s.id === (order.sector_id || machine?.sector_id));
  const canEdit = role === "manutencao" || role === "gestor";
  const canDelete = role === "gestor";
  const delay = getPreventiveOrderDelayInfo(order, now);
  const durationText =
    delay.durationMinutes === null
      ? null
      : delay.durationMinutes === 0
        ? "< 1min"
        : formatEstimatedMinutes(delay.durationMinutes);

  async function handlePrint() {
    if (!order) return;
    setPrinting(true);
    try {
      if (readyPdf?.orderId === order.id) {
        await downloadReport(readyPdf.doc, `OS_${order.order_type}_${order.id.slice(0, 8)}`);
        setReadyPdf(null);
        return;
      }
      const [logsResult, movementsResult] = await Promise.all([
        fetchAllRows((from, to) => supabase.from("preventive_work_logs").select("*").eq("order_id", order.id).order("started_at").order("id").range(from, to)),
        fetchAllRows((from, to) => supabase.from("kanban_movements").select("*").eq("preventive_order_id", order.id).order("created_at").order("id").range(from, to)),
      ]);
      if (logsResult.error) throw logsResult.error;
      if (movementsResult.error) throw movementsResult.error;
      const movements = (movementsResult.data || []) as KanbanMovement[];
      const ids = [...new Set(getActiveOrderConsumptions(movements).map(m => m.part_id))];
      let parts: KanbanPart[] = [];
      let cabinets: KanbanCabinet[] = [];
      if (ids.length) {
        const partsResult = await fetchAllRows((from, to) => supabase.from("kanban_parts").select("*").in("id", ids).order("id").range(from, to));
        if (partsResult.error) throw partsResult.error;
        parts = (partsResult.data || []) as KanbanPart[];
        const cabinetIds = [...new Set(parts.map(p => p.cabinet_id).filter((id): id is string => Boolean(id)))];
        if (cabinetIds.length) {
          const result = await fetchAllRows((from, to) => supabase.from("kanban_cabinets").select("*").in("id", cabinetIds).order("id").range(from, to));
          if (result.error) throw result.error;
          cabinets = (result.data || []) as KanbanCabinet[];
        }
      }
      const doc = buildPreventiveOrderPdf(order, machines, sectors, (logsResult.data || []) as PreventiveWorkLog[], movements, parts, cabinets);
      if (matchMedia("(pointer: coarse)").matches) {
        setReadyPdf({ orderId: order.id, doc });
        toast({ title: "PDF pronto", description: "Toque em Baixar PDF para salvar ou compartilhar." });
      } else {
        await downloadReport(doc, `OS_${order.order_type}_${order.id.slice(0, 8)}`);
      }
    } catch {
      toast({ title: "Não foi possível gerar o PDF", description: "Confira a conexão e tente novamente.", variant: "destructive" });
    } finally {
      setPrinting(false);
    }
  }

  async function handleDelete() {
    if (!order) return;
    setDeleting(true);
    try {
      const { error } = await supabase.from("preventive_backlog_orders").delete().eq("id", order.id);
      if (error) throw error;
      toast({ title: "Ordem excluída" });
      onOpenChange(false);
      onUpdate();
    } catch (error: unknown) {
      const msg = error && typeof error === "object" && "message" in error ? String((error as { message: unknown }).message) : "Falha";
      toast({ title: "Erro ao excluir", description: msg, variant: "destructive" });
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-xl overflow-y-auto space-y-5">
        <SheetHeader className="space-y-2 pr-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              <span className="status-badge bg-primary/15 text-primary border border-primary/40">
                {PREVENTIVE_ORDER_TYPE_LABELS[order.order_type]}
              </span>
              <span
                className={cn(
                  "status-badge border",
                  order.status === "waiting_parts"
                    ? "bg-status-open/15 text-status-open border-status-open/50"
                    : "bg-secondary text-foreground border-border"
                )}
              >
                {PREVENTIVE_STATUS_LABELS[order.status]}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {role === "gestor" && !editMode && (
                <Button size="sm" variant="outline" onClick={handlePrint} disabled={printing}>
                  <Printer className="w-3.5 h-3.5 mr-1" />
                  {printing ? "Gerando PDF..." : readyPdf?.orderId === order.id ? "Baixar PDF" : "Imprimir Ordem / PDF"}
                </Button>
              )}
              {canEdit && !editMode && (
                <Button size="sm" variant="outline" onClick={() => setEditMode(true)}>
                  <Pencil className="w-3.5 h-3.5 mr-1" /> Editar Tudo
                </Button>
              )}
              {canDelete && !editMode && (
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button size="icon" variant="ghost" className="text-destructive h-8 w-8" disabled={deleting}>
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Excluir ordem?</AlertDialogTitle>
                      <AlertDialogDescription>Essa ação remove a ordem e seus apontamentos permanentemente.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancelar</AlertDialogCancel>
                      <AlertDialogAction onClick={handleDelete}>Excluir</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              )}
            </div>
          </div>
          <SheetTitle className="text-left text-xl leading-snug">{order.title}</SheetTitle>
        </SheetHeader>

        {editMode ? (
          <PreventiveEditForm
            order={order}
            sectors={sectors}
            machines={machines}
            onSaved={() => {
              setEditMode(false);
              onUpdate();
            }}
            onCancel={() => setEditMode(false)}
          />
        ) : (
          <div className="space-y-4">
            {/* Planning & Release Card when awaiting planning or waiting for parts */}
            {(order.status === "pending_planning" || order.status === "waiting_parts") && canEdit && (
              <PreventivePlanningCard order={order} onUpdate={onUpdate} />
            )}

            <div className="industrial-card p-4 space-y-3">
              <h3 className="text-sm font-semibold">Datas e Horários da Ordem</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div><span className="text-xs text-muted-foreground block">Aberta em</span><span>{formatDateTime(order.created_at)}</span></div>
                <div><span className="text-xs text-muted-foreground block">Iniciada em</span><span>{order.started_at ? formatDateTime(order.started_at) : "Não iniciada"}</span></div>
                <div><span className="text-xs text-muted-foreground block">Encerrada em</span><span>{order.finished_at ? formatDateTime(order.finished_at) : order.status === "canceled" ? "Ordem cancelada" : "Não encerrada"}</span></div>
              </div>
              <p className="text-xs text-muted-foreground">O início corresponde à entrada do primeiro manutentor; o encerramento, à conclusão da ordem.</p>
            </div>

            {/* Core details */}
            {(delay.isDateOverdue || delay.isTimeExceeded || delay.isPartsOverdue) && (
              <div
                className={cn(
                  "rounded-lg border p-3 space-y-1.5 text-xs",
                  delay.isDateOverdue || delay.isPartsOverdue || order.status === "in_progress"
                    ? "border-destructive/50 bg-destructive/10"
                    : "border-status-open/50 bg-status-open/10"
                )}
              >
                {delay.isPartsOverdue && order.parts_expected_date && (
                  <p className="flex items-center gap-2 font-semibold text-destructive">
                    <ShoppingCart className="w-4 h-4 shrink-0" />
                    Prazo de chegada das peças vencido há {delay.partsDaysOverdue} dia(s) (previsto para {format(parseISO(order.parts_expected_date), "dd/MM/yyyy")}).
                  </p>
                )}
                {delay.isDateOverdue && order.scheduled_date && (
                  <p className="flex items-center gap-2 font-semibold text-destructive">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    Data planejada vencida há {delay.daysOverdue} dia(s) (prevista para {format(parseISO(order.scheduled_date), "dd/MM/yyyy")}).
                  </p>
                )}
                {delay.isTimeExceeded && order.estimated_minutes && durationText && (
                  <p className={cn("flex items-center gap-2 font-semibold", order.status === "in_progress" ? "text-destructive" : "text-status-open")}>
                    <TimerOff className="w-4 h-4 shrink-0" />
                    Tempo estipulado ultrapassado em +{formatEstimatedMinutes(delay.overtimeMinutes)} (previsto {formatEstimatedMinutes(order.estimated_minutes)} · {order.status === "completed" ? "real" : "decorrido"} {durationText} · {delay.percentOfEstimate}%).
                  </p>
                )}
              </div>
            )}
            {order.scheduled_date && <div className="border-y border-border py-3 text-sm flex flex-wrap justify-between gap-2"><span>Programada: <strong>{format(parseISO(order.scheduled_date), "dd/MM/yyyy")}</strong></span><span>{order.periodicity ? PERIODICITIES[order.periodicity].label : "Única"}</span></div>}
            <div className="industrial-card p-4 space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="text-xs text-muted-foreground block">Setor</span>
                  <span className="font-semibold">{sector?.name || "—"}</span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">Equipamento</span>
                  <span className="font-mono font-semibold">{machine ? machineLabel(machine) : order.machine_number || "Geral do setor"}</span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">Tipo de Manutenção</span>
                  <span className="font-semibold">{PREVENTIVE_MAINTENANCE_LABELS[order.maintenance_type]}</span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">Prioridade</span>
                  <span className="font-semibold">{PREVENTIVE_PRIORITY_LABELS[order.priority]}</span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">Tempo Estimado</span>
                  <span className="font-semibold text-primary">{formatEstimatedMinutes(order.estimated_minutes)}</span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">Solicitante</span>
                  <span className="font-semibold">{order.opener_name} ({order.opener_registry})</span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">Material para Execução</span>
                  <span
                    className={cn(
                      "font-semibold",
                      order.has_materials === true
                        ? "text-status-closed"
                        : order.has_materials === false
                          ? "text-status-open"
                          : "text-muted-foreground"
                    )}
                  >
                    {order.has_materials === true
                      ? "Disponível"
                      : order.has_materials === false
                        ? "Aguardando compra"
                        : "Não verificado"}
                  </span>
                </div>
                {order.parts_expected_date && (
                  <div>
                    <span className="text-xs text-muted-foreground block">Prazo Chegada Peças</span>
                    <span className={cn("font-semibold", delay.isPartsOverdue ? "text-destructive" : "text-status-open")}>
                      {format(parseISO(order.parts_expected_date), "dd/MM/yyyy")}
                    </span>
                  </div>
                )}
              </div>

              {order.estimated_minutes && durationText && delay.percentOfEstimate !== null && (
                <div className="pt-2 border-t border-border space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-muted-foreground font-medium">Aderência ao Tempo Estipulado</span>
                    <span
                      className={cn(
                        "font-semibold",
                        delay.isTimeExceeded
                          ? order.status === "in_progress"
                            ? "text-destructive"
                            : "text-status-open"
                          : order.status === "completed"
                            ? "text-status-closed"
                            : "text-status-progress"
                      )}
                    >
                      {order.status === "completed" ? "Real" : "Decorrido"}: {durationText} / {formatEstimatedMinutes(order.estimated_minutes)} ({delay.percentOfEstimate}%)
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                    <div
                      className={cn(
                        "h-full rounded-full transition-all",
                        delay.isTimeExceeded
                          ? order.status === "in_progress"
                            ? "bg-destructive"
                            : "bg-status-open"
                          : order.status === "completed"
                            ? "bg-status-closed"
                            : "bg-status-progress"
                      )}
                      style={{ width: `${Math.min(100, delay.percentOfEstimate)}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="pt-2 border-t border-border">
                <span className="text-xs text-muted-foreground block mb-1">Descrição da Atividade</span>
                <p className="whitespace-pre-wrap text-foreground">{order.description}</p>
              </div>

              {order.materials_needed && (
                <div className="pt-2 border-t border-border">
                  <span className="text-xs text-muted-foreground flex items-center gap-1 mb-1">
                    <Package className="w-3.5 h-3.5" /> Peças / Materiais Necessários
                  </span>
                  <p className="whitespace-pre-wrap text-foreground">{order.materials_needed}</p>
                </div>
              )}

              {order.solution_description && (
                <div className="pt-2 border-t border-border">
                  <span className="text-xs text-emerald-400 block mb-1">Serviço Realizado</span>
                  <p className="whitespace-pre-wrap text-foreground">{order.solution_description}</p>
                </div>
              )}

              <div className="pt-2 border-t border-border flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">Integração SAP</span>
                {order.status === "completed" ? (
                  <SapStatusBadge
                    status={order.sap_sync_status}
                    notificationNumber={order.sap_notification_number}
                    syncMessage={order.sap_sync_message}
                  />
                ) : (
                  <span className="text-xs text-muted-foreground">Lançamento no SAP somente ao concluir</span>
                )}
              </div>
            </div>

            {/* Technician Execution & Work Logs */}
            <PreventiveWorkPanel
              order={order}
              workLogs={workLogs}
              sector={sector}
              onUpdate={() => {
                refetchLogs();
                onUpdate();
              }}
            />

            {/* Kanban Parts Consumption */}
            <OrderKanbanPartsPanel
              orderId={order.id}
              orderType={order.order_type === "preventive" ? "preventive" : "backlog"}
              machineId={order.machine_id}
              canEdit={order.status !== "completed" && order.status !== "canceled"}
            />
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}