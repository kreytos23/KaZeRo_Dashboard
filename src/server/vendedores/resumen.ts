import type { Ejecutor } from '@/db/pool';
import { hoyMX } from '@/domain/fechas';
import {
  calcularPeriodoAbierto,
  comisionesPendientes,
  reporteComisiones,
} from '@/server/comisiones/lecturas';
import { reporteDeudores } from '@/server/reportes/deudores';

export interface ResumenVendedoraFicha {
  porCobrarCentavos: number;
  pedidosConSaldo: number;
  comisionEnCurso: { nombre: string; montoCentavos: number };
  pendientes: Awaited<ReturnType<typeof comisionesPendientes>>;
}

export async function resumenDeVendedora(
  db: Ejecutor,
  vendedorId: string,
  hoy: string = hoyMX(),
): Promise<ResumenVendedoraFicha> {
  const abierto = await calcularPeriodoAbierto(db, hoy);
  const [deudas, curso, pendientes] = await Promise.all([
    reporteDeudores(db, { vendedorId, hoy }),
    reporteComisiones(db, null, { vendedorId, hoy, abierto }),
    comisionesPendientes(db, vendedorId),
  ]);
  return {
    porCobrarCentavos: deudas.totalCentavos,
    pedidosConSaldo: deudas.numPedidos,
    comisionEnCurso: { nombre: curso.nombre, montoCentavos: curso.totalCentavos },
    pendientes,
  };
}
