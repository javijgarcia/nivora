/** Módulos del dashboard y su orden/visibilidad por usuario (tabla dashboard_preferences.layout). */
export const DASHBOARD_MODULES = [
  { id: 'net_worth', label: 'Patrimonio neto', description: 'Total, activos, pasivos y evolución' },
  { id: 'accounts', label: 'Mis cuentas', description: 'Carrusel con el saldo de cada cuenta' },
  { id: 'monthly_summary', label: 'Resumen mensual', description: 'Ingresos, gastos, balance y ahorro' },
  { id: 'investments', label: 'Inversiones', description: 'Llega en la Fase 6' },
  { id: 'upcoming', label: 'Próximos movimientos', description: 'Vencidos, próximos 14 días y avisos de presupuesto' },
  { id: 'goals', label: 'Objetivos', description: 'Progreso de tus metas de ahorro' },
  { id: 'recent_transactions', label: 'Últimos movimientos', description: 'Los cinco más recientes' },
] as const

export type DashboardModuleId = (typeof DASHBOARD_MODULES)[number]['id']
export interface LayoutItem {
  id: DashboardModuleId
  visible: boolean
}

const IDS: readonly string[] = DASHBOARD_MODULES.map((m) => m.id)
export const isModuleId = (v: unknown): v is DashboardModuleId => typeof v === 'string' && IDS.includes(v)

export const DEFAULT_LAYOUT: LayoutItem[] = DASHBOARD_MODULES.map((m) => ({ id: m.id, visible: true }))

/**
 * Convierte lo guardado en la BD en un layout seguro y completo:
 * descarta lo desconocido, duplicado o mal formado; y añade al final (visibles) los módulos
 * que falten, para que una versión futura con módulos nuevos no deje huecos.
 */
export function normalizeLayout(raw: unknown): LayoutItem[] {
  const out: LayoutItem[] = []
  const seen = new Set<string>()
  if (Array.isArray(raw)) {
    for (const e of raw) {
      if (!e || typeof e !== 'object') continue
      const { id, visible } = e as { id?: unknown; visible?: unknown }
      if (!isModuleId(id) || seen.has(id)) continue
      seen.add(id)
      out.push({ id, visible: visible !== false })
    }
  }
  for (const m of DASHBOARD_MODULES) if (!seen.has(m.id)) out.push({ id: m.id, visible: true })
  return out
}

export function moveItem(layout: LayoutItem[], id: DashboardModuleId, dir: 'up' | 'down'): LayoutItem[] {
  const i = layout.findIndex((x) => x.id === id)
  const j = dir === 'up' ? i - 1 : i + 1
  if (i < 0 || j < 0 || j >= layout.length) return layout
  const next = [...layout]
  ;[next[i], next[j]] = [next[j]!, next[i]!]
  return next
}

export function setVisible(layout: LayoutItem[], id: DashboardModuleId, visible: boolean): LayoutItem[] {
  return layout.map((x) => (x.id === id ? { ...x, visible } : x))
}
