// Comisiones por corte de fechas (y los meses que comparten reportes): fechas sobre la cadena ISO (sin zona) y porcentajes exactos con BigInt.

import { fechaCorta, parsearFechaISO } from './fechas';

export type Mes = string; // 'AAAA-MM-01'

export const MESES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

export function mesDe(fechaISO: string): Mes {
  return `${fechaISO.slice(0, 7)}-01`;
}

export function finDeMes(mes: Mes): string {
  const a = Number(mes.slice(0, 4));
  const m = Number(mes.slice(5, 7));
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
}

const MES_URL = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Mes de la URL ('AAAA-MM') → 'AAAA-MM-01'; null si falta o no es un mes válido. */
export function mesDeUrl(valor: string | null | undefined): Mes | null {
  return valor && MES_URL.test(valor) ? `${valor}-01` : null;
}

export function mesSiguiente(mes: Mes): Mes {
  const a = Number(mes.slice(0, 4));
  const m = Number(mes.slice(5, 7));
  return new Date(Date.UTC(a, m, 1)).toISOString().slice(0, 10);
}

export function mesAnterior(mes: Mes): Mes {
  const a = Number(mes.slice(0, 4));
  const m = Number(mes.slice(5, 7));
  return new Date(Date.UTC(a, m - 2, 1)).toISOString().slice(0, 10);
}

/** Los `n` meses que terminan en el de `hoy`, del más nuevo al más viejo (para los selectores). */
export function mesesRecientes(hoy: string, n: number): Mes[] {
  const meses = [mesDe(hoy)];
  while (meses.length < n) meses.push(mesAnterior(meses[meses.length - 1]!));
  return meses;
}

const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** Día siguiente de una fecha de negocio 'AAAA-MM-DD'. */
export function diaSiguiente(iso: string): string {
  const [a, m, d] = [Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), Number(iso.slice(8, 10))];
  return new Date(Date.UTC(a, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** «1 oct – 10 dic 2026»; con años distintos «28 dic 2026 – 5 ene 2027»; de un solo día «10 dic 2026». */
export function nombrePeriodo(desde: string, hasta: string): string {
  const dm = (f: string) => `${Number(f.slice(8, 10))} ${MESES_CORTOS[Number(f.slice(5, 7)) - 1]}`;
  if (desde === hasta) return `${dm(hasta)} ${hasta.slice(0, 4)}`;
  if (desde.slice(0, 4) === hasta.slice(0, 4)) return `${dm(desde)} – ${dm(hasta)} ${hasta.slice(0, 4)}`;
  return `${dm(desde)} ${desde.slice(0, 4)} – ${dm(hasta)} ${hasta.slice(0, 4)}`;
}

/**
 * El periodo en curso empieza el día siguiente al último corte (lo atrasado entra ahí, C-4); sin cortes, en la
 * liquidación más antigua (o hoy si no hay). Llega hasta hoy: `desde` > `hasta` si ya se cortó hoy.
 */
export function periodoAbierto(o: {
  ultimoHasta: string | null;
  liquidacionMasAntigua: string | null;
  hoy: string;
}): { desde: string; hasta: string } {
  const desde = o.ultimoHasta ? diaSiguiente(o.ultimoHasta) : (o.liquidacionMasAntigua ?? o.hoy);
  return { desde, hasta: o.hoy };
}

/** Mensaje de por qué no se puede cerrar el corte «hasta» esa fecha, o null si se puede (`hoy` incluido). */
export function motivoNoCerrable(o: { desde: string; hasta: string; hoy: string }): string | null {
  if (!parsearFechaISO(o.hasta)) return 'Elige una fecha válida.';
  if (o.desde > o.hoy)
    return `Ya se cortó hasta hoy; el siguiente periodo empieza el ${fechaCorta(o.desde)}.`;
  if (o.hasta < o.desde) return `El corte no puede terminar antes del ${fechaCorta(o.desde)}.`;
  if (o.hasta > o.hoy) return 'El corte no puede terminar en el futuro.';
  return null;
}

/** D-6: base × % redondeado half-up, sin flotantes. */
export function comisionCentavos(baseCentavos: number, pctNumeric: string): number {
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(pctNumeric.trim());
  if (!m || !Number.isSafeInteger(baseCentavos) || baseCentavos < 0)
    throw new Error('comision: dato inválido');
  const pctCent = BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0'));
  if (pctCent > 10000n) throw new Error('comision: % fuera de rango');
  const num = BigInt(baseCentavos) * pctCent;
  return Number((num + 5000n) / 10000n); // half-up, base y pct no negativos
}

export type EstadoPagoComision = 'pendiente' | 'pagado' | 'sin_comision' | 'estimado';

export interface LineaComision {
  vendedorId: string;
  vendedorNombre: string;
  pedidoId: string;
  folio: number;
  montoCentavos: number;
  baseCentavos: number;
}

export interface ResumenVendedora {
  vendedorId: string;
  vendedorNombre: string;
  pedidos: number;
  baseCentavos: number;
  comisionCentavos: number;
}

/** Suma los montos ya calculados por línea; nunca recalcula sobre el total. */
export function resumenPorVendedora(lineas: LineaComision[]): ResumenVendedora[] {
  const porVendedora = new Map<string, ResumenVendedora & { ids: Set<string> }>();
  for (const l of lineas) {
    const r = porVendedora.get(l.vendedorId) ?? {
      vendedorId: l.vendedorId,
      vendedorNombre: l.vendedorNombre,
      pedidos: 0,
      baseCentavos: 0,
      comisionCentavos: 0,
      ids: new Set<string>(),
    };
    r.ids.add(l.pedidoId);
    r.baseCentavos += l.baseCentavos;
    r.comisionCentavos += l.montoCentavos;
    porVendedora.set(l.vendedorId, r);
  }
  return [...porVendedora.values()]
    .map(({ ids, ...r }) => ({ ...r, pedidos: ids.size }))
    .sort((a, b) => a.vendedorNombre.localeCompare(b.vendedorNombre, 'es'));
}

export function nombreMes(mes: Mes): string {
  return `${MESES[Number(mes.slice(5, 7)) - 1]} ${mes.slice(0, 4)}`;
}
