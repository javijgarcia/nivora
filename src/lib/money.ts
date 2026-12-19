/**
 * Utilidades de dinero.
 *
 * REGLA: los importes se manejan SIEMPRE como céntimos enteros (number entero) en
 * la lógica de negocio, y como `numeric(14,2)` en la base de datos. Nunca se hace
 * aritmética monetaria con decimales flotantes.
 */

export type Cents = number

/** Máximo permitido: < 1.000.000.000.000,00 (coincide con el CHECK de la BD). */
export const MAX_CENTS = 99_999_999_999_999

/**
 * Convierte texto introducido por una persona a céntimos.
 * Acepta "12,50" · "12.5" · "1.234,56" · "1,234.56" · "1 234,5" · "€12" · "-5,2".
 * Devuelve null si no es un importe válido o tiene más de 2 decimales.
 * "1.234" (un punto + 3 dígitos) se interpreta como mil doscientos treinta y cuatro (formato español).
 */
export function parseAmountToCents(input: string): Cents | null {
  let s = input.trim().replace(/[\s €$£]/g, '')
  if (!s) return null

  let negative = false
  if (s.startsWith('-') || s.startsWith('−')) {
    negative = true
    s = s.slice(1)
  } else if (s.startsWith('+')) {
    s = s.slice(1)
  }
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return null

  const lastComma = s.lastIndexOf(',')
  const lastDot = s.lastIndexOf('.')
  let intPart: string
  let decPart = ''

  if (lastComma !== -1 && lastDot !== -1) {
    // Ambos separadores: el último es el decimal, el otro es de miles
    const decIdx = Math.max(lastComma, lastDot)
    const thousandsSep = lastComma > lastDot ? '.' : ','
    intPart = s.slice(0, decIdx)
    decPart = s.slice(decIdx + 1)
    if (intPart.split(thousandsSep).length - 1 !== intPart.split(/[.,]/).length - 1) return null
    intPart = intPart.split(thousandsSep).join('')
  } else if (lastComma !== -1 || lastDot !== -1) {
    const sep = lastComma !== -1 ? ',' : '.'
    const count = s.split(sep).length - 1
    const idx = s.lastIndexOf(sep)
    const after = s.slice(idx + 1)
    if (count > 1) {
      // varios separadores iguales → solo pueden ser de miles (1.234.567)
      if (!new RegExp(`^\\d{1,3}(\\${sep}\\d{3})+$`).test(s)) return null
      intPart = s.split(sep).join('')
    } else if (sep === '.' && after.length === 3 && idx > 0) {
      // "1.234" → miles (convención española)
      intPart = s.replace('.', '')
    } else {
      intPart = s.slice(0, idx)
      decPart = after
    }
  } else {
    intPart = s
  }

  if (intPart === '') intPart = '0'
  if (!/^\d+$/.test(intPart) || (decPart !== '' && !/^\d+$/.test(decPart))) return null
  if (decPart.length > 2) return null

  const cents = Number(intPart) * 100 + Number((decPart + '00').slice(0, 2))
  if (!Number.isSafeInteger(cents) || cents > MAX_CENTS) return null
  return negative ? -cents : cents
}

/** Céntimos → "12.34" (formato numeric de Postgres, siempre con punto). */
export function centsToDecimalString(cents: Cents): string {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  const units = Math.floor(abs / 100)
  const rest = String(abs % 100).padStart(2, '0')
  return `${sign}${units}.${rest}`
}

/** numeric de Postgres (number o string) → céntimos. */
export function decimalToCents(value: number | string | null | undefined): Cents {
  if (value === null || value === undefined || value === '') return 0
  return Math.round(Number(value) * 100)
}

const formatters = new Map<string, Intl.NumberFormat>()

export function formatCents(
  cents: Cents,
  opts: { currency?: string; locale?: string; signed?: boolean } = {},
): string {
  const { currency = 'EUR', locale = 'es-ES', signed = false } = opts
  const key = `${locale}|${currency}|${signed}`
  let f = formatters.get(key)
  if (!f) {
    f = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      signDisplay: signed ? 'exceptZero' : 'auto',
    })
    formatters.set(key, f)
  }
  return f.format(cents / 100)
}

/** Texto para precargar un input al editar: 1250 → "12,50" */
export function centsToInputString(cents: Cents): string {
  return centsToDecimalString(cents).replace('.', ',')
}
