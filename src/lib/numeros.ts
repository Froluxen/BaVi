/** Números en palabras es-ES → dígitos (cocina: "dos kilos y medio"). */

const BASE: Record<string, number> = {
  cero: 0, uno: 1, un: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5,
  seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12,
  trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17,
  dieciocho: 18, diecinueve: 19, veinte: 20, veintiuno: 21, veintidos: 22,
  veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26,
  veintisiete: 27, veintiocho: 28, veintinueve: 29, treinta: 30,
  cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80,
  noventa: 90, cien: 100, ciento: 100, mil: 1000, docena: 12, dozena: 12,
}

export const UNIDAD_SINONIMOS: Record<string, string> = {
  g: 'g', gr: 'g', grs: 'g', gramo: 'g', gramos: 'g',
  kg: 'kg', kilo: 'kg', kilos: 'kg', kilogramo: 'kg', kilogramos: 'kg',
  ml: 'ml', mililitro: 'ml', mililitros: 'ml',
  l: 'L', lt: 'L', lts: 'L', litro: 'L', litros: 'L',
  unid: 'unid', u: 'unid', unidad: 'unid', unidades: 'unid',
  huevo: 'unid', huevos: 'unid',
  garrafa: 'garrafa', garrafas: 'garrafa',
  // Inglés: los escribe el modelo de IA (nunca el usuario). Se toleran aquí
  // para no tumbar una decisión por la unidad; el prompt las prohíbe igual.
  piece: 'unid', pieces: 'unid', unit: 'unid', units: 'unid',
  gram: 'g', grams: 'g', kilogram: 'kg', kilograms: 'kg',
  milliliter: 'ml', milliliters: 'ml', liter: 'L', liters: 'L',
}

/** Quita tildes, minúsculas, colapsa espacios. */
export function normalizar(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9ñ\s.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export interface Cantidad {
  valor: number
  resto: string[] // tokens restantes tras consumir la cantidad
}

/**
 * Lee una cantidad al inicio de los tokens: dígitos o palabras,
 * con "y medio"/"y cuarto" y "medio kilo" (0.5 + unidad).
 */
export function leerCantidad(tokens: string[]): Cantidad | null {
  if (tokens.length === 0) return null
  const t0 = tokens[0]
  // "medio kilo" / "media garrafa"
  if ((t0 === 'medio' || t0 === 'media') && tokens.length >= 2 && UNIDAD_SINONIMOS[tokens[1]]) {
    return { valor: 0.5, resto: tokens.slice(1) }
  }
  let valor: number | null = null
  let usados = 0
  const num = Number(t0.replace(',', '.'))
  if (t0 !== '' && !Number.isNaN(num) && /[0-9]/.test(t0)) {
    valor = num
    usados = 1
  } else if (t0 in BASE) {
    valor = BASE[t0]
    usados = 1
    // "treinta y dos", "cincuenta y cinco"
    if (tokens[1] === 'y' && tokens[2] in BASE && BASE[tokens[2]] < 10) {
      valor += BASE[tokens[2]]
      usados = 3
    }
  } else {
    return null
  }
  let resto = tokens.slice(usados)
  if (resto[0] === 'y' && (resto[1] === 'medio' || resto[1] === 'media')) {
    valor += 0.5
    resto = resto.slice(2)
  } else if (resto[0] === 'y' && resto[1] === 'cuarto') {
    valor += 0.25
    resto = resto.slice(2)
  } else if (
    resto[0] && UNIDAD_SINONIMOS[resto[0]] && resto[1] === 'y' &&
    (resto[2] === 'medio' || resto[2] === 'media' || resto[2] === 'cuarto')
  ) {
    // "dos kilos y medio": la unidad queda entre el número y la fracción
    valor += resto[2] === 'cuarto' ? 0.25 : 0.5
    resto = [resto[0], ...resto.slice(3)]
  }
  return { valor, resto }
}

/** Distancia Levenshtein para fuzzy matching. */
export function levenshtein(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (m === 0) return n
  if (n === 0) return m
  let prev = Array.from({ length: n + 1 }, (_, j) => j)
  for (let i = 1; i <= m; i++) {
    const cur = [i]
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[n]
}
