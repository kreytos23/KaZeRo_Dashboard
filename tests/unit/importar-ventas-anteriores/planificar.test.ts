import { describe, expect, it } from 'vitest';
import type { FilaVentaAnterior } from '../../../scripts/importar-ventas-anteriores/leer';
import {
  codigosDelExcel,
  leerAccion,
  planificarVentasAnteriores,
  renderizarPlan,
  type PiezaBd,
} from '../../../scripts/importar-ventas-anteriores/planificar';

// Datos SINTÉTICOS.
let n = 1;
const fila = (codigo: string | null, estado: string | null): FilaVentaAnterior => ({
  fila: ++n,
  codigo,
  estado,
});
const pieza = (codigo: string, estado: string, o: Partial<PiezaBd> = {}): PiezaBd => ({
  id: `id-${codigo}`,
  codigo,
  estado,
  enExhibidor: false,
  conAsociado: false,
  version: 3,
  ...o,
});

describe('leerAccion', () => {
  it('acepta Vendido y Defecto sin importar mayúsculas, espacios ni acentos', () => {
    expect(leerAccion('Vendido')).toBe('vendido');
    expect(leerAccion('  VENDIDO ')).toBe('vendido');
    expect(leerAccion('Ven dido')).toBe('vendido');
    expect(leerAccion('defecto')).toBe('defecto');
    expect(leerAccion('DÉFECTO')).toBe('defecto');
  });
  it('cualquier otro valor no es una acción', () => {
    for (const v of [null, '', 'Vendida', 'Regalo', 'Ana Pérez']) expect(leerAccion(v)).toBeNull();
  });
});

