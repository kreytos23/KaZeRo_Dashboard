/**
 * Lectura del Excel de piezas vendidas antes del sistema y con defecto (2026-11-30): hoja «Hoja1», columnas
 * «ID» (código de pieza) y «Cliente» (Vendido / Defecto). Solo lee esas dos columnas; no valida.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { normalizar } from '../../src/domain/texto';
import { celda } from '../migrar-excel/leer';

export const HOJA_VENTAS = 'Hoja1';
export const ENCABEZADO_VENTAS = ['ID', 'Cliente'] as const;

export interface FilaVentaAnterior {
  fila: number;
  codigo: string | null;
  estado: string | null;
}

function texto(v: ReturnType<typeof celda>): string | null {
  if (v === null) return null;
  // Una fecha no es un código: se lee como texto para que el plan la rechace por formato.
  return (v instanceof Date ? v.toISOString() : String(v)).trim() || null;
}

export async function leerVentasAnterioresBuffer(buffer: Buffer): Promise<FilaVentaAnterior[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const hoja = wb.getWorksheet(HOJA_VENTAS);
  if (!hoja) throw new Error(`Hoja no encontrada: ${HOJA_VENTAS}`);
  const norm = (r: number, c: number) => normalizar(texto(celda(hoja.getRow(r).getCell(c).value)) ?? '');
  let ini: { fila: number; col: number } | null = null;
  for (let r = 1; r <= Math.min(10, hoja.rowCount) && !ini; r++)
    for (let c = 1; c <= 6 && !ini; c++)
      if (ENCABEZADO_VENTAS.every((e, i) => norm(r, c + i) === normalizar(e))) ini = { fila: r, col: c };
  if (!ini)
    throw new Error(`Encabezado inesperado en ${HOJA_VENTAS}: se espera ${ENCABEZADO_VENTAS.join(' | ')}.`);
  const filas: FilaVentaAnterior[] = [];
  for (let r = ini.fila + 1; r <= hoja.rowCount; r++) {
    const codigo = texto(celda(hoja.getRow(r).getCell(ini.col).value));
    const estado = texto(celda(hoja.getRow(r).getCell(ini.col + 1).value));
    if (codigo === null && estado === null) continue;
    filas.push({ fila: r, codigo, estado });
  }
  return filas;
}

export async function leerVentasAnterioresArchivo(
  ruta: string,
): Promise<{ filas: FilaVentaAnterior[]; sha256: string }> {
  const buffer = await readFile(ruta);
  return {
    filas: await leerVentasAnterioresBuffer(buffer),
    sha256: createHash('sha256').update(buffer).digest('hex'),
  };
}
