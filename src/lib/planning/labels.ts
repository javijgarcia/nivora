import type { RecurrenceFrequency } from '@/types/db'

export const FREQUENCY_LABEL: Record<RecurrenceFrequency, string> = {
  weekly: 'Cada semana',
  biweekly: 'Cada 2 semanas',
  monthly: 'Cada mes',
  bimonthly: 'Cada 2 meses',
  quarterly: 'Cada 3 meses',
  semiannual: 'Cada 6 meses',
  yearly: 'Cada año',
  custom: 'Personalizado',
}

export const FREQUENCIES = Object.keys(FREQUENCY_LABEL) as RecurrenceFrequency[]

export function frequencyText(f: RecurrenceFrequency, customDays: number | null): string {
  return f === 'custom' && customDays ? `Cada ${customDays} día${customDays === 1 ? '' : 's'}` : FREQUENCY_LABEL[f]
}

export const TYPE_LABEL = { income: 'Ingreso', expense: 'Gasto', transfer: 'Traspaso' } as const
