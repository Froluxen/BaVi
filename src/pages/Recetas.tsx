import { useLiveQuery } from 'dexie-react-hooks'
import { Lightbulb, Plus, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { db, type Metodo, type ModoDescuento, type TipoDetalle } from '../lib/db'
import { normalizarUnidad } from '../lib/units'

const METODOS: Metodo[] = ['horneado', 'frito', 'mixto', 'otro']

export default function Recetas() {
  const productos = useLiveQuery(() => db.productos.orderBy('nombre').toArray(), [])
  const [mostrarForm, setMostrarForm] = useState(false)
  const [abiertoId, setAbiertoId] = useState<number | null>(null)

  return (
    <div className="space-y-3">
      <button
        onClick={() => setMostrarForm((v) => !v)}
        className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-700 py-3 text-sm font-bold text-white"
      >
        <Plus size={16} /> {mostrarForm ? 'Cerrar' : 'Nuevo producto'}
      </button>
      {mostrarForm && <FormProducto onListo={() => setMostrarForm(false)} />}

      {(productos ?? []).length === 0 && (
        <p className="rounded-2xl bg-white p-4 text-center text-sm text-stone-500 shadow">
          Sin productos. Agrega lo que horneas.
        </p>
      )}

      {(productos ?? []).map((p) => (
        <div key={p.id} className="rounded-2xl bg-white p-3 shadow">
          <button onClick={() => setAbiertoId(abiertoId === p.id ? null : p.id!)} className="w-full text-left">
            <div className="flex items-center justify-between">
              <span className="font-semibold capitalize">{p.nombre}</span>
              <span className="text-xs text-stone-400">{p.metodo}</span>
            </div>
            <div className="text-xs text-stone-500">
              {p.prod_diaria_est != null ? `${p.prod_diaria_est} u/día` : 'prod. diaria ≈ sin definir'}
            </div>
          </button>
          {abiertoId === p.id && <DetalleProducto productoId={p.id!} />}
        </div>
      ))}
    </div>
  )
}

function FormProducto({ onListo }: { onListo: () => void }) {
  const [nombre, setNombre] = useState('')
  const [metodo, setMetodo] = useState<Metodo>('horneado')
  const [diaria, setDiaria] = useState('')
  const [error, setError] = useState('')
  const input = 'w-full rounded-xl border border-amber-200 bg-white px-3 py-2 text-sm'

  async function guardar() {
    try {
      setError('')
      const nom = nombre.trim().toLowerCase()
      if (!nom) throw new Error('Ponle un nombre al producto')
      const existe = await db.productos.where('nombre').equals(nom).first()
      if (existe) throw new Error('Ese producto ya existe')
      await db.productos.add({
        nombre: nom,
        metodo,
        prod_diaria_est: diaria === '' ? null : Number(diaria),
      })
      onListo()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al guardar')
    }
  }

  return (
    <div className="space-y-2 rounded-2xl bg-white p-3 shadow">
      <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre ej: alfajores" className={input} />
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-stone-500">
          Método
          <select value={metodo} onChange={(e) => setMetodo(e.target.value as Metodo)} className={input}>
            {METODOS.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-stone-500">
          Prod. diaria (vacío = no sé)
          <input value={diaria} onChange={(e) => setDiaria(e.target.value)} type="number" min="0" placeholder="ej: 30" className={input} />
        </label>
      </div>
      {metodo === 'frito' && <Sugerencia texto="Frito: te sugeriremos aceite como consumible en la receta." />}
      {metodo === 'horneado' && <Sugerencia texto="Horneado: te sugeriremos gas + papel manteca." />}
      {error && <p className="text-xs text-red-700">{error}</p>}
      <button onClick={guardar} className="w-full rounded-xl bg-amber-700 py-2.5 text-sm font-bold text-white">Guardar producto</button>
    </div>
  )
}

function Sugerencia({ texto }: { texto: string }) {
  return (
    <p className="flex items-start gap-1.5 text-xs text-amber-800">
      <Lightbulb size={14} className="mt-0.5 shrink-0" /> {texto}
    </p>
  )
}

function DetalleProducto({ productoId }: { productoId: number }) {
  const receta = useLiveQuery(() => db.recetas.where('producto_id').equals(productoId).first(), [productoId])
  const detalles = useLiveQuery(
    async () => {
      const r = await db.recetas.where('producto_id').equals(productoId).first()
      if (!r) return []
      return db.receta_detalle.where('receta_id').equals(r.id!).toArray()
    },
    [productoId],
  )
  const insumos = useLiveQuery(() => db.insumos.orderBy('nombre').toArray(), [])
  const [rinde, setRinde] = useState('')
  const [insumoId, setInsumoId] = useState('')
  const [cant, setCant] = useState('')
  const [unidad, setUnidad] = useState('g')
  const [tipo, setTipo] = useState<TipoDetalle>('ingrediente')
  const [modo, setModo] = useState<ModoDescuento>('por_lote')
  const [info, setInfo] = useState('')
  const input = 'w-full rounded-xl border border-amber-200 bg-white px-3 py-2 text-sm'

  async function guardarRinde() {
    try {
      const n = Number(rinde)
      if (!n || n <= 0) throw new Error('Rinde debe ser mayor a 0')
      if (receta) await db.recetas.update(receta.id!, { rinde_piezas: n, es_estimada: false })
      else await db.recetas.add({ producto_id: productoId, rinde_piezas: n, es_estimada: false })
      setRinde('')
      setInfo('')
    } catch (e) {
      setInfo(e instanceof Error ? e.message : 'Error')
    }
  }

  async function agregarDetalle() {
    try {
      setInfo('')
      if (!receta) throw new Error('Primero define para cuántas piezas rinde la receta')
      const iid = Number(insumoId)
      const c = Number(cant)
      if (!iid) throw new Error('Elige un insumo')
      if (!c || c <= 0) throw new Error('Cantidad mayor a 0')
      if (!unidad.trim()) throw new Error('Indica la unidad (g, kg, L, unid, garrafa)')
      const u = normalizarUnidad(unidad)
      if (!u) throw new Error(`Unidad no válida: "${unidad}". Usa g, kg, ml, L, unid o garrafa`)
      await db.receta_detalle.add({ receta_id: receta.id!, insumo_id: iid, cantidad: c, unidad: u, tipo, modo })
      setCant('')
    } catch (e) {
      setInfo(e instanceof Error ? e.message : 'Error')
    }
  }

  async function quitarDetalle(id: number) {
    await db.receta_detalle.delete(id)
  }

  async function nombreInsumo(id: number): Promise<string> {
    const i = await db.insumos.get(id)
    return i ? i.nombre : '?'
  }

  return (
    <div className="mt-2 space-y-2 border-t border-amber-100 pt-2">
      <div className="flex gap-2">
        <input value={rinde} onChange={(e) => setRinde(e.target.value)} type="number" min="1" placeholder={receta ? `Rinde: ${receta.rinde_piezas}${receta.es_estimada ? ' ≈' : ''}` : '¿Para cuántas piezas rinde?'} className="flex-1 rounded-xl border border-amber-200 bg-white px-3 py-2 text-sm" />
        <button onClick={guardarRinde} className="rounded-xl bg-amber-700 px-3 py-2 text-sm font-bold text-white">OK</button>
      </div>

      <div className="space-y-1">
        {(detalles ?? []).map((d) => (
          <DetalleFila key={d.id} detalleId={d.id!} insumoId={d.insumo_id} cantidad={d.cantidad} unidad={d.unidad} tipo={d.tipo} modo={d.modo} nombreResolver={nombreInsumo} onQuitar={quitarDetalle} />
        ))}
        {(detalles ?? []).length === 0 && <p className="text-xs text-stone-400">Sin ingredientes aún. Agrega abajo.</p>}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <select value={insumoId} onChange={(e) => setInsumoId(e.target.value)} className={input}>
          <option value="">— Insumo —</option>
          {(insumos ?? []).map((i) => (
            <option key={i.id} value={i.id}>{i.nombre} ({i.unidad_base})</option>
          ))}
        </select>
        <div className="flex gap-1">
          <input value={cant} onChange={(e) => setCant(e.target.value)} type="number" min="0" placeholder="Cant." className={input} />
          <input value={unidad} onChange={(e) => setUnidad(e.target.value)} placeholder="u." className="w-16 rounded-xl border border-amber-200 bg-white px-2 py-2 text-sm" />
        </div>
        <select value={tipo} onChange={(e) => { setTipo(e.target.value as TipoDetalle); if (e.target.value === 'consumible') setModo('por_lote') }} className={input}>
          <option value="ingrediente">Va en la masa</option>
          <option value="consumible">Se gasta al preparar</option>
        </select>
        <select value={modo} onChange={(e) => setModo(e.target.value as ModoDescuento)} className={input}>
          <option value="por_lote">Por lote</option>
          <option value="por_unidad">Por unidad</option>
        </select>
      </div>
      {info && <p className="text-xs text-red-700">{info}</p>}
      <button onClick={agregarDetalle} className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-stone-800 py-2 text-sm font-bold text-white">
        <Plus size={15} /> Agregar a la receta
      </button>
    </div>
  )
}

function DetalleFila({ detalleId, insumoId, cantidad, unidad, tipo, modo, nombreResolver, onQuitar }: {
  detalleId: number; insumoId: number; cantidad: number; unidad: string; tipo: TipoDetalle; modo: ModoDescuento
  nombreResolver: (id: number) => Promise<string>; onQuitar: (id: number) => void
}) {
  const [nombre, setNombre] = useState('…')
  useEffect(() => { nombreResolver(insumoId).then(setNombre) }, [insumoId])
  return (
    <div className="flex items-center justify-between rounded-xl bg-amber-50 px-3 py-2 text-xs">
      <span>
        <strong className="capitalize">{nombre}</strong> · {cantidad} {unidad} · {tipo === 'ingrediente' ? 'masa' : 'preparación'} · {modo === 'por_lote' ? 'por lote' : 'por unidad'}
      </span>
      <button onClick={() => onQuitar(detalleId)} aria-label="Quitar" className="ml-2 text-red-700">
        <X size={14} />
      </button>
    </div>
  )
}
