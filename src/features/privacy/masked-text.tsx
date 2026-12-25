'use client'

import { useHideBalances } from './privacy-provider'
import { HIDDEN_AMOUNT } from './amount'

/** Importes con símbolo de euro dentro de una frase ya formateada (p. ej. "1.234,56 €", "+20,00 €"). */
const AMOUNT_IN_TEXT = /[-+]?\d[\d.,]*[\s\u00a0\u202f]?€/g

/** Texto con importes: si el usuario oculta saldos, los importes se sustituyen por «••••••». */
export function MaskedText({ text }: { text: string }) {
  const { hidden } = useHideBalances()
  return <>{hidden ? text.replace(AMOUNT_IN_TEXT, HIDDEN_AMOUNT) : text}</>
}
