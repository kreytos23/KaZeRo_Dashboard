/** Importación única de piezas vendidas antes del sistema y con defecto (2026-11-30). Ver scripts/importar-ventas-anteriores/cli.ts. */
import { describirError } from './lib/describir-error';
import { ejecutarVentasAnteriores } from './importar-ventas-anteriores/cli';

// Un error de BD trae la consulta y sus parámetros: solo se muestran SQLSTATE y restricción.
ejecutarVentasAnteriores(process.argv.slice(2))
  .then((codigo) => process.exit(codigo))
  .catch((e: unknown) => {
    console.error(describirError(e));
    process.exit(1);
  });
