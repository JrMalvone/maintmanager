import { endOfDay, endOfMonth, endOfWeek, endOfYear, format, isValid, parseISO, startOfDay, startOfMonth, startOfWeek, startOfYear } from "date-fns";
import { ptBR } from "date-fns/locale";
import type { PreventiveOrder } from "./preventiveOrders";

export const BACKLOG_PERIOD_KEY = "cmms.preventive.dateFilter";
export const BACKLOG_PERIODS = {
  monthly: "Este Mês",
  daily: "Hoje",
  weekly: "Esta Semana",
  yearly: "Este Ano",
  all: "Todo o Período",
  custom: "Personalizado",
} as const;
export type BacklogPeriod = { preset: keyof typeof BACKLOG_PERIODS; from: string; to: string };
export const DEFAULT_BACKLOG_PERIOD: BacklogPeriod = { preset: "monthly", from: "", to: "" };

function validDay(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && isValid(parseISO(value));
}

export function normalizeBacklogPeriod(value: Partial<BacklogPeriod> | null): BacklogPeriod {
  if (!value || !Object.prototype.hasOwnProperty.call(BACKLOG_PERIODS, value.preset || "")) return { ...DEFAULT_BACKLOG_PERIOD };
  return { preset: value.preset!, from: validDay(value.from) ? value.from : "", to: validDay(value.to) ? value.to : "" };
}

export function backlogPeriodRange(period: BacklogPeriod, now = new Date()) {
  switch (period.preset) {
    case "all": return null;
    case "daily": return { start: startOfDay(now), end: endOfDay(now) };
    case "weekly": return { start: startOfWeek(now, { locale: ptBR }), end: endOfWeek(now, { locale: ptBR }) };
    case "yearly": return { start: startOfYear(now), end: endOfYear(now) };
    case "custom":
      if (!validDay(period.from) || !validDay(period.to) || period.from > period.to) return undefined;
      return { start: startOfDay(parseISO(period.from)), end: endOfDay(parseISO(period.to)) };
    default: return { start: startOfMonth(now), end: endOfMonth(now) };
  }
}

export function matchesBacklogPeriod(order: Pick<PreventiveOrder, "status" | "created_at" | "finished_at" | "updated_at" | "scheduled_date">, period: BacklogPeriod, now = new Date()) {
  const range = backlogPeriodRange(period, now);
  if (range === null) return true;
  if (!range) return false;
  const dates = order.status === "completed" || order.status === "canceled"
    ? [order.finished_at || (order.status === "canceled" ? order.updated_at : null)]
    : [order.created_at, order.scheduled_date];
  return dates.some(value => {
    if (!value) return false;
    const date = parseISO(value);
    return isValid(date) && date >= range.start && date <= range.end;
  });
}

export function describeBacklogPeriod(period: BacklogPeriod, now = new Date()) {
  const range = backlogPeriodRange(period, now);
  return range ? `${BACKLOG_PERIODS[period.preset]} (${format(range.start, "dd/MM/yyyy")} a ${format(range.end, "dd/MM/yyyy")})`
    : range === null ? BACKLOG_PERIODS.all : "Personalizado — selecione um intervalo válido";
}