import { Hourglass } from 'lucide-react'
import { Card } from '@/components/ui/card'

/** Pantalla honesta para módulos de fases futuras: sin datos inventados ni funciones simuladas. */
export function ComingSoon({ phase, title, items }: { phase: number; title: string; items: string[] }) {
  return (
    <Card>
      <div className="flex items-center gap-3">
        <span className="grid size-11 place-items-center rounded-full bg-surface-2 text-muted">
          <Hourglass className="size-5" aria-hidden="true" />
        </span>
        <div>
          <h2 className="font-semibold">{title}</h2>
          <p className="text-sm text-muted">Disponible en la Fase {phase}</p>
        </div>
      </div>
      <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-muted">
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </Card>
  )
}
