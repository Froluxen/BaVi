/**
 * Formato xLAM para function calling (F2-LLM.3, modelo xLAM-1b-fc-r).
 * El modelo rinde con SU formato oficial: un solo mensaje de usuario con
 * cuatro bloques (tarea, herramientas, formato, consulta). La salida
 * {"tool_calls":[{name, arguments}]} se mapea a Decision en adaptador.ts.
 */
import { textoCatalogos } from './prompt'
import type { Turno } from './index'

// Historial corto: el prompt xLAM ya es largo con las 6 herramientas.
const HIST_MAX = 2
const TURNO_MAX = 120

const TAREA =
  'Eres Bavi, asistente de inventario de un obrador. Compón UNA llamada a las funciones según el mensaje. Si ninguna sirve o faltan datos, usa responder.'

interface Parametro {
  description: string
  type?: string
  enum?: string[]
}

interface Herramienta {
  name: string
  description: string
  parameters: Record<string, Parametro>
  required?: string[]
}

/** Toda herramienta pide `respuesta`: frase corta en español para voz alta. */
const RESPUESTA: Parametro = {
  description: 'Frase corta en español para leer en voz alta, 20 palabras máximo. Obligatoria siempre.',
  type: 'string',
}

const HERRAMIENTAS: Herramienta[] = [
  {
    name: 'consultar_stock',
    description: 'Stock de un insumo ("cuánta harina me queda") o alertas de todo ("qué me falta"). Nombre LITERAL de la lista.',
    parameters: {
      insumo: { description: 'Nombre literal o null para todo.', type: 'string' },
      respuesta: RESPUESTA,
    },
    required: ['respuesta'],
  },
  {
    name: 'registrar_produccion',
    description: '"hoy hice N producto". Solo se propone. Producto LITERAL.',
    parameters: {
      producto: { description: 'Nombre literal.', type: 'string' },
      cantidad: { description: 'Piezas, número.', type: 'number' },
      respuesta: RESPUESTA,
    },
    required: ['producto', 'cantidad', 'respuesta'],
  },
  {
    name: 'registrar_entrada',
    description: 'Compra o salida ("ya compré 5 kilos de azúcar"). Negativo resta. Nombres LITERAL.',
    parameters: {
      insumo: { description: 'Nombre literal.', type: 'string' },
      cantidad: { description: 'Número, negativo resta.', type: 'number' },
      unidad: { description: 'Unidad.', type: 'string', enum: ['g', 'kg', 'ml', 'L', 'unid', 'garrafa'] },
      respuesta: RESPUESTA,
    },
    required: ['insumo', 'cantidad', 'respuesta'],
  },
  {
    name: 'leer_compras',
    description: '"qué debo comprar".',
    parameters: { respuesta: RESPUESTA },
    required: ['respuesta'],
  },
  {
    name: 'agregar_receta_extra',
    description: '"agregale X al producto Y".',
    parameters: {
      producto: { description: 'Nombre literal.', type: 'string' },
      insumo: { description: 'Nombre literal.', type: 'string' },
      cantidad: { description: 'Número.', type: 'number' },
      unidad: { description: 'Unidad.', type: 'string', enum: ['g', 'kg', 'ml', 'L', 'unid', 'garrafa'] },
      respuesta: RESPUESTA,
    },
    required: ['producto', 'insumo', 'cantidad', 'unidad', 'respuesta'],
  },
  {
    name: 'responder',
    description: 'Saludos, dudas o lo que no encaja. Explica en la respuesta.',
    parameters: { respuesta: RESPUESTA },
    required: ['respuesta'],
  },
  {
    name: 'consultar_receta',
    description: 'Qué lleva un producto ("qué lleva el alfajor"). Nombre LITERAL.',
    parameters: {
      producto: { description: 'Nombre literal.', type: 'string' },
      respuesta: RESPUESTA,
    },
    required: ['producto', 'respuesta'],
  },
  {
    name: 'consultar_produccion',
    description: 'Si alcanza para N piezas ("quiero hacer 60 alfajores").',
    parameters: {
      producto: { description: 'Nombre literal.', type: 'string' },
      cantidad: { description: 'Piezas, número.', type: 'number' },
      respuesta: RESPUESTA,
    },
    required: ['producto', 'cantidad', 'respuesta'],
  },
  {
    name: 'ajustar_inventario',
    description: 'Dejar un insumo en cierta cantidad ("deja harina en 5 kilos").',
    parameters: {
      insumo: { description: 'Nombre literal.', type: 'string' },
      cantidad: { description: 'Cantidad, número.', type: 'number' },
      unidad: { description: 'Unidad.', type: 'string', enum: ['g', 'kg', 'ml', 'L', 'unid', 'garrafa'] },
      respuesta: RESPUESTA,
    },
    required: ['insumo', 'cantidad', 'respuesta'],
  },
  {
    name: 'consultar_producciones',
    description: '"qué hice hoy" o "qué produje ayer".',
    parameters: { respuesta: RESPUESTA },
    required: ['respuesta'],
  },
  {
    name: 'crear_producto',
    description: 'Crear un producto nuevo ("crea el producto pan").',
    parameters: {
      producto: { description: 'Nombre.', type: 'string' },
      respuesta: RESPUESTA,
    },
    required: ['producto', 'respuesta'],
  },
  {
    name: 'crear_insumo',
    description: 'Crear un insumo nuevo ("crea harina en kilos").',
    parameters: {
      insumo: { description: 'Nombre.', type: 'string' },
      unidad: { description: 'Unidad.', type: 'string', enum: ['g', 'kg', 'ml', 'L', 'unid', 'garrafa'] },
      respuesta: RESPUESTA,
    },
    required: ['insumo', 'unidad', 'respuesta'],
  },
  {
    name: 'crear_receta',
    description: 'Crear receta ("crea la receta de pan para 20").',
    parameters: {
      producto: { description: 'Nombre literal.', type: 'string' },
      cantidad: { description: 'Rinde en piezas, número.', type: 'number' },
      respuesta: RESPUESTA,
    },
    required: ['producto', 'cantidad', 'respuesta'],
  },
  {
    name: 'modificar_receta',
    description: 'Quitar o cambiar un ingrediente ("quita azúcar del alfajor"). Sin cantidad = quitar.',
    parameters: {
      producto: { description: 'Nombre literal.', type: 'string' },
      insumo: { description: 'Nombre literal.', type: 'string' },
      cantidad: { description: 'Nueva cantidad o null para quitar.', type: 'number' },
      unidad: { description: 'Unidad.', type: 'string', enum: ['g', 'kg', 'ml', 'L', 'unid', 'garrafa'] },
      respuesta: RESPUESTA,
    },
    required: ['producto', 'insumo', 'respuesta'],
  },
  {
    name: 'agregar_a_compras',
    description: 'Anotar algo a la lista ("pon queso a la lista").',
    parameters: {
      insumo: { description: 'Nombre literal.', type: 'string' },
      respuesta: RESPUESTA,
    },
    required: ['insumo', 'respuesta'],
  },
  {
    name: 'borrar_receta',
    description: 'Borrar la receta de un producto ("borra la receta del alfajor").',
    parameters: {
      producto: { description: 'Nombre literal.', type: 'string' },
      respuesta: RESPUESTA,
    },
    required: ['producto', 'respuesta'],
  },
  {
    name: 'anular_produccion',
    description: 'Anular la última producción ("borra la última producción").',
    parameters: { respuesta: RESPUESTA },
    required: ['respuesta'],
  },
]

