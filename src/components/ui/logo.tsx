import { cn } from '@/lib/utils'

/** Símbolo de Óbolos (logo del propietario: glifo plateado sobre negro, /icons/obolos-mark.png). */
export function ObolosMark({ className, size = 40 }: { className?: string; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className={cn('grid shrink-0 place-items-center bg-black', className)}
      style={{ width: size, height: size, borderRadius: size * 0.22 }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icons/obolos-mark.png" alt="" width={size * 0.56} height={size * 0.56 * (428 / 392)} draggable={false} />
    </span>
  )
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn('flex items-center gap-2.5', className)}>
      <ObolosMark size={32} />
      <span className="text-lg font-bold tracking-[0.18em]">ÓBOLOS</span>
    </span>
  )
}
