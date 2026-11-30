import { validarRespaldo } from '../importar-kzr/cli';
import { autorizarLimpieza } from './limpieza';
import type { RamaNeon } from './neon';

/**
 * Segunda llave de los importadores de una sola vez (tarjetas, ventas anteriores) al aplicar en producción:
 * --confirmo-produccion y --respaldo=<rama de production creada en las últimas 24 h>. Lanza GuardaBdError.
 * Solo consulta las ramas de Neon cuando vienen las dos banderas.
 */
export function exigirLlavesProduccion(
  a: { confirmoProduccion: boolean; respaldo: string | undefined },
  d: { ramas: () => RamaNeon[]; ahora: () => Date; hostDestino: string; hostProduccionNeon: () => string },
): void {
  const ramas = a.confirmoProduccion && a.respaldo ? d.ramas() : [];
  autorizarLimpieza(
    { esProduccion: true, esDevelopment: false, otraBd: false, ramas: ramas.map((r) => r.name) },
    { confirmoProduccion: a.confirmoProduccion, confirmoDevelopment: false, respaldo: a.respaldo },
  );
  validarRespaldo(ramas, a.respaldo!, {
    ahora: d.ahora(),
    hostDestino: d.hostDestino,
    hostProduccionNeon: d.hostProduccionNeon(),
  });
}
