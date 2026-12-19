import Link from 'next/link'
import { buttonClasses } from '@/components/ui/button'

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 px-6 text-center">
      <p className="text-5xl font-bold text-brand">404</p>
      <h1 className="text-xl font-semibold">Esta página no existe</h1>
      <Link href="/" className={buttonClasses('primary', 'md', 'mt-2')}>
        Volver al inicio
      </Link>
    </main>
  )
}
