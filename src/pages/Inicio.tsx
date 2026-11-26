import { useLiveQuery } from 'dexie-react-hooks'
import { AlertTriangle, Flame, Mic, Package, ReceiptText } from 'lucide-react'
import { calcularCompras, nivelDeStock } from '../lib/core'
import { db } from '../lib/db'

export type TabId = 'inicio' | 'inventario' | 'producir' | 'compras' | 'jarvis'

function hoyISO(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export default function Inicio({ onIr }: { onIr: (t: TabId) => void }) {
  const insumos = useLiveQuery(() => db.insumos.orderBy('nombre').toArray(), [])
  const compras = useLiveQuery(() => calcularCompras(), [])
  const prodsHoy = useLiveQuery(
    async () => {
      const h = hoyISO()
      const todas = await db.producciones.orderBy('fecha_hora').reverse().limit(100).toArray()
      return todas.filter((p) => p.fecha_hora.startsWith(h))
    },
    [],
  )

  const criticos = (insumos ?? []).filter((i) => nivelDeStock(i.stock_actual, i.stock_minimo) !== 'ok')
  const piezasHoy = (prodsHoy ?? []).reduce((acc, p) => acc + p.cantidad, 0)

  return (
    <div className="space-y-3">
      <div className="rounded-3xl bg-white p-5 shadow-lg">
        <h2 className="text-lg font-extrabold">Hola</h2>
        <p className="text-sm text-stone-600">
          {(insumos ?? []).length === 0
            ? 'Empieza agregando tus insumos para dejar el inventario listo.'
            : `Tienes ${(insumos ?? []).length} insumos registrados.`}
        </p>
        <button
          onClick={() => onIr('jarvis')}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-amber-700 py-4 text-base font-bold text-white shadow"
        >
          <Mic size={20} /> Hablar con Bavi
        </button>
      </div>

      <button onClick={() => onIr('inventario')} className="flex w-full items-center gap-3 rounded-3xl bg-white p-5 text-left shadow-lg">
        <Package size={24} className={criticos.length > 0 ? 'text-red-700' : 'text-green-700'} />
        <span className="flex-1">
          <span className="block font-extrabold">Stock crítico: {criticos.length}</span>
          <span className="block text-xs text-stone-500">
            {criticos.length === 0
              ? 'Todo por encima del mínimo'
              : criticos.slice(0, 3).map((c) => c.nombre).join(', ') + (criticos.length > 3 ? ` y ${criticos.length - 3} más` : '')}
          </span>
        </span>
      </button>

      <button onClick={() => onIr('producir')} className="flex w-full items-center gap-3 rounded-3xl bg-white p-5 text-left shadow-lg">
        <Flame size={24} className="text-amber-700" />
        <span className="flex-1">
          <span className="block font-extrabold">Producción hoy: {piezasHoy} u</span>
          <span className="block text-xs text-stone-500">
            {(prodsHoy ?? []).length === 0 ? 'Sin registros todavía' : `${prodsHoy!.length} registro(s)`}
          </span>
        </span>
      </button>

      <button onClick={() => onIr('compras')} className="flex w-full items-center gap-3 rounded-3xl bg-white p-5 text-left shadow-lg">
        <ReceiptText size={24} className={(compras ?? []).length > 0 ? 'text-orange-600' : 'text-green-700'} />
        <span className="flex-1">
          <span className="block font-extrabold">Lista de compras: {(compras ?? []).length}</span>
          <span className="flex items-center gap-1 text-xs text-stone-500">
            {(compras ?? []).some((c) => c.prioridad === 'critica') && <AlertTriangle size={12} className="text-red-700" />}
            {(compras ?? []).length === 0
              ? 'Nada pendiente'
              : (compras ?? []).slice(0, 3).map((c) => `${c.insumo_nombre} ${c.a_comprar}${c.unidad_base}`).join(' · ')}
          </span>
        </span>
      </button>
    </div>
  )
}
