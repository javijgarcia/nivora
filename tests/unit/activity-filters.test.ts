import { describe, expect, it } from 'vitest'
import {
  activePreset,
  activityHref,
  activeFilterCount,
  filtersToQuery,
  monthRange,
  parseFilters,
  presetRange,
  EMPTY_FILTERS,
} from '@/lib/activity-filters'
import { MAX_TAGS, parseTags, tagsToText } from '@/lib/tags'

const UUID = '3f2b8c1e-9a4d-4c7e-8b1a-2d5e6f708192'

describe('parseFilters (la URL no es de fiar)', () => {
  it('sin parámetros → filtros vacíos', () => {
    expect(parseFilters({})).toEqual(EMPTY_FILTERS)
  })

  it('acepta valores válidos', () => {
    const f = parseFilters({ q: ' café ', type: 'expense', account: UUID, status: 'pending', from: '2026-01-01', to: '2026-01-31', page: '3' })
    expect(f).toEqual({ q: 'café', type: 'expense', account: UUID, category: null, status: 'pending', from: '2026-01-01', to: '2026-01-31', page: 3 })
  })

  it('descarta valores inválidos en vez de pasarlos a la BD', () => {
    const f = parseFilters({ type: 'drop table', account: "x'; --", category: '123', status: 'x', from: '2026-02-30', to: 'ayer', page: '-4' })
    expect(f).toEqual(EMPTY_FILTERS)
  })

  it('intercambia from/to si vienen al revés', () => {
    const f = parseFilters({ from: '2026-03-10', to: '2026-03-01' })
    expect([f.from, f.to]).toEqual(['2026-03-01', '2026-03-10'])
  })

  it('acota la página y la longitud de la búsqueda; toma el primer valor de un array', () => {
    expect(parseFilters({ page: '999999999' }).page).toBe(5000)
    expect(parseFilters({ page: 'abc' }).page).toBe(1)
    expect(parseFilters({ q: 'a'.repeat(500) }).q).toHaveLength(100)
    expect(parseFilters({ type: ['income', 'expense'] }).type).toBe('income')
  })

  it('acepta URLSearchParams', () => {
    expect(parseFilters(new URLSearchParams('type=transfer&page=2'))).toMatchObject({ type: 'transfer', page: 2 })
  })
})

describe('filtersToQuery / activityHref', () => {
  it('omite lo vacío y la página 1', () => {
    expect(filtersToQuery(EMPTY_FILTERS)).toBe('')
    expect(activityHref(EMPTY_FILTERS)).toBe('/activity')
    expect(activityHref({ ...EMPTY_FILTERS, account: UUID, page: 1 })).toBe(`/activity?account=${UUID}`)
  })
  it('ida y vuelta: parse(serialize(f)) = f', () => {
    const f = parseFilters({ q: 'a b&c', type: 'income', category: UUID, from: '2026-05-01', to: '2026-05-31', page: '2' })
    expect(parseFilters(new URLSearchParams(filtersToQuery(f)))).toEqual(f)
  })
  it('cuenta filtros activos (rango = 1, búsqueda no cuenta)', () => {
    expect(activeFilterCount({ ...EMPTY_FILTERS, q: 'x' })).toBe(0)
    expect(activeFilterCount({ ...EMPTY_FILTERS, type: 'income', from: '2026-01-01', to: '2026-01-31' })).toBe(2)
  })
})

describe('rangos rápidos', () => {
  it('este mes y mes pasado, con febrero bisiesto y cambio de año', () => {
    expect(monthRange('2026-12-20', 0)).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(monthRange('2026-12-20', -1)).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(monthRange('2026-01-05', -1)).toEqual({ from: '2025-12-01', to: '2025-12-31' })
    expect(monthRange('2028-03-10', -1)).toEqual({ from: '2028-02-01', to: '2028-02-29' })
    expect(monthRange('2026-03-10', -1)).toEqual({ from: '2026-02-01', to: '2026-02-28' })
  })
  it('30 días incluye hoy', () => {
    expect(presetRange('last30', '2026-12-20')).toEqual({ from: '2026-11-21', to: '2026-12-20' })
  })
  it('detecta el preset activo', () => {
    const today = '2026-12-20'
    const r = presetRange('month', today)
    expect(activePreset({ ...EMPTY_FILTERS, ...r }, today)).toBe('month')
    expect(activePreset(EMPTY_FILTERS, today)).toBe('all')
    expect(activePreset({ ...EMPTY_FILTERS, from: '2026-01-01', to: '2026-01-02' }, today)).toBeNull()
  })
})

describe('parseTags', () => {
  it('separa por espacios, comas y punto y coma; quita #, minúsculas, sin duplicados', () => {
    expect(parseTags('#Viaje, trabajo;  VIAJE  ##casa')).toEqual(['viaje', 'trabajo', 'casa'])
  })
  it('límite de 10 etiquetas y 30 caracteres', () => {
    expect(parseTags(Array.from({ length: 15 }, (_, i) => `t${i}`).join(' '))).toHaveLength(MAX_TAGS)
    expect(parseTags('x'.repeat(50))[0]).toHaveLength(30)
  })
  it('vacío → sin etiquetas; tagsToText es la inversa', () => {
    expect(parseTags('  , ;  ')).toEqual([])
    expect(parseTags(tagsToText(['a', 'b']))).toEqual(['a', 'b'])
  })
})
