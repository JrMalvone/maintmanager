import jsPDF from "jspdf";
import autoTable, { type UserOptions } from "jspdf-autotable";
import { format, parseISO } from "date-fns";
import type { Machine, Sector } from "@/hooks/useData";
import { machineLabel } from "./machineLabel";
import { PERIODICITIES } from "./preventiveSchedule";
import { PREVENTIVE_ORDER_TYPE_LABELS, PREVENTIVE_STATUS_LABELS, PREVENTIVE_MAINTENANCE_LABELS, formatEstimatedMinutes, getPreventiveOrderDelayInfo, type PreventiveOrder, type PreventiveWorkLog } from "./preventiveOrders";
import { KANBAN_CATEGORY_LABELS, getActiveOrderConsumptions, getKanbanMissingQuantity, getKanbanTrafficLight, summarizeKanbanParts, type KanbanCabinet, type KanbanPart, type KanbanMovement } from "./kanbanParts";

const DARK: [number, number, number] = [30, 41, 59];
const dt = (value?: string | null, dateOnly = false) => value ? format(parseISO(value), dateOnly ? "dd/MM/yyyy" : "dd/MM/yyyy HH:mm") : "Não informado";
const safeName = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80);

function report(title: string, landscape = false) {
  const doc = new jsPDF({ format: "a4", unit: "mm", orientation: landscape ? "landscape" : "portrait" });
  const width = doc.internal.pageSize.getWidth();
  let y = 35;
  doc.setProperties({ title, author: "CMMS Industrial" });
  const table = (options: UserOptions) => {
    autoTable(doc, { theme: "grid", startY: y, margin: { top: 35, bottom: 18, left: 12, right: 12 }, styles: { fontSize: 8, cellPadding: 2.5, overflow: "linebreak" }, headStyles: { fillColor: DARK }, rowPageBreak: "avoid", ...options });
    y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
  };
  const section = (name: string, rows: string[][]) => table({ head: [[{ content: name, colSpan: 2 }]], body: rows, columnStyles: { 0: { cellWidth: 48, fontStyle: "bold", fillColor: [241, 245, 249] } } });
  const finish = () => {
    for (let page = 1; page <= doc.getNumberOfPages(); page++) {
      doc.setPage(page);
      doc.setFillColor(...DARK); doc.rect(0, 0, width, 27, "F");
      doc.setTextColor(255, 255, 255); doc.setFont("helvetica", "bold"); doc.setFontSize(13);
      doc.text(title, 12, 12); doc.setFont("helvetica", "normal"); doc.setFontSize(8);
      doc.text(`CMMS Industrial | Emitido em ${dt(new Date().toISOString())}`, 12, 21);
      doc.setTextColor(90, 90, 90); doc.text(`Página ${page} de ${doc.getNumberOfPages()}`, width - 12, doc.internal.pageSize.getHeight() - 8, { align: "right" });
    }
    return doc;
  };
  return { doc, table, section, finish };
}

export function getWorklistOrders(orders: PreventiveOrder[]) {
  return orders.filter(o => ["planned", "waiting_parts", "in_progress"].includes(o.status));
}

function orderIdentity(order: PreventiveOrder, machines: Machine[], sectors: Sector[]) {
  const machine = machines.find(m => m.id === order.machine_id);
  const sector = sectors.find(s => s.id === (order.sector_id || machine?.sector_id));
  return { machine, sector: sector?.name || "Sem setor", equipment: machine ? machineLabel(machine) : order.machine_number || "Geral do setor" };
}

function delayText(order: PreventiveOrder, now: Date) {
  const delay = getPreventiveOrderDelayInfo(order, now);
  return [delay.isDateOverdue ? `Data vencida: ${delay.daysOverdue} dia(s)` : "", delay.isTimeExceeded ? `Tempo excedido: +${formatEstimatedMinutes(delay.overtimeMinutes)}` : "", delay.isPartsOverdue ? `Peças atrasadas: ${delay.partsDaysOverdue} dia(s)` : ""].filter(Boolean).join("\n") || "Sem atraso";
}

