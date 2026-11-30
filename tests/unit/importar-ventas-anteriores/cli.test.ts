import { describe, expect, it, vi } from 'vitest';
import { ErrorPlanVentas } from '../../../scripts/importar-ventas-anteriores/bd';
import {
  ejecutarVentasAnteriores,
  type DependenciasVentas,
} from '../../../scripts/importar-ventas-anteriores/cli';
import type { PlanVentas } from '../../../scripts/importar-ventas-anteriores/planificar';

const plan: PlanVentas = {
  aVendida: [],
  aDefecto: [],
  yaEstaba: [],
  noDisponible: [],
  noExiste: [],
  errores: [],
  hash: 'abc',
};
function deps(produccion: boolean): DependenciasVentas & { logs: string[] } {
  const logs: string[] = [];
  return {
    logs,
    leerArchivo: async () => ({ filas: [], sha256: 'x' }),
    prepararDestino: vi.fn(() => ({
      url: 'postgres://u@h/db',
      esProduccion: produccion,
      host: 'h',
      baseDatos: 'db',
    })),
    simular: vi.fn(async () => plan),
    aplicar: vi.fn(async () => ({ plan, vendidas: 0, defectos: 0 })),
    ramas: () => [],
    hostProduccionNeon: () => 'postgres://u@h/db',
    ahora: () => new Date(),
    log: (m) => logs.push(m),
  };
}

describe('CLI de ventas anteriores', () => {
  it('sin modo o sin archivo muestra el uso y sale con 2', async () => {
    const d = deps(false);
    expect(await ejecutarVentasAnteriores([], d)).toBe(2);
    expect(await ejecutarVentasAnteriores(['borrar', 'x.xlsx'], d)).toBe(2);
    expect(d.logs.join('\n')).toMatch(/Uso: pnpm excel:ventas-anteriores/);
    expect(d.prepararDestino).not.toHaveBeenCalled();
  });
  it('aplicar sin --plan no escribe', async () => {
    const d = deps(false);
    expect(await ejecutarVentasAnteriores(['aplicar', 'x.xlsx'], d)).toBe(2);
    expect(d.aplicar).not.toHaveBeenCalled();
  });
  it('simular imprime el plan y no aplica, también en producción', async () => {
    const d = deps(true);
    expect(await ejecutarVentasAnteriores(['simular', 'x.xlsx'], d)).toBe(0);
    expect(d.aplicar).not.toHaveBeenCalled();
    expect(d.logs).toContain('Plan abc');
  });
  it('simular con errores sale con 6', async () => {
    const d = deps(false);
    d.simular = vi.fn(async () => ({ ...plan, errores: ['fila 2: algo'] }));
    expect(await ejecutarVentasAnteriores(['simular', 'x.xlsx'], d)).toBe(6);
  });
  it('ensayo llama a aplicar en modo ensayo', async () => {
    const d = deps(false);
    expect(await ejecutarVentasAnteriores(['ensayo', 'x.xlsx'], d)).toBe(0);
    expect(d.aplicar).toHaveBeenCalledWith(expect.any(String), [], {
      modo: 'ensayo',
      hashEsperado: undefined,
    });
    expect(d.logs.at(-1)).toMatch(/^Ensayo \(deshecho con ROLLBACK\)/);
  });
  it('aplicar en producción sin las llaves no escribe (4)', async () => {
    const d = deps(true);
    expect(await ejecutarVentasAnteriores(['aplicar', 'x.xlsx', '--plan=abc'], d)).toBe(4);
    expect(
      await ejecutarVentasAnteriores(
        ['aplicar', 'x.xlsx', '--plan=abc', '--confirmo-produccion', '--respaldo=no-existe'],
        d,
      ),
    ).toBe(4);
    expect(d.aplicar).not.toHaveBeenCalled();
  });
  it('aplicar fuera de producción pasa el hash', async () => {
    const d = deps(false);
    expect(await ejecutarVentasAnteriores(['aplicar', 'x.xlsx', '--plan=abc'], d)).toBe(0);
    expect(d.aplicar).toHaveBeenCalledWith(expect.any(String), [], { modo: 'aplicar', hashEsperado: 'abc' });
  });
  it('un plan cambiado o con errores sale con 6', async () => {
    const d = deps(false);
    d.aplicar = vi.fn(async () => {
      throw new ErrorPlanVentas('El plan cambió.', plan);
    });
    expect(await ejecutarVentasAnteriores(['aplicar', 'x.xlsx', '--plan=abc'], d)).toBe(6);
    expect(d.logs.join('\n')).toMatch(/No se escribió nada/);
  });
});
