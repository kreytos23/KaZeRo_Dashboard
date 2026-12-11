import { describe, expect, it } from 'vitest';
import {
  comisionCentavos,
  finDeMes,
  mesAnterior,
  mesDe,
  mesDeUrl,
  MESES,
  mesesRecientes,
  mesSiguiente,
  motivoNoCerrable,
  nombrePeriodo,
  periodoAbierto,
  nombreMes,
  resumenPorVendedora,
  type LineaComision,
} from '@/domain/comisiones';

describe('meses', () => {
  it('mesDe lleva la fecha al día 1', () => {
    expect(mesDe('2026-11-29')).toBe('2026-11-01');
  });
  it.each([
    ['2026-01-01', '2026-01-31'],
    ['2026-11-01', '2026-11-30'],
    ['2026-02-01', '2026-02-28'],
    ['2028-02-01', '2028-02-29'],
  ])('finDeMes(%s) = %s', (mes, fin) => expect(finDeMes(mes)).toBe(fin));
  it('mesSiguiente cruza de diciembre a enero', () => {
    expect(mesSiguiente('2026-12-01')).toBe('2027-01-01');
    expect(mesSiguiente('2026-03-01')).toBe('2026-04-01');
  });
  it('nombreMes', () => {
    expect(nombreMes('2026-11-01')).toBe('Noviembre 2026');
    expect(nombreMes('2027-01-01')).toBe('Enero 2027');
  });
});

describe('periodoAbierto', () => {
  it('sin cortes ni liquidaciones es solo hoy', () => {
    expect(periodoAbierto({ ultimoHasta: null, liquidacionMasAntigua: null, hoy: '2026-11-15' })).toEqual({
      desde: '2026-11-15',
      hasta: '2026-11-15',
    });
  });
  it('tras un corte empieza al día siguiente, aunque haya pagos atrasados', () => {
    expect(
      periodoAbierto({ ultimoHasta: '2026-10-31', liquidacionMasAntigua: '2026-09-10', hoy: '2026-11-15' }),
    ).toEqual({ desde: '2026-11-01', hasta: '2026-11-15' });
  });
  it('el día siguiente cruza de mes y de año', () => {
    expect(
      periodoAbierto({ ultimoHasta: '2026-12-31', liquidacionMasAntigua: null, hoy: '2027-01-05' }),
    ).toEqual({
      desde: '2027-01-01',
      hasta: '2027-01-05',
    });
    expect(
      periodoAbierto({ ultimoHasta: '2028-02-28', liquidacionMasAntigua: null, hoy: '2028-03-05' }).desde,
    ).toBe('2028-02-29');
  });
  it('sin cortes, desde la liquidación más antigua', () => {
    expect(
      periodoAbierto({ ultimoHasta: null, liquidacionMasAntigua: '2026-08-20', hoy: '2026-11-15' }),
    ).toEqual({
      desde: '2026-08-20',
      hasta: '2026-11-15',
    });
  });
  it('si ya se cortó hoy, el periodo empieza mañana (desde > hasta)', () => {
    expect(
      periodoAbierto({ ultimoHasta: '2026-11-15', liquidacionMasAntigua: null, hoy: '2026-11-15' }),
    ).toEqual({
      desde: '2026-11-16',
      hasta: '2026-11-15',
    });
  });
});

describe('nombrePeriodo', () => {
  it('mismo año: el año va una sola vez al final', () => {
    expect(nombrePeriodo('2026-10-01', '2026-12-10')).toBe('1 oct – 10 dic 2026');
  });
  it('años distintos: cada fecha lleva su año', () => {
    expect(nombrePeriodo('2026-12-28', '2027-01-05')).toBe('28 dic 2026 – 5 ene 2027');
  });
  it('un solo día', () => {
    expect(nombrePeriodo('2026-12-10', '2026-12-10')).toBe('10 dic 2026');
  });
  it('abrevia los doce meses', () => {
    const abrevs = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    abrevs.forEach((a, i) => {
      const m = String(i + 1).padStart(2, '0');
      expect(nombrePeriodo(`2026-${m}-03`, `2026-${m}-20`)).toBe(`3 ${a} – 20 ${a} 2026`);
    });
  });
});

describe('motivoNoCerrable', () => {
  const base = { desde: '2026-11-01', hoy: '2026-12-10' };
  it('una fecha entre desde y hoy (ambos incluidos) se puede cerrar', () => {
    expect(motivoNoCerrable({ ...base, hasta: '2026-11-01' })).toBeNull();
    expect(motivoNoCerrable({ ...base, hasta: '2026-11-30' })).toBeNull();
    expect(motivoNoCerrable({ ...base, hasta: '2026-12-10' })).toBeNull();
  });
  it('una fecha inexistente o mal escrita no es válida', () => {
    for (const hasta of ['', 'x', '2026-02-30', '2026-13-01', '10/12/2026'])
      expect(motivoNoCerrable({ ...base, hasta }), hasta).toBe('Elige una fecha válida.');
  });
  it('antes de desde nombra el primer día posible', () => {
    expect(motivoNoCerrable({ ...base, hasta: '2026-10-31' })).toBe(
      'El corte no puede terminar antes del 01/11/2026.',
    );
  });
  it('después de hoy no se puede', () => {
    expect(motivoNoCerrable({ ...base, hasta: '2026-12-11' })).toBe(
      'El corte no puede terminar en el futuro.',
    );
  });
  it('si el periodo empieza después de hoy (ya se cortó hoy) lo explica', () => {
    expect(motivoNoCerrable({ desde: '2026-12-11', hasta: '2026-12-10', hoy: '2026-12-10' })).toBe(
      'Ya se cortó hasta hoy; el siguiente periodo empieza el 11/12/2026.',
    );
  });
});

