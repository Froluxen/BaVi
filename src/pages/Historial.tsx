import { useLiveQuery } from 'dexie-react-hooks'
import { History } from 'lucide-react'
import { useState } from 'react'
import { db, type TipoMovimiento } from '../lib/db'

const FILTROS: { id: TipoMovimiento | 'todos'; label: string }[] = [
  { id: 'todos', label: 'Todos' },
  { id: 'produccion', label: 'Producción' },
  { id: 'entrada', label: 'Entradas' },
  { id: 'salida', label: 'Salidas' },
  { id: 'correccion', label: 'Correcciones' },
  { id: 'ajuste_inicial', label: 'Ajustes' },
]

export default function Historial() {
  const [filtro, setFiltro] = useState<TipoMovimiento | 'todos'>('todos')
  const movs = useLiveQuery(async () => {
    const todos = await db.movimientos.orderBy('fecha_hora').reverse().limit(200).toArray()
    if (filtro === 'todos') return todos.slice(0, 60)
    if (filtro === 'ajuste_inicial') {
      return todos.filter((m) => m.tipo === 'ajuste_inicial' || m.tipo === 'ajuste').slice(0, 60)
    }
    return todos.filter((m) => m.tipo === filtro).slice(0, 60)
  }, [filtro])

  return (
    <div className="space-y-2">
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {FILTROS.map((f) => (
          <button
            key={f.id}
            onClick={() => setFiltro(f.id)}
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-bold ${
              filtro === f.id ? 'bg-amber-700 text-white' : 'bg-white text-stone-600 shadow'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>
      {(movs ?? []).length === 0 && (
        <p className="flex flex-col items-center gap-2 rounded-2xl bg-white p-6 text-center text-sm text-stone-500 shadow">
          <History size={26} className="text-stone-300" />
          Sin movimientos con ese filtro.
        </p>
      )}
      {(movs ?? []).map((m) => (
        <FilaHistorial key={m.id} insumoId={m.insumo_id} tipo={m.tipo} cantidad={m.cantidad} fecha={m.fecha_hora} />
      ))}
    </div>
  )
}

function FilaHistorial({ insumoId, tipo, cantidad, fecha }: {
  insumoId: number; tipo: string; cantidad: number; fecha: string
}) {
  const insumo = useLiveQuery(() => db.insumos.get(insumoId), [insumoId])
  return (
    <div className="flex items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-xs shadow-sm">
      <span>
        <strong className="capitalize">{insumo?.nombre ?? '…'}</strong>
        <span className="text-stone-500"> · {tipo.replace('_', ' ')}</span>
        <span className="block text-stone-400">{new Date(fecha).toLocaleString('es')}</span>
      </span>
      <span className={`shrink-0 font-bold ${cantidad < 0 ? 'text-red-700' : 'text-green-700'}`}>
        {cantidad > 0 ? '+' : ''}{cantidad} {insumo?.unidad_base ?? ''}
      </span>
    </div>
  )
}