describe('planificar las ventas anteriores', () => {
  it('disponible en Kazero: Vendido va a vendida y Defecto a defecto, con su versión', () => {
    const p = planificarVentasAnteriores(
      [fila('an01', 'Vendido'), fila(' AN02 ', 'Defecto')],
      [pieza('AN01', 'disponible'), pieza('AN02', 'disponible', { version: 7 })],
    );
    expect(p.aVendida).toEqual([{ piezaId: 'id-AN01', codigo: 'AN01' }]);
    expect(p.aDefecto).toEqual([{ piezaId: 'id-AN02', codigo: 'AN02', version: 7 }]);
    expect(p).toMatchObject({ yaEstaba: [], noDisponible: [], noExiste: [], errores: [] });
  });

  it('ya en el estado de destino: «ya estaba» y no se toca (idempotente)', () => {
    const p = planificarVentasAnteriores(
      [fila('AN01', 'Vendido'), fila('AN02', 'Defecto')],
      [pieza('AN01', 'vendida'), pieza('AN02', 'defecto')],
    );
    expect(p.yaEstaba).toEqual([
      { codigo: 'AN01', estado: 'vendida' },
      { codigo: 'AN02', estado: 'defecto' },
    ]);
    expect(p.aVendida).toEqual([]);
    expect(p.aDefecto).toEqual([]);
  });

  it('fuera de Kazero o en otro estado: no se toca y se reporta con su estado y lugar', () => {
    const p = planificarVentasAnteriores(
      [
        fila('AN01', 'Vendido'),
        fila('AN02', 'Vendido'),
        fila('AN03', 'Defecto'),
        fila('AN04', 'Vendido'),
        fila('AN05', 'Defecto'),
      ],
      [
        pieza('AN01', 'en_exhibidor', { enExhibidor: true }),
        pieza('AN02', 'disponible', { conAsociado: true }),
        pieza('AN03', 'apartada'),
        pieza('AN04', 'defecto'),
        pieza('AN05', 'vendida'),
      ],
    );
    expect(p.noDisponible).toEqual([
      { codigo: 'AN01', detalle: 'en_exhibidor' },
      { codigo: 'AN02', detalle: 'disponible, con asociado' },
      { codigo: 'AN03', detalle: 'apartada' },
      { codigo: 'AN04', detalle: 'defecto; el Excel dice Vendido' },
      { codigo: 'AN05', detalle: 'vendida; el Excel dice Defecto' },
    ]);
    expect(p.aVendida).toEqual([]);
    expect(p.aDefecto).toEqual([]);
    expect(p.yaEstaba).toEqual([]);
  });

  it('un código que no existe se reporta y no detiene el resto', () => {
    const p = planificarVentasAnteriores(
      [fila('ZZ99', 'Vendido'), fila('AN01', 'Vendido')],
      [pieza('AN01', 'disponible')],
    );
    expect(p.noExiste).toEqual(['ZZ99']);
    expect(p.aVendida).toHaveLength(1);
    expect(p.errores).toEqual([]);
  });

  it('valores raros: error por fila, sin repetir el valor de la columna C', () => {
    n = 1;
    const p = planificarVentasAnteriores(
      [
        fila('AN01', 'Ana Pérez'),
        fila(null, 'Vendido'),
        fila('A B$', 'Vendido'),
        fila('AN02', 'Vendido'),
        fila('an02', 'Defecto'),
        fila('AN03', null),
      ],
      [pieza('AN01', 'disponible'), pieza('AN02', 'disponible')],
    );
    expect(p.errores).toEqual([
      'fila 2: «Cliente» debe ser Vendido o Defecto.',
      'fila 3: falta el código («ID»).',
      'fila 4: el código no tiene un formato válido.',
      'fila 6: código repetido (igual que la fila 5).',
      'fila 7: «Cliente» debe ser Vendido o Defecto.',
    ]);
    expect(p.errores.join(' ')).not.toContain('Ana');
  });

  it('el hash depende de lo que se escribe, no del orden de las filas ni de la versión', () => {
    const piezas = [pieza('AN01', 'disponible'), pieza('AN02', 'disponible')];
    const a = planificarVentasAnteriores([fila('AN01', 'Vendido'), fila('AN02', 'Defecto')], piezas);
    const b = planificarVentasAnteriores(
      [fila('AN02', 'Defecto'), fila('AN01', 'Vendido')],
      piezas.map((x) => ({ ...x, version: 9 })),
    );
    const c = planificarVentasAnteriores([fila('AN01', 'Defecto'), fila('AN02', 'Vendido')], piezas);
    const d = planificarVentasAnteriores(
      [fila('AN01', 'Vendido'), fila('AN02', 'Defecto')],
      [pieza('AN01', 'disponible'), pieza('AN02', 'defecto')],
    );
    expect(a.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(b.hash).toBe(a.hash);
    expect(c.hash).not.toBe(a.hash);
    expect(d.hash).not.toBe(a.hash);
  });
});

describe('codigosDelExcel', () => {
  it('normaliza, quita repetidos e inválidos', () => {
    expect(
      codigosDelExcel([fila(' an01', 'Vendido'), fila('AN01', 'Defecto'), fila(null, 'x'), fila('$$', 'x')]),
    ).toEqual(['AN01']);
  });
});

describe('renderizarPlan', () => {
  it('totales por acción, códigos de las excepciones y el hash; nunca otras columnas', () => {
    const p = planificarVentasAnteriores(
      [
        fila('AN01', 'Vendido'),
        fila('AN02', 'Defecto'),
        fila('AN03', 'Vendido'),
        fila('AN04', 'Vendido'),
        fila('ZZ99', 'Defecto'),
      ],
      [
        pieza('AN01', 'disponible'),
        pieza('AN02', 'disponible'),
        pieza('AN03', 'vendida'),
        pieza('AN04', 'en_exhibidor', { enExhibidor: true }),
      ],
    );
    expect(renderizarPlan(p)).toEqual([
      'A vendida: 1 · A defecto: 1 · Ya estaba: 1 · No disponible: 1 · No existe: 1 · Errores: 0',
      'Ya estaba (se omiten):',
      '  AN03 (vendida)',
      'No disponible (no se tocan):',
      '  AN04 (en_exhibidor)',
      'No existe:',
      '  ZZ99',
      `Plan ${p.hash}`,
    ]);
  });
  it('con errores los lista por fila', () => {
    n = 1;
    const p = planificarVentasAnteriores([fila('AN01', 'Otro')], []);
    expect(renderizarPlan(p)).toContain('  fila 2: «Cliente» debe ser Vendido o Defecto.');
  });
});
