/**
 * Gancho de diagnóstico local (pruebas por ADB/CDP en scripts/).
 * Expone exactamente las mismas funciones que ya usa la app; no sale del
 * teléfono ni añade capacidad nueva, solo permite automatizar pruebas.
 */
import { db } from './db'
import { asegurarCerebro, completarJson, leerEstadoMotor, liberarCerebro } from './ia/cerebro'
import { borrarModelo, descargarModelo, leerEstadoModelo, revisarModelo } from './ia/modelo'
import { decidirIA, pensarLocal } from './ia'
import { decidirRemoto, hayOllama, leerOllama, pensarRemoto } from './ia/remoto'
import { mensajeXLAM } from './ia/xlam'
import { procesar } from './jarvis'
import { parse } from './parser'
import { iniciarSetup, leerSetup } from './setup'

export function instalarDepuracion(): void {
  const w = window as unknown as Record<string, unknown>
  w.__bakedvis = {
    db,
    procesar,
    parse,
    decidirIA,
    pensar: pensarLocal,
    pensarPC: pensarRemoto,
    decidirRemoto,
    leerOllama,
    hayOllama,
    iniciarSetup,
    leerSetup,
    revisarModelo,
    descargarModelo,
    borrarModelo,
    estadoModelo: leerEstadoModelo,
    estadoMotor: leerEstadoMotor,
    asegurarCerebro,
    liberarCerebro,
    // Laboratorio de prompts: completar crudo + armado del mensaje xLAM.
    completar: completarJson,
    armarXLAM: mensajeXLAM,
  }
}