describe('comisionCentavos', () => {
  it.each([
    [100000, '18.00', 18000],
    [83250, '18.00', 14985],
    [1, '50.00', 1],
    [3, '33.33', 1],
    [100000, '0', 0],
    [99999, '12.50', 12500],
  ])('%i al %s%% = %i', (base, pct, esperado) => expect(comisionCentavos(base, pct)).toBe(esperado));
  it('rechaza datos inválidos', () => {
    expect(() => comisionCentavos(100, 'abc')).toThrow();
    expect(() => comisionCentavos(-1, '10')).toThrow();
    expect(() => comisionCentavos(100, '100.01')).toThrow();
  });
  it('un % mal escrito se rechaza con el mensaje de dato inválido, aunque la base sea válida', () => {
    for (const pct of ['abc', 'x10', '10abc', '1000', '12.345', '10.', '.5', '-5', ''])
      expect(() => comisionCentavos(100, pct), pct).toThrow('comision: dato inválido');
  });
  it('una base no entera, negativa o fuera de rango seguro se rechaza aunque el % sea válido', () => {
    expect(() => comisionCentavos(1.5, '10')).toThrow('comision: dato inválido');
    expect(() => comisionCentavos(Number.NaN, '10')).toThrow('comision: dato inválido');
    expect(() => comisionCentavos(Number.MAX_SAFE_INTEGER + 1, '10')).toThrow('comision: dato inválido');
    expect(() => comisionCentavos(-1, '10')).toThrow('comision: dato inválido');
  });
  it('base 0 es válida y da 0', () => expect(comisionCentavos(0, '18.00')).toBe(0));
  it('el tope es 100 %: 100 y 100.00 valen la base; más se rechaza con su mensaje', () => {
    expect(comisionCentavos(12345, '100')).toBe(12345);
    expect(comisionCentavos(12345, '100.00')).toBe(12345);
    expect(() => comisionCentavos(100, '100.01')).toThrow('comision: % fuera de rango');
    expect(() => comisionCentavos(100, '101')).toThrow('comision: % fuera de rango');
    expect(() => comisionCentavos(100, '999.99')).toThrow('comision: % fuera de rango');
  });
  it('un solo decimal son décimas, no centésimas (12.5 = 12.50)', () => {
    expect(comisionCentavos(100000, '12.5')).toBe(12500);
    expect(comisionCentavos(100000, '0.5')).toBe(500);
  });
  it('ignora espacios alrededor del %', () => expect(comisionCentavos(100000, ' 18.00 ')).toBe(18000));
});

describe('mesDeUrl', () => {
  it.each([
    ['2026-11', '2026-11-01'],
    ['2026-01', '2026-01-01'],
    ['2026-09', '2026-09-01'],
    ['2026-10', '2026-10-01'],
    ['2026-12', '2026-12-01'],
  ])('%s es un mes válido', (v, esperado) => expect(mesDeUrl(v)).toBe(esperado));
  it.each([
    null,
    undefined,
    '',
    '2026-00',
    '2026-13',
    '2026-1',
    '2026-011',
    '2026-11-01',
    'x2026-11',
    '2026-11x',
    '202-11',
    'abcd-11',
    '2026-0a',
    '2026-1a',
    '2026-20',
    '12026-11',
  ])('%s no es un mes: null', (v) => expect(mesDeUrl(v)).toBeNull());
});

describe('mesAnterior y mesesRecientes', () => {
  it('mesAnterior cruza de enero a diciembre', () => {
    expect(mesAnterior('2027-01-01')).toBe('2026-12-01');
    expect(mesAnterior('2026-03-01')).toBe('2026-02-01');
  });
  it('mesesRecientes va del más nuevo al más viejo y respeta n', () => {
    expect(mesesRecientes('2026-02-15', 3)).toEqual(['2026-02-01', '2026-01-01', '2025-12-01']);
    expect(mesesRecientes('2026-02-15', 1)).toEqual(['2026-02-01']);
  });
});

describe('nombres de mes', () => {
  it('MESES tiene los doce nombres en orden', () => {
    expect(MESES).toEqual([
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
    ]);
  });
  it('nombreMes usa el nombre de cada mes', () => {
    MESES.forEach((nombre, i) =>
      expect(nombreMes(`2026-${String(i + 1).padStart(2, '0')}-01`)).toBe(`${nombre} 2026`),
    );
  });
});

describe('resumenPorVendedora', () => {
  const l = (
    vendedorId: string,
    vendedorNombre: string,
    pedidoId: string,
    montoCentavos: number,
    baseCentavos: number,
  ): LineaComision => ({ vendedorId, vendedorNombre, pedidoId, folio: 1, montoCentavos, baseCentavos });
  it('suma las líneas por vendedora, cuenta pedidos y ordena por nombre', () => {
    const r = resumenPorVendedora([
      l('v2', 'Zoila', 'p1', 15, 100),
      l('v1', 'Ana', 'p2', 1, 3),
      l('v1', 'Ana', 'p3', 1, 3),
      l('v1', 'Ana', 'p3', 2, 7),
    ]);
    expect(r).toEqual([
      { vendedorId: 'v1', vendedorNombre: 'Ana', pedidos: 2, baseCentavos: 13, comisionCentavos: 4 },
      { vendedorId: 'v2', vendedorNombre: 'Zoila', pedidos: 1, baseCentavos: 100, comisionCentavos: 15 },
    ]);
  });
});
