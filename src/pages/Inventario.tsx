import { useLiveQuery } from 'dexie-react-hooks'
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Flame,
  Minus,
  PackageOpen,
  Plus,
  Undo2,
  Wrench,
  X,
} from 'lucide-react'
import { useState } from 'react'
import {
  consumoDiario,
  diasRestantes,
  fijarStockInicial,
  nivelDeStock,
  registrarEntrada,
  type NivelStock,
} from '../lib/core'
import { db, type Insumo, type UnidadBase } from '../lib/db'

const UNIDADES: UnidadBase[] = ['g', 'kg', 'ml', 'L', 'unid', 'garrafa']

const NIVEL_STYLE: Record<NivelStock, string> = {
  ok: 'bg-green-100 text-green-800',
  media: 'bg-yellow-100 text-yellow-800',
  alta: 'bg-orange-100 text-orange-800',
  critica: 'bg-red-100 text-red-800',
}

const NIVEL_LABEL: Record<NivelStock, string> = {
  ok: 'OK',
  media: 'Bajo',
  alta: 'Muy bajo',
  critica: 'Crítico',
}

function fmt(stock: number, unidad: string): string {
  if (stock < 0) return `Faltante: ${Math.abs(stock)} ${unidad}`
  return `${stock} ${unidad}`
}

function IconMovimiento({ tipo }: { tipo: string }) {
  const cls = 'shrink-0'
  switch (tipo) {
    case 'entrada':
      return <ArrowDownToLine size={14} className={`${cls} text-green-700`} />
    case 'salida':
      return <ArrowUpFromLine size={14} className={`${cls} text-red-700`} />
    case 'produccion':
      return <Flame size={14} className={`${cls} text-amber-700`} />
    case 'correccion':
      return <Undo2 size={14} className={`${cls} text-blue-700`} />
    default:
      return <Wrench size={14} className={`${cls} text-stone-500`} />
  }
}

const TIPO_LABEL: Record<string, string> = {
  entrada: 'Entrada',
  salida: 'Salida',
  produccion: 'Producción',
  correccion: 'Corrección',
  ajuste_inicial: 'Ajuste inicial',
  ajuste: 'Ajuste',
}

