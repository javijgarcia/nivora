import { z } from 'zod'
import { CATEGORY_ICON_NAMES } from '@/components/icons'

export const CATEGORY_COLORS = [
  '#238B70', '#2F6F8F', '#3A68A8', '#6A5BA8', '#B04A78', '#C0392B',
  '#A65B17', '#C98A12', '#6B8E23', '#7A8F96', '#102B35', '#E07A5F',
] as const

const name = z.string().trim().min(1, 'Ponle un nombre').max(60, 'Máximo 60 caracteres')
const icon = z.string().refine((v) => CATEGORY_ICON_NAMES.includes(v), 'Icono no válido')
const color = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Color no válido')

export const createCategorySchema = z.object({
  name,
  kind: z.enum(['income', 'expense']),
  parentId: z.uuid().nullable(),
  icon,
  color,
})

export const updateCategorySchema = z.object({
  id: z.uuid(),
  name,
  parentId: z.uuid().nullable(),
  icon,
  color,
})
