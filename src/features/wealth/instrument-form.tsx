'use client'

import { useActionState, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/field'
import { saveInstrumentAction, type WealthFormState } from './actions'
import { KIND_LABEL, PROVIDER_LABEL } from './labels'

export interface ProviderOption { id: 'manual' | 'twelvedata' | 'coingecko'; configured: boolean }

export function InstrumentForm({
  initial, providers,
}: {
  initial: { id: string; kind: string; name: string; symbol: string; isin: string; currency: string; provider: string; externalId: string }
  providers: ProviderOption[]
}) {
  const [state, action, pending] = useActionState<WealthFormState, FormData>(saveInstrumentAction, null)
  const [kind, setKind] = useState(initial.kind)
  const [provider, setProvider] = useState(initial.provider)
  const fe = state?.fieldErrors ?? {}
  const allowed = providers.filter((p) => p.id === 'manual' || (p.id === 'twelvedata' && kind === 'stock') || (p.id === 'coingecko' && kind === 'crypto'))
  const effective = allowed.some((p) => p.id === provider) ? provider : 'manual'
  const selected = providers.find((p) => p.id === effective)
  return (
    <form action={action} className="space-y-5" noValidate>
      <input type="hidden" name="id" value={initial.id} />
      {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
      <Field label="Tipo" htmlFor="kind" error={fe.kind}>
        <Select id="kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          {(['stock', 'crypto', 'fund'] as const).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </Select>
      </Field>
      <Field label="Nombre" htmlFor="name" error={fe.name}>
        <Input id="name" name="name" defaultValue={initial.name} maxLength={80} placeholder="Ej. Apple, Bitcoin, Vanguard Global" autoComplete="off" required />
      </Field>
      <Field label="Símbolo / ticker" htmlFor="symbol" error={fe.symbol}>
        <Input id="symbol" name="symbol" defaultValue={initial.symbol} maxLength={24} placeholder="AAPL, BTC…" autoComplete="off" required />
      </Field>
      <Field label="ISIN (opcional)" htmlFor="isin" error={fe.isin}>
        <Input id="isin" name="isin" defaultValue={initial.isin} maxLength={12} placeholder="IE00B4L5Y983" autoComplete="off" />
      </Field>
      <Field label="Divisa" htmlFor="currency" error={fe.currency} hint="Divisa en la que cotiza. Óbolos lo convierte a EUR.">
        <Input id="currency" name="currency" defaultValue={initial.currency} maxLength={3} placeholder="EUR" autoComplete="off" required />
      </Field>
      <Field label="Cotización" htmlFor="provider" error={fe.provider}>
        <Select id="provider" name="provider" value={effective} onChange={(e) => setProvider(e.target.value)}>
          {allowed.map((p) => <option key={p.id} value={p.id}>{PROVIDER_LABEL[p.id]}{p.id === 'twelvedata' && !p.configured ? ' (sin clave configurada)' : ''}</option>)}
        </Select>
      </Field>
      {effective !== 'manual' ? (
        <Field label="Identificador en el proveedor" htmlFor="externalId" error={fe.externalId} hint={effective === 'coingecko' ? 'El "id" de CoinGecko, p. ej. bitcoin, ethereum, solana.' : 'Símbolo y bolsa separados por «:», p. ej. AAPL:NASDAQ.'}>
          <Input id="externalId" name="externalId" defaultValue={initial.externalId} maxLength={80} autoComplete="off" />
        </Field>
      ) : (
        <>
          <input type="hidden" name="externalId" value="" />
          <p className="text-sm text-muted">Con precio manual tú anotas el valor liquidativo o la cotización cuando quieras (ideal para fondos).</p>
        </>
      )}
      {selected && effective === 'twelvedata' && !selected.configured ? (
        <Notice tone="warning">Falta la clave TWELVEDATA_API_KEY en el servidor: el activo se guarda, pero no se actualizará solo hasta configurarla (ver SETUP.md).</Notice>
      ) : null}
      <Button type="submit" className="w-full" disabled={pending}>{pending ? 'Guardando…' : 'Guardar activo'}</Button>
    </form>
  )
}