const FORMATO = [
  'The output MUST strictly adhere to the following JSON format, and NO other text MUST be included.',
  'If no function call is needed, return exactly {"tool_calls": []}.',
  '{"tool_calls": [{"name": "func_name", "arguments": {"arg": "value"}}]}',
].join('\n')

/**
 * Plantilla de chat mínima para xLAM (jinja). Igual estructura que la
 * oficial (### Instruction / ### Response) pero SIN el preámbulo que le
 * ordena rechazar todo lo que no sea informática: nuestro obrador no es
 * informática y el modelo obedecía отказаándose/divagando.
 * Se pasa por chat_template (el nativo la usa si no es vacía).
 */
export const PLANTILLA_XLAM = [
  'You are an AI assistant for function calling.',
  "{%- for message in messages -%}",
  "{%- if message['role'] == 'user' -%}",
  '### Instruction:',
  "{{ message['content'] }}",
  "{%- elif message['role'] == 'assistant' -%}",
  '### Response:',
  "{{ message['content'] }}",
  '{%- endif -%}',
  '{%- endfor -%}',
  '{%- if add_generation_prompt -%}',
  '### Response:',
  '{%- endif -%}',
].join('\n')

/** Un solo mensaje user con los cuatro bloques oficiales de xLAM. */
export async function mensajeXLAM(texto: string, historial: Turno[]): Promise<{ role: 'user'; content: string }> {
  const catalogos = await textoCatalogos(true)
  const previas = historial
    .slice(-HIST_MAX)
    .filter((h) => h.texto.trim())
    .map((h) => `${h.rol === 'yo' ? 'Usuario' : 'Bavi'}: ${h.texto.slice(0, TURNO_MAX)}`)
    .join('\n')
  const consulta = [previas, `Usuario: ${texto.trim()}`].filter(Boolean).join('\n')
  const contenido = [
    '[BEGIN OF TASK INSTRUCTION]',
    TAREA,
    '[END OF TASK INSTRUCTION]',
    '',
    '[BEGIN OF AVAILABLE TOOLS]',
    JSON.stringify(HERRAMIENTAS),
    catalogos,
    '[END OF AVAILABLE TOOLS]',
    '',
    '[BEGIN OF FORMAT INSTRUCTION]',
    FORMATO,
    '[END OF FORMAT INSTRUCTION]',
    '',
    '[BEGIN OF QUERY]',
    consulta,
    '[END OF QUERY]',
  ].join('\n')
  return { role: 'user', content: contenido }
}
