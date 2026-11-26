/**
 * Ejecuta las suites (IA local + stock + setup) y sale con código
 * distinto de 0 si falla algo.
 * Uso: npm test
 */
import { correrPruebas } from '../src/lib/ia/pruebas'
import { correrPruebasStock } from '../src/lib/pruebas-stock'
import { correrPruebasSetup } from '../src/lib/pruebas-setup'

const fallos = [...correrPruebasStock(), ...correrPruebasSetup()]

if (fallos.length === 0) {
  console.log('Stock+Setup: todas las pruebas pasaron.')
} else {
  console.error(`Stock+Setup: ${fallos.length} fallo(s):\n`)
  for (const f of fallos) {
    console.error(`  x ${f.nombre}`)
    if (f.detalle) console.error(`    ${f.detalle}`)
  }
}

for (const f of await correrPruebas()) fallos.push(f)

if (fallos.length === 0) {
  console.log('IA local: todas las pruebas pasaron.')
  process.exit(0)
}

console.error(`\nTotal: ${fallos.length} fallo(s):\n`)
for (const f of fallos) {
  console.error(`  x ${f.nombre}`)
  if ('detalle' in f && f.detalle) console.error(`    ${f.detalle}`)
}
process.exit(1)
