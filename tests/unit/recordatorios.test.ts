import { describe, expect, it } from 'vitest';
import { proximoReporteDeudores, textoCierre, textoReporteDeudores } from '@/domain/recordatorios';

describe('proximoReporteDeudores', () => {
  it.each([
    ['2026-10-26', '2026-10-26', 0],
    ['2026-10-12', '2026-10-12', 0],
    ['2026-10-27', '2026-11-12', 16],
    ['2026-10-30', '2026-11-12', 13],
    ['2026-10-11', '2026-10-12', 1],
    ['2026-10-13', '2026-10-26', 13],
    ['2026-12-27', '2027-01-12', 16],
  ])('%s → %s (%i días)', (hoy, fecha, dias) => {
    expect(proximoReporteDeudores(hoy)).toEqual({ fecha, dias });
  });
});

describe('textoReporteDeudores', () => {
  it('hoy, mañana y en N días', () => {
    expect(textoReporteDeudores('2026-10-26')).toBe('Hoy toca el reporte de deudores.');
    expect(textoReporteDeudores('2026-10-27')).toBe(
      'Próximo reporte de deudores: 12 de noviembre (en 16 días).',
    );
    expect(textoReporteDeudores('2026-10-11')).toBe('Próximo reporte de deudores: mañana, 12 de octubre.');
  });
});

describe('textoCierre', () => {
  it('periodo en curso: se puede cortar hasta hoy', () => {
    expect(textoCierre({ desde: '2026-10-01', hasta: '2026-10-27' }, '2026-10-27')).toEqual({
      texto: 'Comisiones en curso desde el 1 de octubre: ya se puede cortar.',
      cerrable: true,
    });
  });
  it('el mismo día del corte anterior todavía se puede cortar', () => {
    expect(textoCierre({ desde: '2026-10-27', hasta: '2026-10-27' }, '2026-10-27').cerrable).toBe(true);
  });
  it('si ya se cortó hoy, avisa desde cuándo empieza el siguiente', () => {
    expect(textoCierre({ desde: '2026-10-28', hasta: '2026-10-27' }, '2026-10-27')).toEqual({
      texto: 'Comisiones: ya se cortó hasta hoy; el siguiente periodo empieza el 28 de octubre.',
      cerrable: false,
    });
  });
});
