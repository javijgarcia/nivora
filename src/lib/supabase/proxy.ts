import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { getSupabaseEnv } from './env'

/** Rutas accesibles sin sesión. */
const PUBLIC_PATHS = ['/login', '/register', '/forgot-password', '/reset-password', '/auth', '/offline']
/** Rutas que no tienen sentido con sesión iniciada. */
const GUEST_ONLY = ['/login', '/register', '/forgot-password']

const matches = (pathname: string, list: string[]) =>
  list.some((p) => pathname === p || pathname.startsWith(`${p}/`))

/**
 * Refresca la sesión de Supabase en cada petición y protege las rutas privadas.
 * Importante: devolver SIEMPRE la respuesta que lleva las cookies actualizadas.
 */
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl

  // La página offline debe abrirse incluso si el backend está mal configurado
  if (pathname === '/offline') return NextResponse.next({ request })

  let response = NextResponse.next({ request })
  const { url, key } = getSupabaseEnv()

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll()
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.next({ request })
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
      },
    },
  })

  // No ejecutar nada entre createServerClient y getClaims (recomendación de Supabase)
  const { data } = await supabase.auth.getClaims()
  const isAuthenticated = Boolean(data?.claims?.sub)

  const redirectTo = (path: string, search = '') => {
    const target = request.nextUrl.clone()
    target.pathname = path
    target.search = search
    const redirect = NextResponse.redirect(target)
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c))
    return redirect
  }

  if (!isAuthenticated && !matches(pathname, PUBLIC_PATHS)) {
    const next = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + request.nextUrl.search)}`
    return redirectTo('/login', next)
  }
  if (isAuthenticated && matches(pathname, GUEST_ONLY)) {
    return redirectTo('/')
  }
  return response
}
