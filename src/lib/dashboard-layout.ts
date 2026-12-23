/** Módulos del dashboard y su orden/visibilidad por usuario (tabla dashboard_preferences.layout). */
export const DASHBOARD_MODULES = [
  { id: 'net_worth', label: 'Patrimonio neto', description: 'Total, activos, pasivos y evolución' },
  { id: 'spent_today', label: 'Gastado hoy', description: 'Lo que llevas gastado hoy' },
  { id: 'accounts', label: 'Mis cuentas', description: 'Carrusel con el saldo de cada cuenta' },
  { id: 'monthly_summary', label: 'Resumen mensual', description: 'Ingresos, gastos, balance y ahorro' },
  { id: 'investments', label: 'Inversiones', description: 'Valor, capital invertido y rentabilidad' },
  { id: 'upcoming', label: 'Próximos movimientos', description: 'Vencidos, próximos 14 días y avisos de presupuesto' },
  { id: 'goals', label: 'Objetivos', description: 'Progreso de tus metas de ahorro' },
  { id: 'recent_transactions', label: 'Últimos movimientos', description: 'Los cinco más recientes' },
] as const

/** Inicio por defecto: sencillo (patrimonio, gastado hoy, actividad). El resto se activa desde «Personalizar». */
const DEFAULT_VISIBLE: readonly string[] = ['net_worth', 'spent_today', 'recent_transactions']
const DEFAULT_ORDER: readonly string[] = ['net_worth', 'spent_today', 'recent_transactions']

export type DashboardModuleId = (typeof DASHBOARD_MODULES)[number]['id']
export interface LayoutItem {
  id: DashboardModuleId
  visible: boolean
}

const IDS: readonly string[] = DASHBOARD_MODULES.map((m) => m.id)
export const isModuleId = (v: unknown): v is DashboardModuleId => typeof v === 'string' && IDS.includes(v)

export const DEFAULT_LAYOUT: LayoutItem[] = [
  ...DEFAULT_ORDER.map((id) => ({ id: id as DashboardModuleId, visible: true })),
  ...DASHBOARD_MODULES.filter((m) => !DEFAULT_ORDER.includes(m.id)).map((m) => ({ id: m.id, visible: false })),
]

/**
 * Convierte lo guardado en la BD en un layout seguro y completo:
 * descarta lo desconocido, duplicado o mal formado; y añade al final (visibles) los módulos
 * que falten, para que una versión futura con módulos nuevos no deje huecos.
 * Un layout guardado antes de existir «Gastado hoy» (v0.5 o anterior) es el inicio antiguo, recargado
 * de módulos: se sustituye UNA vez por el inicio sencillo. En cuanto la persona lo personaliza se guarda
 * con «spent_today» y se respeta tal cual.
 */
export function normalizeLayout(raw: unknown): LayoutItem[] {
  const out: LayoutItem[] = []
  const seen = new Set<string>()
  if (Array.isArray(raw) && raw.length > 0 && !raw.some((e) => e && typeof e === 'object' && (e as { id?: unknown }).id === 'spent_today')) {
    return DEFAULT_LAYOUT
  }
  if (Array.isArray(raw)) {
    for (const e of raw) {
      if (!e || typeof e !== 'object') continue
      const { id, visible } = e as { id?: unknown; visible?: unknown }
      if (!isModuleId(id) || seen.has(id)) continue
      seen.add(id)
      out.push({ id, visible: visible !== false })
    }
  }
  if (out.length === 0) return DEFAULT_LAYOUT
  for (const m of DASHBOARD_MODULES) if (!seen.has(m.id)) out.push({ id: m.id, visible: DEFAULT_VISIBLE.includes(m.id) })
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