export function buildPreventiveOrderPdf(order: PreventiveOrder, machines: Machine[], sectors: Sector[], logs: PreventiveWorkLog[], movements: KanbanMovement[], parts: Pick<KanbanPart, "id" | "code" | "description" | "cabinet_id">[], cabinets: Pick<KanbanCabinet, "id" | "name">[]) {
  const r = report(`Ficha de Ordem - ${PREVENTIVE_ORDER_TYPE_LABELS[order.order_type]}`);
  const identity = orderIdentity(order, machines, sectors);
  const delay = getPreventiveOrderDelayInfo(order, new Date());
  r.section("Identificação da Ordem", [["Código", order.id], ["Título", order.title], ["Status", PREVENTIVE_STATUS_LABELS[order.status]], ["Nota SAP", order.sap_notification_number || "Não lançada"], ["Abertura / Solicitante", `${dt(order.created_at)}\n${order.opener_name} - ${order.opener_registry}`]]);
  r.section("Equipamento e Setor", [["Setor", identity.sector], ["Equipamento", identity.equipment], ["Fabricante / Modelo", [identity.machine?.manufacturer, identity.machine?.model].filter(Boolean).join(" / ") || "Não informado"], ["Especialidade", PREVENTIVE_MAINTENANCE_LABELS[order.maintenance_type]], ["Centro de Trabalho", order.work_center || "Não informado"]]);
  r.section("Planejamento", [["Periodicidade", order.periodicity ? PERIODICITIES[order.periodicity].label : "Única"], ["Data programada", dt(order.scheduled_date, true)], ["Tempo estipulado", formatEstimatedMinutes(order.estimated_minutes)], ["Material disponível", order.has_materials === null ? "Não confirmado" : order.has_materials ? "Sim" : "Não"], ["Prazo das peças", dt(order.parts_expected_date, true)], ["Planejado por / Em", `${order.planned_by || "Não informado"}\n${dt(order.planned_at)}`], ["Alertas", delayText(order, new Date())]]);
  r.section("Escopo da Atividade", [["Descrição", order.description || "Não informado"], ["Materiais / Ferramentas", order.materials_needed || "Não informado"]]);
  r.section("Execução e Fechamento", [["Técnico", [order.technician_name, order.technician_registry].filter(Boolean).join(" - ") || "Não informado"], ["Início / Término", `${dt(order.started_at)} / ${dt(order.finished_at)}`], [order.finished_at ? "Tempo real" : "Tempo decorrido", delay.durationMinutes === null ? "Não iniciada" : `${Math.round(delay.durationMinutes)} min`], ["Mão de obra registrada", `${logs.reduce((sum, l) => sum + (l.duration_minutes || 0), 0)} min`], ["Solução", order.solution_description || "Não informado"], ["Outras peças utilizadas", order.spare_parts_used?.join(", ") || "Nenhuma informada"]]);
  const active = getActiveOrderConsumptions(movements);
  r.table({ head: [["Peças do Kanban", "Armário", "Quantidade"]], body: active.length ? active.map(m => { const part = parts.find(p => p.id === m.part_id); return [part ? `${part.code} - ${part.description}` : m.part_id, cabinets.find(c => c.id === part?.cabinet_id)?.name || "Não informado", String(m.quantity)]; }) : [["Nenhuma peça utilizada", "", ""]] });
  r.table({ head: [["Técnico / Matrícula", "Entrada", "Saída", "Duração", "Relato"]], body: logs.length ? logs.map(l => [[l.technician_name, l.technician_registry].filter(Boolean).join("\n"), dt(l.started_at), dt(l.ended_at), l.duration_minutes === null ? "Em andamento" : `${l.duration_minutes} min`, l.notes || ""]) : [["Sem apontamentos", "", "", "", ""]] });
  r.table({ head: [["Técnico responsável", "Gestor da manutenção"]], body: [["\n\nAssinatura: ______________________", "\n\nAssinatura: ______________________"]] });
  return r.finish();
}

