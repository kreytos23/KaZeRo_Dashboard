import { describe, expect, it } from 'vitest';
import { MAX_MOTIVO_ASOCIADO, validarMotivoAsociado } from '@/server/pedidos/cambiar-asociado';

describe('validarMotivoAsociado', () => {
  it('recorta los espacios de los extremos', () => {
    expect(validarMotivoAsociado('  Era de Rosa \n')).toBe('Era de Rosa');
  });
  it.each([undefined, '', '   \n'])('vacío (%j) → motivo_requerido en `motivo`', (m) => {
    expect(() => validarMotivoAsociado(m)).toThrow(
      expect.objectContaining({ codigo: 'motivo_requerido', campo: 'motivo' }),
    );
  });
  it('acepta el máximo y rechaza uno más', () => {
    expect(validarMotivoAsociado('x'.repeat(MAX_MOTIVO_ASOCIADO))).toHaveLength(MAX_MOTIVO_ASOCIADO);
    expect(() => validarMotivoAsociado('x'.repeat(MAX_MOTIVO_ASOCIADO + 1))).toThrow(
      expect.objectContaining({ codigo: 'motivo_invalido', campo: 'motivo' }),
    );
  });
});
