import { cn } from '@/lib/utils'

/** Símbolo NIVORA: una "N" que dibuja una línea ascendente. Original, sin elementos de terceros. */
export function NivoraMark({ className, size = 40 }: { className?: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <rect width="512" height="512" rx="112" fill="#102B35" />
      <path
        d="M150 372V140l212 232V140"
        fill="none"
        stroke="#67D6AD"
        strokeWidth="46"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn('flex items-center gap-2.5', className)}>
      <NivoraMark size={32} />
      <span className="text-lg font-bold tracking-[0.18em]">NIVORA</span>
    </span>
  )
}
