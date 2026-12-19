import type { Metadata } from 'next'
import { ComingSoon } from '@/components/layout/coming-soon'
import { Page, PageHeader } from '@/components/layout/page-header'

export const metadata: Metadata = { title: 'Calendario' }

export default function CalendarPage() {
  return (
    <Page>
      <PageHeader title="Calendario" subtitle="Tus pagos e ingresos, día a día" />
      <ComingSoon
        phase={5}
        title="Calendario financiero"
        items={[
          'Vistas mensual, semanal y agenda',
          'Movimientos recurrentes (nómina, alquiler, suscripciones…)',
          'Previsión de saldo a 7, 30 y 90 días',
        ]}
      />
    </Page>
  )
}
