/**
 * Respaldo y restauración de la base del teléfono por ADB/CDP.
 * Uso:
 *   node scripts/respaldo.mjs guardar [archivo]   (por defecto respaldo-<fecha>.json)
 *   node scripts/respaldo.mjs restaurar <archivo> (borra todo y repone)
 * No toca el modelo descargado ni la config de cerebro/piloto fuera de config.
 */
import { writeFileSync, readFileSync } from 'node:fs'
import { conectar } from './lib/cdp.mjs'

const TABLAS = ['productos', 'insumos', 'recetas', 'receta_detalle', 'producciones', 'movimientos', 'aliases', 'config']
const G = 'window.__bakedvis'
const modo = process.argv[2]
const archivo = process.argv[3] ?? `respaldo-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`

const { evaluar, cerrar } = await conectar()
try {
  if (modo === 'guardar') {
    const datos = await evaluar(
      `(async () => { const o = {}; for (const t of ${JSON.stringify(TABLAS)}) o[t] = await ${G}.db.table(t).toArray(); return o })()`,
    )
    writeFileSync(archivo, JSON.stringify(datos))
    const n = Object.values(datos).reduce((a, l) => a + l.length, 0)
    console.log(`guardado ${archivo} (${n} filas)`)
  } else if (modo === 'restaurar') {
    const datos = JSON.parse(readFileSync(archivo, 'utf8'))
    await evaluar(`(async () => {
      const datos = ${JSON.stringify(datos).replace(/</g, '\\u003c')}
      for (const t of ${JSON.stringify(TABLAS)}) await ${G}.db.table(t).clear();
      for (const t of ${JSON.stringify(TABLAS)}) {
        if (datos[t]?.length) await ${G}.db.table(t).bulkAdd(datos[t]);
      }
      return 'ok'
    })()`)
    console.log(`restaurado ${archivo}`)
  } else {
    console.error('Uso: node scripts/respaldo.mjs guardar|restaurar [archivo]')
    process.exit(2)
  }
} finally {
  cerrar()
}
