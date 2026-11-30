import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { HOJA_VENTAS, leerVentasAnterioresBuffer } from '../../../scripts/importar-ventas-anteriores/leer';

// Libro SINTÉTICO con la forma del de Kazero: columna A vacía, B = «ID», C = «Cliente».
async function libro(
  filas: (string | number | Date | null)[][],
  o: { hoja?: string; encabezado?: string[]; extra?: string } = {},
) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(o.hoja ?? HOJA_VENTAS);
  (o.encabezado ?? ['ID', 'Cliente']).forEach((t, i) => (ws.getRow(1).getCell(2 + i).value = t));
  filas.forEach((f, r) => f.forEach((v, c) => (ws.getRow(2 + r).getCell(2 + c).value = v)));
  // Una columna de más no debe leerse nunca (el reporte no imprime otras columnas).
  if (o.extra) ws.getRow(2).getCell(4).value = o.extra;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('leer el Excel de ventas anteriores', () => {
  it('lee código y estado por fila, salta filas vacías y convierte un código numérico a texto', async () => {
    const filas = await leerVentasAnterioresBuffer(
      await libro(
        [
          ['AN01', 'Vendido'],
          [null, null],
          [1234, '  defecto '],
          ['AN02', null],
        ],
        { extra: 'Nombre de alguien' },
      ),
    );
    expect(filas).toEqual([
      { fila: 2, codigo: 'AN01', estado: 'Vendido' },
      { fila: 4, codigo: '1234', estado: 'defecto' },
      { fila: 5, codigo: 'AN02', estado: null },
    ]);
  });
  it('encuentra el encabezado sin importar mayúsculas ni espacios', async () => {
    const filas = await leerVentasAnterioresBuffer(
      await libro([['AN01', 'Vendido']], { encabezado: [' id ', 'CLIENTE'] }),
    );
    expect(filas).toEqual([{ fila: 2, codigo: 'AN01', estado: 'Vendido' }]);
  });
  it('sin la hoja esperada, falla', async () => {
    await expect(leerVentasAnterioresBuffer(await libro([], { hoja: 'Otra' }))).rejects.toThrow(
      /Hoja no encontrada/,
    );
  });
  it('sin el encabezado «ID | Cliente», falla', async () => {
    await expect(
      leerVentasAnterioresBuffer(await libro([['AN01', 'Vendido']], { encabezado: ['Código', 'Estado'] })),
    ).rejects.toThrow(/Encabezado inesperado/);
  });
});