export function buildPreventiveWorklistPdf(orders: PreventiveOrder[], machines: Machine[], sectors: Sector[], filterDescription: string, now = new Date()) {
  const selected = getWorklistOrders(orders);
  const r = report("Roteiro Operacional - Ordens a Fazer", true);
  r.section("Resumo e Filtros", [["Filtros aplicados", filterDescription], ["Total de ordens / Tempo estipulado", `${selected.length} ordens / ${formatEstimatedMinutes(selected.reduce((s, o) => s + (o.estimated_minutes || 0), 0))}`], ["Situação", `Em andamento: ${selected.filter(o => o.status === "in_progress").length} | Liberadas: ${selected.filter(o => o.status === "planned").length} | Aguardando peças: ${selected.filter(o => o.status === "waiting_parts").length}`]]);
  for (const [status, label] of [["in_progress", "Em Andamento"], ["planned", "Liberadas - Prontas para Execução"], ["waiting_parts", "Aguardando Compra de Peças"]]) {
    const list = selected.filter(o => o.status === status).sort((a, b) => (a.scheduled_date || a.parts_expected_date || a.created_at).localeCompare(b.scheduled_date || b.parts_expected_date || b.created_at) || a.id.localeCompare(b.id));
    r.table({ pageBreak: "avoid", head: [[{ content: `${label} (${list.length})`, colSpan: 7 }], ["OS / Tipo", "Setor / Equipamento", "Atividade / Materiais", "Programada / Prazo peças", "Estimado", "Responsável", "Alertas"]], body: list.length ? list.map(o => { const id = orderIdentity(o, machines, sectors); return [`${o.id.slice(0, 8)}\n${PREVENTIVE_ORDER_TYPE_LABELS[o.order_type]}`, `${id.sector}\n${id.equipment}`, `${o.title}\n${o.description}\nMateriais: ${o.materials_needed || "Não informados"}`, `${dt(o.scheduled_date, true)}\nPeças: ${dt(o.parts_expected_date, true)}`, formatEstimatedMinutes(o.estimated_minutes), o.technician_name || o.planned_by || "Não definido", delayText(o, now)]; }) : [[{ content: "Nenhuma ordem nesta situação", colSpan: 7 }]], columnStyles: { 0: { cellWidth: 28 }, 1: { cellWidth: 38 }, 3: { cellWidth: 35 }, 4: { cellWidth: 20 }, 5: { cellWidth: 28 }, 6: { cellWidth: 35 } } });
  }
  return r.finish();
}

export function getCabinetInventory(parts: KanbanPart[], cabinetId: string) {
  return parts.filter(p => p.cabinet_id === cabinetId).sort((a, b) => a.code.localeCompare(b.code, "pt-BR", { numeric: true }));
}

export function buildKanbanInventoryPdf(cabinet: KanbanCabinet, parts: KanbanPart[], machines: Machine[], sectors: Sector[]) {
  const inventory = getCabinetInventory(parts, cabinet.id);
  const r = report("Inventário e Conferência - Armário Kanban", true);
  const stats = summarizeKanbanParts(inventory);
  r.section("Identificação do Armário", [["Armário / Setor", `${cabinet.name} / ${sectors.find(s => s.id === cabinet.sector_id)?.name || "Sem setor"}`], ["Localização", cabinet.location || "Não informada"], ["Resumo do estoque", `${stats.total} itens | Cheio: ${stats.green} | Atenção: ${stats.yellow} | Zerados: ${stats.red}`], ["Escopo", "Lista completa do armário, independente dos filtros de busca, equipamento, tipo e farol."]]);
  const lights = { green: "Cheio", yellow: "Atenção", red: "Zerado" };
  r.table({ head: [["Código", "Descrição", "Tipo", "Aplicação", "Meta", "Saldo", "Farol", "Repor", "Contagem física", "Visto"]], body: inventory.length ? inventory.map(p => [p.code, p.description, KANBAN_CATEGORY_LABELS[p.category], p.is_universal ? "Todas as máquinas do setor" : p.machine_ids.map(id => { const m = machines.find(m => m.id === id); return m ? machineLabel(m) : id; }).join("\n") || "Sem equipamento vinculado", String(p.target_quantity), String(p.current_quantity), lights[getKanbanTrafficLight(p.current_quantity, p.target_quantity)], String(getKanbanMissingQuantity(p.current_quantity, p.target_quantity)), "", ""]) : [[{ content: "Nenhuma peça cadastrada neste armário", colSpan: 10 }]], columnStyles: { 0: { cellWidth: 23 }, 2: { cellWidth: 23 }, 3: { cellWidth: 45 }, 4: { cellWidth: 13 }, 5: { cellWidth: 13 }, 6: { cellWidth: 20 }, 7: { cellWidth: 13 }, 8: { cellWidth: 22 }, 9: { cellWidth: 15 } }, didParseCell: data => { if (data.section === "body" && data.column.index === 6 && inventory[data.row.index]) { const light = getKanbanTrafficLight(inventory[data.row.index].current_quantity, inventory[data.row.index].target_quantity); data.cell.styles.textColor = light === "green" ? [20, 100, 50] : light === "yellow" ? [140, 90, 0] : [180, 30, 30]; } } });
  r.section("Conferência", [["Conferido por / Data", "\n________________________________________"], ["Observações", "\n\n"]]);
  return r.finish();
}

export async function downloadReport(doc: jsPDF, name: string) {
  const blob = doc.output("blob");
  const filename = `${safeName(name)}.pdf`;
  const file = new File([blob], filename, { type: "application/pdf" });
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; }
    catch (error) { if ((error as DOMException).name === "AbortError") return; }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a"); link.href = url; link.download = filename;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
