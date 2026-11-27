/**
 * Deja la demo "Empanada de queso" lista para repetirla a mano.
 * Idempotente y quirúrgico: solo toca entidades de la demo
 * (producto Empanada de queso + sus 6 insumos). Tus datos ni se miran.
 * - Crea/normaliza producto, receta (rinde 20) e insumos.
 * - Borra producciones y movimientos SOLO de ese producto/insumos demo.
 * - Fija stocks Fase-0 y mínimos para que "qué debo comprar" traiga
 *   exactamente huevo, sal y manteca.
 * Uso: node scripts/preparar-demo-manual.mjs
 */
import { conectar } from './lib/cdp.mjs'

const G = 'window.__bakedvis'
const PRODUCTO = 'Empanada de queso'
const RINDE = 20
const RECETA = [
  { insumo: 'HarinaQ', unidad: 'kg', cantidad: 1, stock: 10, minimo: 5 },
  { insumo: 'HuevoQ', unidad: 'unid', cantidad: 2, stock: 1, minimo: 2 },
  { insumo: 'SalQ', unidad: 'g', cantidad: 20, stock: 0, minimo: 1 },
  { insumo: 'AzúcarQ', unidad: 'kg', cantidad: 0.1, stock: 5, minimo: 1 },
  { insumo: 'AguaQ', unidad: 'L', cantidad: 0.5, stock: 2, minimo: 1 },
  { insumo: 'MantecaQ', unidad: 'g', cantidad: 100, stock: 50, minimo: 100 },
]

const { evaluar, cerrar } = await conectar()
try {
  const r = await evaluar(`(async () => {
    const db = ${G}.db;
    const RECETA = ${JSON.stringify(RECETA)};
    // 1. producto (crear o reutilizar)
    let prod = await db.productos.where('nombre').equals(${JSON.stringify(PRODUCTO)}).first();
    if (!prod) {
      const id = await db.productos.add({ nombre: ${JSON.stringify(PRODUCTO)}, metodo: 'horneado', prod_diaria_est: null });
      prod = await db.productos.get(id);
    }
    // 2. insumos (crear o reutilizar por nombre exacto)
    const ids = {};
    for (const r of RECETA) {
      let ins = await db.insumos.where('nombre').equals(r.insumo).first();
      if (!ins) {
        const id = await db.insumos.add({ nombre: r.insumo, unidad_base: r.unidad, stock_actual: 0, stock_minimo: 0, stock_objetivo: 0, dias_compra_frecuencia: 7, es_aprox: false });
        ins = await db.insumos.get(id);
      }
      ids[r.insumo] = ins.id;
    }
    // 3. receta exacta (borra detalles previos del mismo producto y repone)
    let rec = await db.recetas.where('producto_id').equals(prod.id).first();
    if (!rec) {
      const id = await db.recetas.add({ producto_id: prod.id, rinde_piezas: ${RINDE}, es_estimada: false });
      rec = await db.recetas.get(id);
    } else if (rec.rinde_piezas !== ${RINDE}) {
      await db.recetas.update(rec.id, { rinde_piezas: ${RINDE} });
    }
    await db.receta_detalle.where('receta_id').equals(rec.id).delete();
    for (const r of RECETA) {
      await db.receta_detalle.add({ receta_id: rec.id, insumo_id: ids[r.insumo], cantidad: r.cantidad, unidad: r.unidad, tipo: 'ingrediente', modo: 'por_lote' });
    }
    // 4. borrar SOLO mis producciones/movimientos de prueba (del producto demo)
    const prods = await db.producciones.where('producto_id').equals(prod.id).toArray();
    const movsProd = await db.movimientos.toArray();
    for (const p of prods) {
      for (const m of movsProd) {
        if (m.referencia_id === p.id) await db.movimientos.delete(m.id);
      }
      await db.producciones.delete(p.id);
    }
    const idsIns = Object.values(ids);
    const movs = await db.movimientos.toArray();
    for (const m of movs) {
      if (idsIns.includes(m.insumo_id)) await db.movimientos.delete(m.id);
    }
    // 5. stocks y mínimos Fase-0
    for (const r of RECETA) {
      await db.insumos.update(ids[r.insumo], { stock_actual: r.stock, stock_minimo: r.minimo });
    }
    const fin = await db.insumos.where('id').anyOf(idsIns).toArray();
    return 'demo lista: ' + fin.map((i) => i.nombre + '=' + i.stock_actual + i.unidad_base).join(', ');
  })()`)
  console.log(r)
} finally {
  cerrar()
}