export default function Inventario() {
  const insumos = useLiveQuery(() => db.insumos.orderBy('nombre').toArray(), [])
  const [busqueda, setBusqueda] = useState('')
  const [soloAlerta, setSoloAlerta] = useState(false)
  const [mostrarForm, setMostrarForm] = useState(false)
  const [selId, setSelId] = useState<number | null>(null)

  const lista = (insumos ?? []).filter((i) => {
    if (busqueda && !i.nombre.toLowerCase().includes(busqueda.toLowerCase())) return false
    if (soloAlerta && nivelDeStock(i.stock_actual, i.stock_minimo) === 'ok') return false
    return true
  })

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Buscar insumo…"
          className="flex-1 rounded-xl border border-amber-200 bg-white px-3 py-2 text-sm"
        />
        <button
          onClick={() => setSoloAlerta((v) => !v)}
          aria-label="Solo alertas"
          className={`flex items-center rounded-xl px-3 py-2 ${
            soloAlerta ? 'bg-red-700 text-white' : 'bg-white text-stone-600 shadow'
          }`}
        >
          <AlertTriangle size={18} />
        </button>
      </div>

      <button
        onClick={() => setMostrarForm((v) => !v)}
        className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-700 py-3 text-sm font-bold text-white"
      >
        <Plus size={16} /> {mostrarForm ? 'Cerrar' : 'Nuevo insumo'}
      </button>
      {mostrarForm && <FormNuevo onListo={() => setMostrarForm(false)} />}

      {lista.length === 0 && (
        <p className="flex flex-col items-center gap-2 rounded-2xl bg-white p-4 text-center text-sm text-stone-500 shadow">
          <PackageOpen size={28} className="text-stone-300" />
          Sin insumos todavía. Agrega el primero arriba.
        </p>
      )}

      {lista.map((i) => {
        const nivel = nivelDeStock(i.stock_actual, i.stock_minimo)
        return (
          <button
            key={i.id}
            onClick={() => setSelId(i.id!)}
            className="w-full rounded-2xl bg-white p-3 text-left shadow"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold capitalize">{i.nombre}</span>
              <span className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ${NIVEL_STYLE[nivel]}`}>
                {nivel !== 'ok' && <AlertTriangle size={12} />}
                {NIVEL_LABEL[nivel]}
              </span>
            </div>
            <div className="mt-1 text-sm text-stone-600">{fmt(i.stock_actual, i.unidad_base)}</div>
            <div className="text-xs text-stone-400">
              mín {i.stock_minimo} · obj {i.stock_objetivo} {i.unidad_base}
              {i.es_aprox ? ' · aprox' : ''}
            </div>
          </button>
        )
      })}

      {selId != null && <Detalle insumoId={selId} onCerrar={() => setSelId(null)} />}
    </div>
  )
}

function FormNuevo({ onListo }: { onListo: () => void }) {
  const [nombre, setNombre] = useState('')
  const [unidad, setUnidad] = useState<UnidadBase>('kg')
  const [stock, setStock] = useState('')
  const [minimo, setMinimo] = useState('')
  const [objetivo, setObjetivo] = useState('')
  const [dias, setDias] = useState('7')
  const [aprox, setAprox] = useState(false)
  const [error, setError] = useState('')

  async function guardar() {
    try {
      setError('')
      const nom = nombre.trim().toLowerCase()
      if (!nom) throw new Error('Ponle un nombre al insumo')
      const existe = await db.insumos.where('nombre').equals(nom).first()
      if (existe) throw new Error('Ese insumo ya existe')
      const id = (await db.insumos.add({
        nombre: nom,
        unidad_base: unidad,
        stock_actual: 0,
        stock_minimo: Number(minimo) || 0,
        stock_objetivo: Number(objetivo) || 0,
        dias_compra_frecuencia: Number(dias) || 7,
        es_aprox: aprox,
      })) as number
      if (stock !== '' && Number(stock) !== 0) {
        await fijarStockInicial(id, Number(stock), unidad)
      }
      onListo()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al guardar')
    }
  }

  const input = 'w-full rounded-xl border border-amber-200 bg-white px-3 py-2 text-sm'
  return (
    <div className="space-y-2 rounded-2xl bg-white p-3 shadow">
      <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre ej: harina" className={input} />
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-stone-500">
          Unidad base
          <select value={unidad} onChange={(e) => setUnidad(e.target.value as UnidadBase)} className={input}>
            {UNIDADES.map((u) => (
              <option key={u} value={u}>{u}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-stone-500">
          Stock actual
          <input value={stock} onChange={(e) => setStock(e.target.value)} type="number" min="0" placeholder="0" className={input} />
        </label>
        <label className="text-xs text-stone-500">
          Mínimo
          <input value={minimo} onChange={(e) => setMinimo(e.target.value)} type="number" min="0" placeholder="0" className={input} />
        </label>
        <label className="text-xs text-stone-500">
          Objetivo
          <input value={objetivo} onChange={(e) => setObjetivo(e.target.value)} type="number" min="0" placeholder="0" className={input} />
        </label>
      </div>
      <div className="flex items-center gap-2">
        <label className="flex-1 text-xs text-stone-500">
          Compra cada (días)
          <input value={dias} onChange={(e) => setDias(e.target.value)} type="number" min="1" className={input} />
        </label>
        <label className="flex items-center gap-1 text-xs text-stone-600">
          <input type="checkbox" checked={aprox} onChange={(e) => setAprox(e.target.checked)} />
          aprox (gas…)
        </label>
      </div>
      {error && <p className="text-xs text-red-700">{error}</p>}
      <button onClick={guardar} className="w-full rounded-xl bg-amber-700 py-2.5 text-sm font-bold text-white">
        Guardar insumo
      </button>
    </div>
  )
}

function Detalle({ insumoId, onCerrar }: { insumoId: number; onCerrar: () => void }) {
  const insumo = useLiveQuery(() => db.insumos.get(insumoId), [insumoId])
  const movs = useLiveQuery(
    () => db.movimientos.where('insumo_id').equals(insumoId).reverse().limit(20).toArray(),
    [insumoId],
  )
  const [cant, setCant] = useState('')
  const [unidad, setUnidad] = useState('')
  const [info, setInfo] = useState('')
  const [dias, setDias] = useState<string>('')
  const [minimo, setMinimo] = useState<string | null>(null)

  async function cargarDias(i: Insumo) {
    const { consumo } = await consumoDiario(i.id!)
    const d = diasRestantes(i.stock_actual, consumo)
    setDias(consumo <= 0 ? 'sin consumo registrado' : `≈ ${d.toFixed(1)} días`)
  }

  async function mover(tipo: 'entrada' | 'salida') {
    try {
      setInfo('')
      const n = Number(cant)
      if (!n || n <= 0) throw new Error('Escribe una cantidad mayor a 0')
      await registrarEntrada(insumoId, tipo === 'entrada' ? n : -n, unidad || insumo!.unidad_base, tipo)
      setCant('')
    } catch (e) {
      setInfo(e instanceof Error ? e.message : 'Error')
    }
  }

  async function guardarMinimo() {
    if (minimo === null || !insumo) return
    await db.insumos.update(insumoId, { stock_minimo: Number(minimo) || 0 })
    setMinimo(null)
  }

  if (!insumo) return null
  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/40">
      <div className="max-h-[85svh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-amber-50 p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold capitalize">{insumo.nombre}</h2>
          <button onClick={onCerrar} aria-label="Cerrar" className="rounded-full bg-white px-2.5 py-1.5 shadow">
            <X size={16} />
          </button>
        </div>
        <p className="text-sm text-stone-600">{fmt(insumo.stock_actual, insumo.unidad_base)}</p>
        <button onClick={() => cargarDias(insumo)} className="mt-1 text-xs text-amber-800 underline">
          {dias ? `Dura: ${dias}` : 'Ver cuántos días dura'}
        </button>

        <div className="mt-3 flex gap-2">
          <input value={cant} onChange={(e) => setCant(e.target.value)} type="number" min="0" placeholder="Cantidad" className="flex-1 rounded-xl border border-amber-200 bg-white px-3 py-2 text-sm" />
          <input value={unidad} onChange={(e) => setUnidad(e.target.value)} placeholder={insumo.unidad_base} className="w-20 rounded-xl border border-amber-200 bg-white px-2 py-2 text-sm" />
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <button onClick={() => mover('entrada')} className="flex items-center justify-center gap-1.5 rounded-xl bg-green-700 py-2.5 text-sm font-bold text-white">
            <Plus size={16} /> Entrada
          </button>
          <button onClick={() => mover('salida')} className="flex items-center justify-center gap-1.5 rounded-xl bg-red-700 py-2.5 text-sm font-bold text-white">
            <Minus size={16} /> Salida
          </button>
        </div>
        {info && <p className="mt-1 text-xs text-red-700">{info}</p>}
        <p className="mt-1 text-[11px] text-stone-400">Puedes usar otra unidad (ej: 500 g aunque la base sea kg) — se convierte sola.</p>

        <div className="mt-3 flex items-center gap-2">
          <span className="text-xs text-stone-500">Mínimo: {insumo.stock_minimo} {insumo.unidad_base}</span>
          {minimo === null ? (
            <button onClick={() => setMinimo(String(insumo.stock_minimo))} className="text-xs text-amber-800 underline">Editar</button>
          ) : (
            <span className="flex flex-1 gap-1">
              <input value={minimo} onChange={(e) => setMinimo(e.target.value)} type="number" min="0" className="flex-1 rounded-lg border border-amber-200 bg-white px-2 py-1 text-xs" />
              <button onClick={guardarMinimo} className="rounded-lg bg-amber-700 px-2 py-1 text-xs font-bold text-white">OK</button>
            </span>
          )}
        </div>

        <h3 className="mt-4 font-semibold">Historial</h3>
        <div className="mt-1 space-y-1">
          {(movs ?? []).map((m) => (
            <div key={m.id} className="flex items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-xs shadow-sm">
              <span className="flex items-center gap-1.5">
                <IconMovimiento tipo={m.tipo} />
                {TIPO_LABEL[m.tipo] ?? m.tipo}
                <span className="text-stone-400">· {new Date(m.fecha_hora).toLocaleString('es')}</span>
              </span>
              <span className={`font-bold ${m.cantidad < 0 ? 'text-red-700' : 'text-green-700'}`}>
                {m.cantidad > 0 ? '+' : ''}{m.cantidad} {insumo.unidad_base}
              </span>
            </div>
          ))}
          {(movs ?? []).length === 0 && <p className="text-xs text-stone-400">Sin movimientos aún.</p>}
        </div>
      </div>
    </div>
  )
}
