/** Etiquetas de un movimiento: máx. 10, de 1 a 30 caracteres (igual que la restricción de la BD). */
export const MAX_TAGS = 10
export const MAX_TAG_LENGTH = 30

/**
 * Convierte el texto del campo «Etiquetas» en una lista limpia.
 * Separadores: espacios, comas y punto y coma. Se quita el «#» inicial, se pasa a minúsculas,
 * se eliminan duplicados y se recorta a los límites de la BD.
 */
export function parseTags(text: string): string[] {
  const out: string[] = []
  for (const raw of text.split(/[\s,;]+/)) {
    const tag = raw.replace(/^#+/, '').toLowerCase().slice(0, MAX_TAG_LENGTH)
    if (tag && !out.includes(tag)) out.push(tag)
    if (out.length === MAX_TAGS) break
  }
  return out
}

export function tagsToText(tags: readonly string[]): string {
  return tags.map((t) => `#${t}`).join(' ')
}
