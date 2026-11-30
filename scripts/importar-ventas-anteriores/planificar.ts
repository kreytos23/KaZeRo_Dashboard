/**
 * Plan puro de las ventas anteriores (2026-11-30). Solo se toca una pieza disponible en Kazero (sin exhibidor ni
 * custodia); la que ya está en su destino se omite. Errores por número de fila: nunca el valor de otra columna.
 */
import { esCodigoValido, normalizarCodigo } from '../../src/domain/codigos';
import { normalizar } from '../../src/domain/texto';
import { hashPlan } from '../migrar-excel/ids';
import type { FilaVentaAnterior } from './leer';

export type Accion = 'vendido' | 'defecto';
const DESTINO: Record<Accion, string> = { vendido: 'vendida', defecto: 'defecto' };

export interface PiezaBd {
  id: string;
  codigo: string;
  estado: string;
  enExhibidor: boolean;
  conAsociado: boolean;
  version: number;
}
export interface PlanVentas {
  aVendida: { piezaId: string; codigo: string }[];
  aDefecto: { piezaId: string; codigo: string; version: number }[];
  yaEstaba: { codigo: string; estado: string }[];
  noDisponible: { codigo: string; detalle: string }[];
  noExiste: string[];
  errores: string[];
  hash: string;
}

/** Columna «Cliente» sin importar mayúsculas, espacios ni acentos. */
export function leerAccion(v: string | null): Accion | null {
  const t = normalizar(v ?? '').replace(/\s+/g, '');
  return t === 'vendido' || t === 'defecto' ? t : null;
}

const codigoValido = (c: string | null) => {
  const n = normalizarCodigo(c ?? '');
  return esCodigoValido(n) ? n : null;
};

/** Códigos a leer de la BD (una sola consulta): normalizados, válidos y sin repetir. */
export function codigosDelExcel(filas: readonly FilaVentaAnterior[]): string[] {
  return [...new Set(filas.map((f) => codigoValido(f.codigo)).filter((c): c is string => c !== null))];
}

const enKazero = (p: PiezaBd) => p.estado === 'disponible' && !p.enExhibidor && !p.conAsociado;
const ETIQUETA_ACCION: Record<Accion, string> = { vendido: 'Vendido', defecto: 'Defecto' };
/** Estado de la pieza y lo que la deja fuera de Kazero, sin repetir el dato; si el Excel pide lo contrario, lo dice. */
const detalle = (p: PiezaBd, accion: Accion) => {
  const lugar = [
    p.estado,
    p.enExhibidor && p.estado !== 'en_exhibidor' ? 'en exhibidor' : null,
    p.conAsociado ? 'con asociado' : null,
  ]
    .filter(Boolean)
    .join(', ');
  const contrario = p.estado === DESTINO[accion === 'vendido' ? 'defecto' : 'vendido'];
  return contrario ? `${lugar}; el Excel dice ${ETIQUETA_ACCION[accion]}` : lugar;
};

export function planificarVentasAnteriores(
  filas: readonly FilaVentaAnterior[],
  piezas: readonly PiezaBd[],
): PlanVentas {
  const porCodigo = new Map(piezas.map((p) => [p.codigo, p]));
  const plan: Omit<PlanVentas, 'hash'> = {
    aVendida: [],
    aDefecto: [],
    yaEstaba: [],
    noDisponible: [],
    noExiste: [],
    errores: [],
  };
  const vistos = new Map<string, number>();
  for (const f of filas) {
    const error = (m: string) => plan.errores.push(`fila ${f.fila}: ${m}`);
    if (!f.codigo) {
      error('falta el código («ID»).');
      continue;
    }
    const codigo = codigoValido(f.codigo);
    if (!codigo) {
      error('el código no tiene un formato válido.');
      continue;
    }
    if (vistos.has(codigo)) {
      error(`código repetido (igual que la fila ${vistos.get(codigo)}).`);
      continue;
    }
    vistos.set(codigo, f.fila);
    const accion = leerAccion(f.estado);
    if (!accion) {
      error('«Cliente» debe ser Vendido o Defecto.');
      continue;
    }
    const p = porCodigo.get(codigo);
    if (!p) plan.noExiste.push(codigo);
    else if (p.estado === DESTINO[accion]) plan.yaEstaba.push({ codigo, estado: p.estado });
    else if (!enKazero(p)) plan.noDisponible.push({ codigo, detalle: detalle(p, accion) });
    else if (accion === 'vendido') plan.aVendida.push({ piezaId: p.id, codigo });
    else plan.aDefecto.push({ piezaId: p.id, codigo, version: p.version });
  }
  // Solo lo que se escribe, ordenado: el orden de las filas y la versión de la pieza no cambian el hash.
  const ids = (xs: { piezaId: string }[]) => xs.map((x) => x.piezaId).sort();
  const hash = hashPlan({ vendida: ids(plan.aVendida), defecto: ids(plan.aDefecto) }).slice(0, 16);
  return { ...plan, hash };
}

/** Reporte de consola: totales, códigos de las excepciones y errores por fila. Nada de otras columnas. */
export function renderizarPlan(p: PlanVentas): string[] {
  const seccion = (titulo: string, lineas: string[]) =>
    lineas.length ? [titulo, ...lineas.map((l) => `  ${l}`)] : [];
  return [
    `A vendida: ${p.aVendida.length} · A defecto: ${p.aDefecto.length} · Ya estaba: ${p.yaEstaba.length} · ` +
      `No disponible: ${p.noDisponible.length} · No existe: ${p.noExiste.length} · Errores: ${p.errores.length}`,
    ...seccion(
      'Ya estaba (se omiten):',
      p.yaEstaba.map((x) => `${x.codigo} (${x.estado})`),
    ),
    ...seccion(
      'No disponible (no se tocan):',
      p.noDisponible.map((x) => `${x.codigo} (${x.detalle})`),
    ),
    ...seccion('No existe:', p.noExiste),
    ...seccion('Errores:', p.errores),
    `Plan ${p.hash}`,
  ];
}
