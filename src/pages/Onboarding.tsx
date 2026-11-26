import { useLiveQuery } from 'dexie-react-hooks'
import { ArrowLeft, ArrowRight, Check, Lightbulb, Mic, Volume2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { calcularCompras, consumoDiario, fijarStockInicial } from '../lib/core'
import { db, type Metodo, type ModoDescuento, type TipoDetalle, type UnidadBase } from '../lib/db'
import { leerCantidadLista } from '../lib/setup'
import { parsearJsonSeguro, validarExtraccion, validarLista } from '../lib/extraccion'
import { SKILL_CANTIDAD, SKILL_NOMBRE, SKILL_UNIDAD } from '../lib/ia/skills-setup'
import { preguntarIA } from '../lib/setup'
import { callar, escucharUnaVez, hablar, hablarAvisando, ttsDisponible, useLeyendo, vozDisponible } from '../lib/voice'
import { normalizar } from '../lib/numeros'
import { convertTolerante } from '../lib/units'
import type { TabId } from './Inicio'

const METODOS: Metodo[] = ['horneado', 'frito', 'mixto', 'otro']

const GUIAS = [
  'Te haré 4 preguntas por voz para dejar tu inventario listo. Habla al micrófono o toca los botones.',
  '¿Qué horneados haces? Dicta uno o varios y confirma la lista.',
  'Para cada producto dicta qué lleva tu receta y para cuántas piezas rinde.',
  'Dicta cuánto tienes de cada insumo. Si no sabes, omite.',
  'Revisa el resumen y confirma para empezar.',
]

const SUGERIDOS_EXTRAS: Record<string, { nombre: string; unidad: UnidadBase; cantidad: number }[]> = {
  frito: [{ nombre: 'aceite', unidad: 'L', cantidad: 0.5 }],
  horneado: [
    { nombre: 'gas', unidad: 'garrafa', cantidad: 0.05 },
    { nombre: 'papel manteca', unidad: 'unid', cantidad: 1 },
  ],
  mixto: [{ nombre: 'gas', unidad: 'garrafa', cantidad: 0.05 }],
  otro: [],
}

export default function Onboarding({ onTerminar }: { onTerminar: (irA?: TabId) => void }) {
  const [bienvenida, setBienvenida] = useState(true)
  const [iaSetup, setIaSetup] = useState<'local' | 'pc' | 'reglas'>('local')
  const [paso, setPaso] = useState(0)
  const productos = useLiveQuery(() => db.productos.orderBy('nombre').toArray(), [])
  const insumos = useLiveQuery(() => db.insumos.orderBy('nombre').toArray(), [])
  const mapaInsumos = Object.fromEntries((insumos ?? []).map((i) => [i.id!, i]))

  async function omitir() {
    await db.config.put({ key: 'onboarding_completado', value: '1' })
    onTerminar()
  }

  async function comenzar() {
    await db.config.put({ key: 'ia_setup', value: iaSetup })
    setBienvenida(false)
  }

  if (bienvenida) {
    return (
      <div className="mx-auto flex min-h-svh w-full max-w-md flex-col bg-amber-50 text-stone-900">
        <header className="arriba-segura sticky top-0 z-10 bg-amber-900 px-4 py-3 text-amber-50">
          <h1 className="text-lg font-bold">Bienvenido a Bakedvis</h1>
          <p className="text-xs opacity-80">Tu inventario de obrador, en tu teléfono</p>
        </header>
        <main className="flex-1 space-y-3 px-4 py-4">
          <div className="rounded-2xl bg-white p-4 shadow">
            <h2 className="font-semibold">Empecemos con tu obrador</h2>
            <p className="mt-1 text-sm text-stone-600">
              Te pediremos tu negocio, productos, recetas y stock en 5 pasos. Puedes escribir o dictar: el micrófono con IA rellena los campos por ti.
            </p>
          </div>
          <div className="rounded-2xl bg-white p-4 shadow">
            <h2 className="text-sm font-semibold">¿Qué IA transcribe tus dictados?</h2>
            <div className="mt-2 grid grid-cols-3 gap-2">
              <button onClick={() => setIaSetup('local')}
                className={`rounded-xl py-2.5 text-sm font-bold ${iaSetup === 'local' ? 'bg-amber-700 text-white shadow' : 'bg-amber-100 text-amber-900'}`}>
                IA local
              </button>
              <button onClick={() => setIaSetup('pc')}
                className={`rounded-xl py-2.5 text-sm font-bold ${iaSetup === 'pc' ? 'bg-amber-700 text-white shadow' : 'bg-amber-100 text-amber-900'}`}>
                IA del PC
              </button>
              <button onClick={() => setIaSetup('reglas')}
                className={`rounded-xl py-2.5 text-sm font-bold ${iaSetup === 'reglas' ? 'bg-amber-700 text-white shadow' : 'bg-amber-100 text-amber-900'}`}>
                Solo reglas
              </button>
            </div>
            <p className="mt-1.5 text-[11px] text-stone-500">
              La del PC necesita el cable USB y Ollama; si no responde, se sigue con reglas.
            </p>
          </div>
          <button onClick={comenzar}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-700 py-3 text-sm font-bold text-white shadow">
            <Mic size={16} /> Comenzar setup
          </button>
          <button onClick={omitir} className="w-full py-2 text-xs font-bold text-stone-500">
            Omitir por ahora
          </button>
        </main>
      </div>
    )
  }

  return (
    <div className="mx-auto flex min-h-svh w-full max-w-md flex-col bg-amber-50 text-stone-900">
      <header className="arriba-segura sticky top-0 z-10 flex items-center justify-between bg-amber-900 px-4 py-3 text-amber-50">
        <div>
          <h1 className="text-lg font-bold">Setup inicial</h1>
          <p className="text-xs opacity-80">Paso {paso + 1} de 5</p>
        </div>
        <div className="flex gap-2">
          {ttsDisponible() && (
            <button onClick={() => hablar(GUIAS[paso])} aria-label="Escuchar guía" className="rounded-full bg-amber-800 p-2.5">
              <Volume2 size={18} />
            </button>
          )}
          <button onClick={omitir} className="rounded-full bg-amber-800 px-3 py-2 text-xs">Omitir</button>
        </div>
      </header>

      <div className="flex gap-1 px-4 pt-3">
        {GUIAS.map((_, i) => (
          <span key={i} className={`h-1.5 flex-1 rounded-full ${i <= paso ? 'bg-amber-700' : 'bg-amber-200'}`} />
        ))}
      </div>

      <main className="flex-1 px-4 py-4">
        {paso === 0 && <PasoNegocio />}
        {paso === 1 && <PasoProductos productos={productos ?? []} />}
        {paso === 2 && <PasoRecetas productos={productos ?? []} mapaInsumos={mapaInsumos} />}
        {paso === 3 && <PasoStock insumos={insumos ?? []} />}
        {paso === 4 && <PasoRevision onTerminar={onTerminar} />}
      </main>

      <footer className="abajo-segura flex gap-2 px-4 pb-6">
        {paso > 0 && (
          <button onClick={() => setPaso(paso - 1)} className="flex items-center gap-1.5 rounded-2xl bg-white px-5 py-4 text-base font-bold text-stone-700 shadow">
            <ArrowLeft size={18} /> Atrás
          </button>
        )}
        {paso < 4 && (
          <button onClick={() => setPaso(paso + 1)} className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-amber-700 py-4 text-base font-bold text-white shadow">
            Siguiente <ArrowRight size={18} />
          </button>
        )}
      </footer>
    </div>
  )
}

/** Lee en voz alta cada tarjeta a confirmar (una vez por contenido nuevo). */
function useAnuncio(texto: string | null) {
  const ultimo = useRef<string | null>(null)
  useEffect(() => {
    if (texto && texto !== ultimo.current) {
      ultimo.current = texto
      hablarAvisando(texto)
    }
  }, [texto])
}

type CerebroDictado = 'local' | 'pc' | 'reglas'

/** Preferencia de IA para dictados (la elige en bienvenida). */
async function leerIaSetup(): Promise<CerebroDictado> {
  const v = (await db.config.get('ia_setup'))?.value
  return v === 'pc' || v === 'reglas' ? v : 'local'
}

const SISTEMA_LOTE = [SKILL_CANTIDAD, SKILL_UNIDAD, SKILL_NOMBRE, 'Extrae los ingredientes. Responde SOLO {"items": [{"cantidad": número, "unidad": "g|kg|ml|L|unid|garrafa" o null, "nombre": texto}]}. Sin explicaciones.'].join('\n')
const SISTEMA_UNO = [SKILL_CANTIDAD, SKILL_UNIDAD, 'Extrae la cantidad. Responde SOLO {"cantidad": número o null, "unidad": "g|kg|ml|L|unid|garrafa" o null, "nombre": texto o null}. Sin explicaciones.'].join('\n')

/** Botón de dictado con IA: transcribe y entrega el texto (la pantalla interpreta). */
function DictarBoton({ titulo, onTexto }: { titulo: string; onTexto: (t: string) => Promise<void> }) {
  const [estado, setEstado] = useState<'libre' | 'escuchando' | 'pensando'>('libre')
  const [error, setError] = useState('')
  const leyendo = useLeyendo()
  if (!vozDisponible()) return null
  async function dictar() {
    try {
      callar()
      setError('')
      setEstado('escuchando')
      const t = await escucharUnaVez()
      if (!t) return
      setEstado('pensando')
      await onTexto(t)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error de dictado')
    } finally {
      setEstado('libre')
    }
  }
  const ocupado = estado !== 'libre' || leyendo
  return (
    <span className="flex flex-col items-center">
      <button onClick={dictar} disabled={ocupado} aria-label={titulo}
        className={`flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold shadow disabled:opacity-50 ${
          ocupado ? 'animate-pulse bg-red-700 text-white' : 'bg-sky-700 text-white'
        }`}>
        <Mic size={14} /> {estado === 'libre' ? (leyendo ? 'Hablando…' : titulo) : estado === 'escuchando' ? 'Escuchando…' : 'Pensando…'}
      </button>
      {error && <span className="text-[10px] text-red-700">{error}</span>}
    </span>
  )
}

function PasoNegocio() {
  const nombre = useLiveQuery(async () => (await db.config.get('nombre_negocio'))?.value ?? '', [])
  const [pend, setPend] = useState<string | null>(null)
  useAnuncio(pend ? `¿${pend} está bien? Confirma para seguir.` : null)
  async function guardar() {
    if (!pend) return
    await db.config.put({ key: 'nombre_negocio', value: pend })
    setPend(null)
  }
  return (
    <div className="space-y-3">
      <div className="rounded-3xl bg-white p-5 text-center shadow-lg">
        <h2 className="text-lg font-extrabold">¿Cómo se llama tu emprendimiento?</h2>
        <div className="mt-3 flex justify-center">
          <DictarBoton titulo="Dictar nombre" onTexto={async (t) => {
            if (t.trim().length >= 2) setPend(t.trim().slice(0, 60))
          }} />
        </div>
        {nombre ? <p className="mt-2 text-xs text-stone-500">Actual: <strong>{nombre}</strong></p> : null}
      </div>
      {pend && (
        <div className="rounded-3xl bg-emerald-50 p-5 text-center shadow-lg">
          <p className="text-sm text-stone-500">¿Está bien así?</p>
          <p className="text-xl font-extrabold">«{pend}»</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button onClick={guardar} className="rounded-2xl bg-emerald-700 py-3 text-base font-bold text-white">Confirmar</button>
            <button onClick={() => setPend(null)} className="rounded-2xl bg-white py-3 text-base font-bold shadow">Repetir</button>
          </div>
        </div>
      )}
      <p className="text-xs text-stone-500">Pulsa la bocina de arriba para escuchar cada paso en voz alta.</p>
    </div>
  )
}

function PasoProductos({ productos }: { productos: { id?: number; nombre: string; metodo: Metodo; prod_diaria_est: number | null }[] }) {
  const [metodo, setMetodo] = useState<Metodo>('horneado')
  const [diaria, setDiaria] = useState('')
  const [error, setError] = useState('')
  const [ultimos, setUltimos] = useState<string[]>([])
  useAnuncio(ultimos.length > 0 ? `Anoté ${ultimos.join(', ')}` : null)

  async function dictarProductos(t: string) {
    const nombres = normalizar(t)
      .split(/\s+y\s+|[,;]/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2)
    if (nombres.length === 0) {
      setError('No entendí nombres; prueba "alfajores y pan"')
      return
    }
    // Auto-guardado: entran directo a la lista de abajo.
    setError('')
    const agregados: string[] = []
    for (const n of nombres) {
      const existe = await db.productos.where('nombre').equals(n).first()
      if (existe) continue
      await agregar(n)
      agregados.push(n)
    }
    setUltimos(agregados)
    if (agregados.length === 0) setError('Ya estaban en la lista')
  }

  async function agregar(nom: string) {
    const n = nom.trim().toLowerCase()
    if (!n) return
    const existe = await db.productos.where('nombre').equals(n).first()
    if (existe) {
      setError('Ese producto ya está en la lista')
      return
    }
    await db.productos.add({ nombre: n, metodo, prod_diaria_est: diaria === '' ? null : Number(diaria) })
    setError('')
  }

  async function dictarDiaria(t: string) {
    const c = leerCantidadLista(normalizar(t))
    if (!c || c.valor < 0) {
      setError('No entendí cuántos; prueba "30 al día"')
      return
    }
    setError('')
    setDiaria(String(Math.round(c.valor)))
  }

  return (
    <div className="space-y-3">
      <div className="rounded-3xl bg-white p-5 text-center shadow-lg">
        <h2 className="text-lg font-extrabold">¿Qué horneados haces?</h2>
        <div className="mt-3 flex justify-center">
          <DictarBoton titulo="Dictar productos" onTexto={dictarProductos} />
        </div>
        <p className="mt-2 text-xs text-stone-500">Di uno o varios: "alfajores y pan casero".</p>
        <div className="mt-3">
          <p className="text-xs font-bold text-stone-500">¿Cómo se preparan?</p>
          <div className="mt-1.5 grid grid-cols-4 gap-1.5">
            {METODOS.map((m) => (
              <button key={m} onClick={() => setMetodo(m)}
                className={`rounded-xl py-2.5 text-sm font-bold capitalize ${metodo === m ? 'bg-amber-700 text-white shadow' : 'bg-amber-100 text-amber-900'}`}>
                {m}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-3 flex items-center justify-center gap-2">
          <span className="text-xs text-stone-500">¿Cuántos al día? <strong>{diaria === '' ? 'sin definir' : diaria}</strong></span>
          <DictarBoton titulo="Dictar" onTexto={dictarDiaria} />
          {diaria !== '' && (
            <button onClick={() => setDiaria('')} className="text-xs font-bold text-stone-500 underline">Quitar</button>
          )}
        </div>
        {error && <p className="mt-1 text-xs text-red-700">{error}</p>}
      </div>
      {productos.map((p) => (
        <div key={p.id} className="flex items-center justify-between rounded-2xl bg-white px-3 py-2 text-sm shadow">
          <span><strong className="capitalize">{p.nombre}</strong> <span className="text-xs text-stone-400">· {p.metodo} · {p.prod_diaria_est != null ? `${p.prod_diaria_est} u/día` : '≈ sin definir'}</span></span>
          <button onClick={async () => {
            const r = await db.recetas.where('producto_id').equals(p.id!).first()
            if (r) {
              await db.receta_detalle.where('receta_id').equals(r.id!).delete()
              await db.recetas.delete(r.id!)
            }
            await db.productos.delete(p.id!)
          }} className="text-xs text-red-700 underline">quitar</button>
        </div>
      ))}
    </div>
  )
}

function PasoRecetas({ productos, mapaInsumos }: {
  productos: { id?: number; nombre: string; metodo: Metodo }[]
  mapaInsumos: Record<number, { id?: number; nombre: string; unidad_base: UnidadBase }>
}) {
  const [idx, setIdx] = useState(0)
  const p = productos[idx]
  if (!p) return <p className="rounded-2xl bg-white p-4 text-sm text-stone-500 shadow">Agrega al menos un producto en el paso anterior para definir su receta.</p>
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <button disabled={idx === 0} onClick={() => setIdx(idx - 1)} className="rounded-xl bg-white px-3 py-2 text-xs font-bold shadow disabled:opacity-40">Anterior</button>
        <span className="text-xs text-stone-500">{idx + 1} de {productos.length}</span>
        <button disabled={idx >= productos.length - 1} onClick={() => setIdx(idx + 1)} className="rounded-xl bg-white px-3 py-2 text-xs font-bold shadow disabled:opacity-40">Siguiente</button>
      </div>
      <RecetaDe productoId={p.id!} nombre={p.nombre} metodo={p.metodo} mapaInsumos={mapaInsumos} />
    </div>
  )
}

function RecetaDe({ productoId, nombre, metodo, mapaInsumos }: {
  productoId: number; nombre: string; metodo: Metodo
  mapaInsumos: Record<number, { id?: number; nombre: string; unidad_base: UnidadBase }>
}) {
  const receta = useLiveQuery(() => db.recetas.where('producto_id').equals(productoId).first(), [productoId])
  const detalles = useLiveQuery(async () => {
    const r = await db.recetas.where('producto_id').equals(productoId).first()
    return r ? db.receta_detalle.where('receta_id').equals(r.id!).toArray() : []
  }, [productoId])
  const [rinde, setRinde] = useState('')
  const [tipo, setTipo] = useState<TipoDetalle>('ingrediente')
  const [modo, setModo] = useState<ModoDescuento>('por_lote')
  const [info, setInfo] = useState('')
  const [pend, setPend] = useState<{ cantidad: number; unidad: string | null; nombre: string }[]>([])

  async function dictarReceta(t: string) {
    if (!receta) {
      setInfo('Primero guarda el rendimiento para dictar ingredientes')
      return
    }
    const ia = await leerIaSetup()
    setInfo('')
    const bruto = await preguntarIA(ia, SISTEMA_LOTE, t)
    const items = validarLista(parsearJsonSeguro(bruto ?? ''))
    if (items.length === 0) {
      setInfo('No entendí ingredientes; prueba "un kilo de harina y 200 de azúcar"')
      return
    }
    // Auto-guardado: los completos entran directo (avisando duplicados);
    // los sin unidad quedan pendientes con chips.
    let nuevos = 0
    let repetidos = 0
    const sinUnidad: { cantidad: number; unidad: null; nombre: string }[] = []
    for (const it of items) {
      if (!it.unidad) {
        sinUnidad.push({ cantidad: it.cantidad, unidad: null, nombre: it.nombre })
        continue
      }
      const r = await addDictado({ cantidad: it.cantidad, unidad: it.unidad as UnidadBase, nombre: it.nombre })
      if (r === 'ok') nuevos++
      else repetidos++
    }
    setPend((l) => {
      const previos = new Set(l.map((x) => x.nombre))
      const mas = sinUnidad.filter((it) => !previos.has(it.nombre))
      return [...l, ...mas]
    })
    const partes: string[] = []
    if (nuevos > 0) partes.push(`Anotados ${nuevos}`)
    if (repetidos > 0) partes.push(`${repetidos} ya estaban`)
    if (sinUnidad.length > 0) partes.push(`a ${sinUnidad.length} les falta unidad`)
    if (partes.length > 0) setInfo(partes.join(', ') + '.')
  }

  async function addDictado(it: { cantidad: number; unidad: string; nombre: string }): Promise<'ok' | 'duplicado'> {
    if (!receta) return 'ok'
    let ins = Object.values(mapaInsumos).find((i) => i.nombre === it.nombre)
    let iid = ins?.id
    if (!iid) {
      iid = (await db.insumos.add({
        nombre: it.nombre, unidad_base: it.unidad as UnidadBase, stock_actual: 0,
        stock_minimo: 0, stock_objetivo: 0, dias_compra_frecuencia: 7, es_aprox: false,
      })) as number
    }
    const ya = await db.receta_detalle.where('receta_id').equals(receta.id!).toArray()
    if (ya.some((d) => d.insumo_id === iid)) return 'duplicado'
    await db.receta_detalle.add({ receta_id: receta.id!, insumo_id: iid, cantidad: it.cantidad, unidad: it.unidad, tipo, modo })
    return 'ok'
  }

  async function completarPendiente(i: number, unidad: UnidadBase) {
    const it = pend[i]
    if (!it) return
    await addDictado({ cantidad: it.cantidad, unidad, nombre: it.nombre })
    setPend((l) => l.filter((_, j) => j !== i))
  }

  async function guardarRinde() {
    const n = Number(rinde)
    if (!n || n <= 0) {
      setInfo('Rinde debe ser mayor a 0')
      return
    }
    if (receta) await db.recetas.update(receta.id!, { rinde_piezas: n, es_estimada: false })
    else await db.recetas.add({ producto_id: productoId, rinde_piezas: n, es_estimada: false })
    setRinde('')
    setInfo('')
  }

  async function agregarExtra(extra: { nombre: string; unidad: UnidadBase; cantidad: number }) {
    if (!receta) {
      setInfo('Primero guarda el rendimiento para agregar extras')
      return
    }
    let ins = Object.values(mapaInsumos).find((i) => i.nombre === extra.nombre)
    let iid = ins?.id
    if (!iid) {
      iid = (await db.insumos.add({
        nombre: extra.nombre, unidad_base: extra.unidad, stock_actual: 0,
        stock_minimo: 0, stock_objetivo: 0, dias_compra_frecuencia: 30, es_aprox: true,
      })) as number
    }
    await db.receta_detalle.add({ receta_id: receta.id!, insumo_id: iid, cantidad: extra.cantidad, unidad: extra.unidad, tipo: 'consumible', modo: 'por_lote' })
  }

  async function cambiarCantidad(detalleId: number, nueva: number) {
    if (!nueva || nueva <= 0) return
    await db.receta_detalle.update(detalleId, { cantidad: nueva })
  }

  async function dictarRinde(t: string) {
    const c = leerCantidadLista(normalizar(t))
    if (!c || c.valor <= 0) {
      setInfo('No entendí el rinde; prueba "rinde 20"')
      return
    }
    setInfo('')
    setRinde(String(Math.max(1, Math.round(c.valor))))
  }

  return (
    <div className="rounded-3xl bg-white p-5 shadow-lg">
      <h2 className="text-lg font-extrabold capitalize">{nombre}</h2>
      <div className="mt-1 flex items-center justify-center gap-2">
        <span className="text-sm text-stone-600">Rinde: <strong>{rinde !== '' ? `${rinde} piezas` : receta ? `${receta.rinde_piezas} piezas` : 'sin definir'}</strong></span>
        <DictarBoton titulo="Dictar rinde" onTexto={dictarRinde} />
        <button onClick={guardarRinde} className="rounded-xl bg-amber-700 px-3 py-2 text-sm font-bold text-white">OK</button>
      </div>

      <div className="mt-2 space-y-1">
        {(detalles ?? []).map((d) => (
          <div key={d.id} className="flex items-center gap-1.5 rounded-xl bg-amber-50 px-2 py-1.5 text-xs">
            <span className="flex-1 capitalize"><strong>{mapaInsumos[d.insumo_id]?.nombre ?? '…'}</strong> · {d.tipo === 'ingrediente' ? 'masa' : 'prep.'} · {d.modo === 'por_lote' ? 'lote' : 'u.'}</span>
            <button onClick={() => cambiarCantidad(d.id!, d.cantidad - pasoAjuste(d.unidad))} aria-label="Menos" className="rounded-lg bg-white px-2 py-1 font-bold shadow">−</button>
            <span className="min-w-10 text-center font-bold">{d.cantidad} {d.unidad}</span>
            <button onClick={() => cambiarCantidad(d.id!, d.cantidad + pasoAjuste(d.unidad))} aria-label="Más" className="rounded-lg bg-white px-2 py-1 font-bold shadow">+</button>
            <button onClick={() => db.receta_detalle.delete(d.id!)} aria-label="Quitar" className="text-red-700"><X size={13} /></button>
          </div>
        ))}
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5">
        {(SUGERIDOS_EXTRAS[metodo] ?? []).map((s) => (
          <button key={s.nombre} onClick={() => agregarExtra(s)} className="flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-900">
            <Lightbulb size={11} /> + {s.nombre} ({s.cantidad} {s.unidad}/lote)
          </button>
        ))}
      </div>

      <div className="mt-2 grid grid-cols-2 gap-2">
        <div>
          <p className="text-[11px] font-bold text-stone-500">Tipo</p>
          <div className="mt-1 grid grid-cols-2 gap-1">
            {(['ingrediente', 'consumible'] as TipoDetalle[]).map((o) => (
              <button key={o} onClick={() => setTipo(o)}
                className={`rounded-lg py-1.5 text-xs font-bold ${tipo === o ? 'bg-amber-700 text-white' : 'bg-amber-100 text-amber-900'}`}>
                {o === 'ingrediente' ? 'Masa' : 'Prep.'}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="text-[11px] font-bold text-stone-500">Modo</p>
          <div className="mt-1 grid grid-cols-2 gap-1">
            {(['por_lote', 'por_unidad'] as ModoDescuento[]).map((o) => (
              <button key={o} onClick={() => setModo(o)}
                className={`rounded-lg py-1.5 text-xs font-bold ${modo === o ? 'bg-amber-700 text-white' : 'bg-amber-100 text-amber-900'}`}>
                {o === 'por_lote' ? 'Lote' : 'U.'}
              </button>
            ))}
          </div>
        </div>
      </div>
      {info && <p className="mt-1 text-xs text-red-700">{info}</p>}
      <div className="mt-2 flex justify-center">
        <DictarBoton titulo="Dictar receta" onTexto={dictarReceta} />
      </div>
      {pend.length > 0 && (
        <div className="mt-2 space-y-1 rounded-xl bg-sky-50 p-2">
          <p className="text-xs font-bold text-sky-900">Les falta la unidad, tócala:</p>
          {pend.map((it, i) => (
            <div key={`${it.nombre}-${i}`} className="rounded-lg bg-white px-2 py-1 text-xs shadow">
              <div className="flex items-center gap-1.5">
                <span className="flex-1"><strong>{it.cantidad}</strong> de {it.nombre}</span>
                <button onClick={() => setPend((l) => l.filter((_, j) => j !== i))} aria-label="Descartar" className="text-red-700">
                  <X size={13} />
                </button>
              </div>
              <div className="mt-1 grid grid-cols-6 gap-1">
                {(['g', 'kg', 'ml', 'L', 'unid', 'garrafa'] as UnidadBase[]).map((u) => (
                  <button key={u} onClick={() => completarPendiente(i, u)}
                    className="rounded-md bg-amber-100 py-1 text-[11px] font-bold text-amber-900">
                    {u}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** Paso +/- para ajustar cantidades con botones (sin escribir). */
function pasoAjuste(unidad: string): number {
  switch (unidad) {
    case 'g':
      return 50
    case 'ml':
      return 100
    case 'kg':
    case 'L':
      return 0.5
    default:
      return 1
  }
}

function PasoStock({ insumos }: {
  insumos: { id?: number; nombre: string; unidad_base: UnidadBase; stock_actual: number; stock_minimo: number; stock_objetivo: number; dias_compra_frecuencia: number }[]
}) {
  if (insumos.length === 0) return <p className="rounded-2xl bg-white p-4 text-sm text-stone-500 shadow">Aún no hay insumos: se crean solos desde las recetas del paso anterior.</p>
  return (
    <div className="space-y-2">
      {insumos.map((i) => <InsumoStock key={i.id} insumo={i} />)}
    </div>
  )
}

function InsumoStock({ insumo }: {
  insumo: { id?: number; nombre: string; unidad_base: UnidadBase; stock_actual: number; stock_minimo: number; stock_objetivo: number; dias_compra_frecuencia: number }
}) {
  const [stock, setStock] = useState(String(insumo.stock_actual))
  const [minimo, setMinimo] = useState(String(insumo.stock_minimo))
  const [sugerencia, setSugerencia] = useState('')
  const [ok, setOk] = useState(false)
  const [avisoDictado, setAvisoDictado] = useState('')

  async function dictarStock(t: string) {
    const ia = await leerIaSetup()
    setAvisoDictado('')
    const bruto = await preguntarIA(ia, SISTEMA_UNO, t)
    const dec = validarExtraccion(parsearJsonSeguro(bruto ?? ''))
    if (dec?.cantidad == null || dec.cantidad < 0) {
      setAvisoDictado('No entendí la cantidad, repite en voz alta.')
      return
    }
    const base = insumo.unidad_base
    let valor = dec.cantidad
    if (dec.unidad) {
      const enBase = convertTolerante(dec.cantidad, dec.unidad, base)
      if (enBase == null) {
        setAvisoDictado(`Dijo ${dec.unidad}, repite en ${base}.`)
        return
      }
      valor = Math.round(enBase * 100) / 100
    }
    setStock(String(valor))
    await guardarCon(valor)
  }

  async function sugerir() {
    const { consumo, estimado } = await consumoDiario(insumo.id!)
    if (consumo <= 0) {
      setSugerencia('Aún sin consumo: define producción diaria o receta')
      return
    }
    const min = consumo * 3
    const minR = Math.round(min * 100) / 100
    setMinimo(String(minR))
    await db.insumos.update(insumo.id!, { stock_minimo: minR, stock_objetivo: Math.max(minR * 2, insumo.stock_objetivo) })
    setOk(true)
    setSugerencia(`Mínimo aplicado: ${minR} ${insumo.unidad_base}${estimado ? ' (estimado)' : ''}.`)
  }

  async function guardarCon(s: number) {
    const m = Number(minimo) || 0
    await db.insumos.update(insumo.id!, { stock_minimo: m, stock_objetivo: Math.max(m * 2, insumo.stock_objetivo) })
    const actual = (await db.insumos.get(insumo.id!))!.stock_actual
    const delta = s - actual
    if (delta !== 0) await fijarStockInicial(insumo.id!, s, insumo.unidad_base)
    setOk(true)
  }

  return (
    <div className="rounded-2xl bg-white p-3 shadow">
      <p className="font-semibold capitalize">{insumo.nombre} <span className="text-xs font-normal text-stone-400">({insumo.unidad_base})</span></p>
      <div className="mt-1.5 grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-amber-50 px-3 py-2 text-center">
          <p className="text-[11px] text-stone-500">Tengo ahora</p>
          <p className="text-lg font-extrabold">{stock} {insumo.unidad_base}</p>
        </div>
        <div className="rounded-xl bg-amber-50 px-3 py-2 text-center">
          <p className="text-[11px] text-stone-500">Mínimo</p>
          <p className="text-lg font-extrabold">{minimo === '' ? '—' : minimo}</p>
        </div>
      </div>
      <div className="mt-2 flex justify-center">
        <DictarBoton titulo={`Dictar stock de ${insumo.nombre}`} onTexto={dictarStock} />
      </div>
      {sugerencia && <p className="mt-1 text-[11px] text-blue-900">{sugerencia}</p>}
      {avisoDictado && <p className="mt-1 text-[11px] text-red-700">{avisoDictado}</p>}
      <div className="mt-2 flex gap-2">
        <button onClick={sugerir} className="flex flex-1 items-center justify-center gap-1 rounded-xl bg-blue-50 py-2.5 text-xs font-bold text-blue-900">
          <Lightbulb size={13} /> Sugerir y aplicar mínimo
        </button>
        {ok && <span className="flex items-center gap-1 rounded-xl bg-green-700 px-3 py-2 text-xs font-bold text-white"><Check size={13} /> OK</span>}
      </div>
    </div>
  )
}

function PasoRevision({ onTerminar }: { onTerminar: () => void }) {
  const productos = useLiveQuery(() => db.productos.toArray(), [])
  const insumos = useLiveQuery(() => db.insumos.toArray(), [])
  const recetas = useLiveQuery(() => db.recetas.toArray(), [])
  const compras = useLiveQuery(() => calcularCompras(), [])

  async function terminar() {
    await db.config.put({ key: 'onboarding_completado', value: '1' })
    onTerminar()
  }

  return (
    <div className="space-y-3">
      <div className="rounded-2xl bg-white p-4 shadow">
        <h2 className="font-semibold">Resumen</h2>
        <ul className="mt-2 space-y-1 text-sm text-stone-600">
          <li>Productos: <strong>{(productos ?? []).length}</strong></li>
          <li>Recetas definidas: <strong>{(recetas ?? []).length}</strong></li>
          <li>Insumos: <strong>{(insumos ?? []).length}</strong></li>
          <li>Lista de compras inicial: <strong>{(compras ?? []).length} pendiente(s)</strong></li>
        </ul>
      </div>
      <button onClick={terminar} className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-green-700 py-3 font-bold text-white">
        <Check size={18} /> Empezar a usar Bakedvis
      </button>
    </div>
  )
}
