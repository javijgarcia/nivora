/**
 * PostgREST devuelve como máximo 1000 filas por petición. Esto pide por páginas hasta agotar los datos,
 * para que informes, exportaciones y copias de seguridad NUNCA queden truncados en silencio.
 * `page` debe incluir un `order` estable (p. ej. por fecha + id) para que las páginas no se solapen.
 */
export async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  opts: { pageSize?: number; maxRows?: number } = {},
): Promise<T[]> {
  const size = opts.pageSize ?? 1000
  const max = opts.maxRows ?? 200_000
  const out: T[] = []
  for (let from = 0; from < max; from += size) {
    const { data, error } = await page(from, from + size - 1)
    if (error) throw new Error(error.message)
    const rows = data ?? []
    out.push(...rows)
    if (rows.length < size) return out
  }
  throw new Error(`Demasiadas filas (más de ${max}): acota el rango de fechas.`)
}
