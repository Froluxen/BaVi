/**
 * Skills del setup con IA: tarjetas de conocimiento en español que la IA
 * recibe según la fase para interpretar dictado libre. Las reglas solo
 * validan la estructura; lo que no valida se repregunta.
 */
export const SKILL_CANTIDAD = [
  'Cómo leer cantidades en español:',
  '- Dígitos con punto o coma decimal: 20, 2.5, 2,5.',
  '- Palabras: uno, dos, treinta, cien, mil. "treinta y dos" = 32.',
  '- Docenas: "una docena" = 12, "media docena" = 6, "dos docenas" = 24.',
  '- Fracciones: "medio" = 0.5, "tres cuartos" = 0.75, "un tercio" = 0.33.',
  '- Unidad pegada al número: "2kg" = 2 kilos.',
  '- "más o menos", "aprox", "como" se ignoran.',
].join('\n')

export const SKILL_UNIDAD = [
  'Unidades válidas: g, kg, ml, L, unid, garrafa.',
  'Mapeos: kilo(s), kilogramo(s) → kg; gramo(s) → g; litro(s) → L; mililitro(s) → ml; unidad(es), pieza(s) → unid.',
  'Si la unidad no es ninguna de estas (taza, cucharada, paquete), responde null en unidad.',
].join('\n')

export const SKILL_NOMBRE = [
  'Los nombres se copian literalmente como los dice el usuario, en minúsculas.',
  'Quita muletillas ("este", "pues", "bueno", "eh", "mira", "o sea") y artículos de más, pero nunca inventes ni corrijas el nombre.',
].join('\n')

export const SKILL_LISTA = [
  'El usuario gestiona listas hablando. Intenciones:',
  '- agregar: propone algo nuevo ("pan casero", "agrega azúcar").',
  '- quitar: saca algo ("quita el 2", "saca la harina", "el segundo", "ese no").',
  '- confirmar: acepta lo mostrado ("sí", "sí dale", "claro", "perfecto", "dale").',
  '- terminar: cierra la lista ("listo", "nada más", "ya estaría", "eso es todo").',
  'Las referencias pueden ser número ("2"), ordinal ("segundo", "primero"), "último" o nombre parcial.',
].join('\n')

export const SKILL_SI_NO = [
  'Clasifica la respuesta: "si" (sí, sip, vale, dale, ok, claro, perfecto, obvio, exacto, de una), "no" (no, nop, para nada, mejor no) o "?" si es ambiguo o no responde eso.',
].join('\n')

export const SKILL_METODO = [
  'Clasifica la preparación: horneado (horno, al horno, horneada), frito (frito, freír, fritura), mixto, u otro si no es ninguno.',
].join('\n')

export const SKILL_NEGOCIO = [
  'El usuario dice el nombre de su negocio (texto libre: "Masitas Ana").',
  'Si en vez del nombre dice un comando, saludo o duda ("nada más", "no sé", "hola", "listo"), responde {"nombre": null, "comando": true}.',
  'Si da el nombre, responde {"nombre": "texto tal cual", "comando": false}.',
].join('\n')
