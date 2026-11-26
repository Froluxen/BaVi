import { useLiveQuery } from 'dexie-react-hooks'
import { CheckCircle2, Flame, Minus, Plus, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  calcularConsumo,
  corregirProduccion,
  registrarProduccion,
  type Consumo,
} from '../lib/core'
import { db } from '../lib/db'

const ATAJOS = [10, 30, 50, 100]

function hoyISO(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export default function Producir() {
  const productos = useLiveQuery(() => db.productos.orderBy('nombre').toArray(), [])
  const prodsHoy = useLiveQuery(
    async () => {
      const h = hoyISO()
      const todas = await db.producciones.orderBy('fecha_hora').reverse().limit(50).toArray()
      return todas.filter((p) => p.fecha_hora.startsWith(h))
    },
    [],
  )
  const [productoId, setProductoId] = useState('')
  const [cantidad, setCantidad] = useState('30')
  const [preview, setPreview] = useState<Consumo[] | null>(null)
  const [info, setInfo] = useState('')
  const [ok, setOk] = useState('')
  const [corregirId, setCorregirId] = useState<number | null>(null)
  const [nuevaCant, setNuevaCant] = useState('')

  async function verPreview() {
    try {
      setInfo('')
      setOk('')
      const pid = Number(productoId)
      const n = Number(cantidad)
      if (!pid) throw new Error('Elige un producto')
      if (!n || n <= 0) throw new Error('Cantidad mayor a 0')
      setPreview(await calcularConsumo(pid, n))
    } catch (e) {
      setInfo(e instanceof Error ? e.message : 'Error')
      setPreview(null)
    }
  }

  async function confirmar() {
    try {
      setInfo('')
      const pid = Number(productoId)
      const n = Number(cantidad)
      const { consumos } = await registrarProduccion(pid, n)
      setOk(`Descontado para ${n}u: ${consumos.map((c) => `${c.cantidad_base} ${c.unidad_base} ${c.insumo_nombre}`).join(', ')}`)
      setPreview(null)
    } catch (e) {
      setInfo(e instanceof Error ? e.message : 'Error')
    }
  }

  async function corregir() {
    try {
      setInfo('')
      if (corregirId == null) return
      const n = Number(nuevaCant)
      if (Number.isNaN(n) || n < 0) throw new Error('Nueva cantidad inválida')
      await corregirProduccion(corregirId, n)
      setOk('Corrección aplicada con movimiento inverso (historial intacto)')
      setCorregirId(null)
      setNuevaCant('')
    } catch (e) {
      setInfo(e instanceof Error ? e.message : 'Error')
    }
  }

  async function nombreProducto(id: number): Promise<string> {
    const p = await db.productos.get(id)
    return p ? p.nombre : '?'
  }

  return (
    <div className="space-y-3">
      <div className="rounded-2xl bg-white p-3 shadow">
        <label className="text-xs text-stone-500">
          Producto
          <select value={productoId} onChange={(e) => { setProductoId(e.target.value); setPreview(null) }} className="w-full rounded-xl border border-amber-200 bg-white px-3 py-2 text-sm">
            <option value="">— Elige qué horneaste —</option>
            {(productos ?? []).map((p) => (
              <option key={p.id} value={p.id}>{p.nombre}</option>
            ))}
          </select>
        </label>
        <div className="mt-2 flex items-center gap-2">
          <button onClick={() => setCantidad(String(Math.max(1, Number(cantidad || 1) - 1)))} aria-label="Menos" className="rounded-xl bg-stone-200 px-3.5 py-2">
            <Minus size={16} />
          </button>
          <input value={cantidad} onChange={(e) => setCantidad(e.target.value)} type="number" min="1" className="flex-1 rounded-xl border border-amber-200 px-3 py-2 text-center text-lg font-bold" />
          <button onClick={() => setCantidad(String(Number(cantidad || 0) + 1))} aria-label="Más" className="rounded-xl bg-stone-200 px-3.5 py-2">
            <Plus size={16} />
          </button>
        </div>
        <div className="mt-2 flex gap-2">
          {ATAJOS.map((a) => (
            <button key={a} onClick={() => setCantidad(String(a))} className="flex-1 rounded-lg bg-amber-100 py-1.5 text-xs font-bold text-amber-900">{a}</button>
          ))}
        </div>
        <button onClick={verPreview} className="mt-2 w-full rounded-xl bg-stone-800 py-2.5 text-sm font-bold text-white">Ver qué se descontará</button>

        {preview && (
          <div className="mt-2 rounded-xl bg-amber-50 p-3 text-sm">
            <p className="font-semibold">Se descontará:</p>
            <ul className="list-disc pl-5">
              {preview.map((c) => (
                <li key={c.insumo_id}>{c.cantidad_base} {c.unidad_base} de {c.insumo_nombre}</li>
              ))}
            </ul>
            <button onClick={confirmar} className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-700 py-3 font-bold text-white">
              <Flame size={18} /> Hornear y descontar
            </button>
          </div>
        )}
        {info && <p className="mt-2 text-xs text-red-700">{info}</p>}
        {ok && <p className="mt-2 flex items-start gap-1.5 text-xs text-green-800"><CheckCircle2 size={14} className="mt-0.5 shrink-0" /> {ok}</p>}
      </div>

      <div className="rounded-2xl bg-white p-3 shadow">
        <h3 className="font-semibold">Hoy</h3>
        <div className="mt-1 space-y-1">
          {(prodsHoy ?? []).map((p) => (
            <div key={p.id} className="text-xs">
              <HistorialFila productoId={p.producto_id} cantidad={p.cantidad} hora={p.fecha_hora} nombreResolver={nombreProducto}
                onCorregir={() => { setCorregirId(p.id!); setNuevaCant(String(p.cantidad)) }} />
            </div>
          ))}
          {(prodsHoy ?? []).length === 0 && <p className="text-xs text-stone-400">Sin producción registrada hoy.</p>}
        </div>
        {corregirId != null && (
          <div className="mt-2 flex gap-2">
            <input value={nuevaCant} onChange={(e) => setNuevaCant(e.target.value)} type="number" min="0" placeholder="Cantidad real" className="flex-1 rounded-xl border border-amber-200 px-3 py-2 text-sm" />
            <button onClick={corregir} className="rounded-xl bg-amber-700 px-3 py-2 text-sm font-bold text-white">Corregir</button>
            <button onClick={() => setCorregirId(null)} aria-label="Cancelar" className="rounded-xl bg-stone-200 px-3 py-2">
              <X size={15} />
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function HistorialFila({ productoId, cantidad, hora, nombreResolver, onCorregir }: {
  productoId: number; cantidad: number; hora: string
  nombreResolver: (id: number) => Promise<string>; onCorregir: () => void
}) {
  const [nombre, setNombre] = useState('…')
  useEffect(() => { nombreResolver(productoId).then(setNombre) }, [productoId])
  return (
    <div className="flex items-center justify-between rounded-xl bg-amber-50 px-3 py-2">
      <span className="flex items-center gap-1.5">
        <Flame size={14} className="shrink-0 text-amber-700" />
        {cantidad}u <strong className="capitalize">{nombre}</strong>
        <span className="text-stone-400">· {new Date(hora).toLocaleTimeString('es')}</span>
      </span>
      <button onClick={onCorregir} className="text-amber-800 underline">corregir</button>
    </div>
  )
}
