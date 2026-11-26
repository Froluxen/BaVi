/**
 * Pruebas de los validadores de la IA intérprete del setup (puras).
 * Se ejecutan con `npm test` junto al resto.
 */
import { parsearJsonSeguro, resolverMencion, validarAccion, validarConfirmacion, validarExtraccion, validarLista, validarMetodo, validarNombre } from './extraccion'

export interface FalloSetup {
  nombre: string
  detalle: string
}

export function correrPruebasSetup(): FalloSetup[] {
  const fallos: FalloSetup[] = []
  const comprobar = (nombre: string, obtenido: unknown, esperado: unknown) => {
    if (JSON.stringify(obtenido) !== JSON.stringify(esperado)) {
      fallos.push({ nombre, detalle: `esperado ${JSON.stringify(esperado)} · obtenido ${JSON.stringify(obtenido)}` })
    }
  }
  comprobar('extracción válida', validarExtraccion({ cantidad: 2, unidad: 'kg', nombre: 'harina' }), {
    cantidad: 2,
    unidad: 'kg',
    nombre: 'harina',
  })
  comprobar('todo null → null', validarExtraccion({ cantidad: null, unidad: null, nombre: null }), null)
  comprobar('cantidad texto → null', validarExtraccion({ cantidad: 'dos', unidad: 'kg', nombre: 'x' }), null)
  comprobar('cantidad negativa → null', validarExtraccion({ cantidad: -3, unidad: 'kg', nombre: 'x' }), null)
  comprobar('unidad inventada → null', validarExtraccion({ cantidad: 1, unidad: 'tazas', nombre: 'x' }), null)
  comprobar('no objeto → null', validarExtraccion('hola'), null)
  comprobar('nombre se recorta a 60', validarExtraccion({ cantidad: null, unidad: null, nombre: 'x'.repeat(80) })?.nombre?.length, 60)
  comprobar('método válido', validarMetodo({ metodo: 'frito' }), 'frito')
  comprobar('método inválido → null', validarMetodo({ metodo: 'al vapor' }), null)
  comprobar('json con texto alrededor', parsearJsonSeguro('claro: {"a":1} listo') as object, { a: 1 })
  comprobar('sin llaves → null', parsearJsonSeguro('nada'), null)
  comprobar('lista válida de 2', validarLista({ items: [{ cantidad: 1, unidad: 'kg', nombre: 'harina' }, { cantidad: 200, unidad: 'g', nombre: 'azúcar' }] }), [
    { cantidad: 1, unidad: 'kg', nombre: 'harina' },
    { cantidad: 200, unidad: 'g', nombre: 'azúcar' },
  ])
  comprobar('lista filtra inválidos', validarLista({ items: [{ cantidad: 0, unidad: 'kg', nombre: 'x' }, { cantidad: 2, unidad: 'tazas', nombre: 'y' }, { cantidad: 1, unidad: null, nombre: 'z' }] }), [
    { cantidad: 1, unidad: null, nombre: 'z' },
  ])
  comprobar('lista sin items → vacía', validarLista({ otro: 1 }), [])
  comprobar('lista recorta a 12', validarLista({ items: Array.from({ length: 15 }, (_, i) => ({ cantidad: 1, unidad: 'g', nombre: `n${i}` })) }).length, 12)
  const noms = ['alfajores', 'pan casero']
  comprobar('mención número con verbo', resolverMencion('quita el 2', noms), 1)
  comprobar('mención número suelto', resolverMencion('2', noms), 1)
  comprobar('mención ordinal', resolverMencion('el segundo', noms), 1)
  comprobar('mención ordinal fem', resolverMencion('la primera', noms), 0)
  comprobar('mención último', resolverMencion('el último', noms), 1)
  comprobar('mención nombre parcial', resolverMencion('saca la harina', ['harina', 'azúcar']), 0)
  comprobar('mención typo', resolverMencion('arina', ['harina', 'azúcar']), 0)
  comprobar('mención fuera de rango → null', resolverMencion('quita el 5', noms), null)
  comprobar('mención vacía → null', resolverMencion('quita', noms), null)
  comprobar('lista vacía → null', resolverMencion('quita el 1', []), null)
  comprobar('mención no relacionada → null', resolverMencion('hola qué tal', noms), null)
  comprobar('acción válida', validarAccion({ accion: 'quitar', nombre: 'harina' }), { accion: 'quitar', nombre: 'harina' })
  comprobar('acción terminar válida', validarAccion({ accion: 'terminar', nombre: null }), { accion: 'terminar', nombre: null })
  comprobar('acción inválida → null', validarAccion({ accion: 'borrar todo', nombre: 'x' }), null)
  comprobar('acción sin objeto → null', validarAccion('quitalo'), null)
  comprobar('confirmación sí', validarConfirmacion({ r: 'si' }), 'si')
  comprobar('confirmación con tilde', validarConfirmacion({ r: 'sí' }), 'si')
  comprobar('confirmación no', validarConfirmacion({ r: 'no' }), 'no')
  comprobar('confirmación ambigua → null', validarConfirmacion({ r: '?' }), null)
  comprobar('confirmación otra cosa → null', validarConfirmacion({ r: 'tal vez' }), null)
  comprobar('nombre válido', validarNombre({ nombre: 'Masitas Ana', comando: false }), { nombre: 'Masitas Ana', comando: false })
  comprobar('comando detectado', validarNombre({ nombre: null, comando: true }), { nombre: null, comando: true })
  comprobar('nombre vacío sin comando → null', validarNombre({ nombre: '  ', comando: false }), null)
  return fallos
}
