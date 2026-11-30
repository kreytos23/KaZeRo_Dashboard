import { Fragment, type ReactNode } from 'react';
import { conDbLectura } from '@/db/client';
import { COBRADO_VACIO, type CobradoPorMetodo } from '@/domain/cobrado-metodo';
import { formatoMXN } from '@/domain/dinero';
import { fechaCorta, hoyMX } from '@/domain/fechas';
import { periodoDeUrl, type FilaTop } from '@/domain/resumen';
import { Campo, Selector } from '@/features/ui/Campo';
import { FormFiltros } from '@/features/ui/FormFiltros';
import { requerirSesion } from '@/server/auth/sesion-actual';
import { resumenDePeriodo } from '@/server/reportes/resumen';
import { ETIQUETA_METODO, textoCobrado } from '../../pedidos/etiquetas';

export const metadata = { title: 'Resumen' };

const OPCIONES = [
  { valor: 'mes', texto: 'Este mes' },
  { valor: 'anterior', texto: 'Mes anterior' },
  { valor: 'anio', texto: 'Este año' },
  { valor: 'rango', texto: 'Rango de fechas' },
];

function Dato({
  titulo,
  valor,
  detalle,
  children,
}: {
  titulo: string;
  valor: string;
  detalle?: string;
  children?: ReactNode;
}) {
  return (
    <section aria-label={titulo} className="tarjeta flex min-w-0 flex-col gap-1 p-4">
      <h2 className="text-dato text-tinta-suave">{titulo}</h2>
      <p className="text-destacado font-bold tabular-nums">{valor}</p>
      {detalle && <p className="text-meta text-tinta-suave">{detalle}</p>}
      {children}
    </section>
  );
}

/** Desglose de la tarjeta Cobros: las tres filas suman exactamente el total de arriba (M-2). */
function CobrosPorMetodo({ c }: { c: CobradoPorMetodo }) {
  const filas = [
    [ETIQUETA_METODO.efectivo, c.efectivoCentavos],
    [ETIQUETA_METODO.transferencia, c.transferenciaCentavos],
    ['Otros', c.otrosCentavos],
  ] as const;
  return (
    <div role="group" aria-label="Cobros por método">
      <dl className="mt-1 grid grid-cols-[1fr_auto] gap-x-3 border-t border-borde pt-2 text-meta tabular-nums">
        {filas.map(([etiqueta, centavos]) => (
          <Fragment key={etiqueta}>
            <dt className="text-tinta-suave">{etiqueta}</dt>
            <dd className="text-right">{formatoMXN(centavos)}</dd>
          </Fragment>
        ))}
      </dl>
    </div>
  );
}

/** Barras de una sola serie: el largo es proporcional al mayor, sin pista de fondo ni animación; el monto va en texto. */
function Top({
  titulo,
  filas,
  detalle,
}: {
  titulo: string;
  filas: FilaTop[];
  /** Texto chico bajo el monto de cada fila (no cambia el orden ni la barra). */
  detalle?: (f: FilaTop) => string;
}) {
  const mayor = filas[0]?.centavos ?? 0;
  return (
    <section aria-label={titulo} className="tarjeta flex min-w-0 flex-col gap-3 p-4">
      <h2 className="text-monto font-semibold">{titulo}</h2>
      {filas.length === 0 ? (
        <p className="text-dato text-tinta-suave">Sin ventas en el periodo.</p>
      ) : (
        <ol className="flex flex-col gap-3 text-dato">
          {filas.map((f) => (
            <li key={f.id ?? f.nombre} className="flex flex-col gap-1">
              <div className="flex justify-between gap-3">
                <span className="min-w-0 truncate">{f.nombre}</span>
                <span className="shrink-0 tabular-nums">{formatoMXN(f.centavos)}</span>
              </div>
              {detalle && <p className="text-meta text-tinta-suave tabular-nums">{detalle(f)}</p>}
              <div
                aria-hidden
                className="h-1.5 rounded-full bg-primario"
                style={{ width: `${mayor > 0 ? Math.max((f.centavos / mayor) * 100, 2) : 0}%` }}
              />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export default async function Resumen({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requerirSesion();
  const sp = await searchParams;
  const uno = (v: string | string[] | undefined) => (typeof v === 'string' ? v : null);
  const hoy = hoyMX();
  const periodo = periodoDeUrl({ periodo: uno(sp.periodo), desde: uno(sp.desde), hasta: uno(sp.hasta) }, hoy);
  // Los filtros navegan sin recargar y el campo de fecha guarda su valor: al cambiar a un periodo fijo se rehace
  // con sus fechas. En «rango» (aunque no valga) no: así no se pierden el foco ni lo escrito.
  const fechas = uno(sp.periodo) === 'rango' ? 'rango' : `${periodo.desde}-${periodo.hasta}`;
  const r = await conDbLectura((db) => resumenDePeriodo(db, { ...periodo, hoy }));
  const pct = r.baseMargenCentavos > 0 ? (r.margenCentavos / r.baseMargenCentavos) * 100 : null;
  // m-2: sin base ni piezas sin costo no hubo ventas en el periodo; «Sin costos» sería falso.
  const sinMargen = r.baseMargenCentavos === 0 && r.piezasSinCosto === 0 ? 'Sin ventas' : 'Sin costos';
  return (
    <div className="flex flex-col gap-6">
      {/* Fuera de «rango» las fechas solo muestran el periodo: el servidor las ignora (periodoDeUrl). */}
      <FormFiltros className="flex max-w-full min-w-0 flex-wrap items-end gap-2 [&>div]:max-w-full [&>div]:min-w-0">
        <Selector etiqueta="Periodo" name="periodo" defaultValue={periodo.clave} opciones={OPCIONES} />
        <Campo
          key={`desde-${fechas}`}
          etiqueta="Desde"
          name="desde"
          type="date"
          defaultValue={periodo.desde}
        />
        <Campo
          key={`hasta-${fechas}`}
          etiqueta="Hasta"
          name="hasta"
          type="date"
          defaultValue={periodo.hasta}
        />
      </FormFiltros>
      {periodo.invalido && <p className="aviso-atencion">Ese rango no es válido: se muestra este mes.</p>}
      <p className="text-dato text-tinta-suave">
        Del {fechaCorta(periodo.desde)} al {fechaCorta(periodo.hasta)}
      </p>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Dato
          titulo="Ventas"
          valor={formatoMXN(r.ventasCentavos)}
          detalle={`${r.notas} ${r.notas === 1 ? 'nota' : 'notas'}`}
        />
        <Dato titulo="Cobros" valor={formatoMXN(r.cobrosCentavos)}>
          <CobrosPorMetodo c={r.cobrosPorMetodo} />
        </Dato>
        <Dato
          titulo="Margen"
          valor={pct === null ? sinMargen : formatoMXN(r.margenCentavos)}
          detalle={pct === null ? undefined : `${pct.toFixed(1)} % de lo vendido con costo`}
        />
        <Dato titulo="Por cobrar hoy" valor={formatoMXN(r.porCobrarCentavos)} />
      </div>
      {r.piezasSinCosto > 0 && (
        <p className="aviso-atencion">
          {r.piezasSinCosto === 1
            ? '1 pieza vendida sin costo capturado'
            : `${r.piezasSinCosto} piezas vendidas sin costo capturado`}
          : no cuentan en el margen.
        </p>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <Top
          titulo="Top asociados"
          filas={r.topVendedoras}
          detalle={(f) =>
            `Cobrado: ${textoCobrado((f.id && r.cobradoAsociados.get(f.id)) || COBRADO_VACIO, { sinOtros: true })}`
          }
        />
        <Top titulo="Top categorías" filas={r.topCategorias} />
        <Top titulo="Top clientas" filas={r.topClientas} />
      </div>
      <section className="tarjeta flex flex-col gap-4 p-4" aria-labelledby="inventario-hoy">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="inventario-hoy" className="text-monto font-semibold">
            Inventario hoy
          </h2>
          {/* Σ precio de venta de lo que no se ha vendido (sin vendidas, regalos ni defectos). */}
          <p className="tabular-nums">
            <span className="text-destacado font-bold">{formatoMXN(r.inventario.valorCentavos)}</span>{' '}
            <span className="text-meta text-tinta-suave">
              · {r.inventario.piezas} {r.inventario.piezas === 1 ? 'pieza' : 'piezas'}
            </span>
          </p>
        </div>
        <h3 className="text-dato font-semibold">Piezas por ubicación</h3>
        {r.ubicaciones.length === 0 ? (
          <p className="text-dato text-tinta-suave">No hay piezas en inventario.</p>
        ) : (
          <ul className="grid gap-x-8 gap-y-1 text-dato sm:grid-cols-2 lg:grid-cols-3">
            {r.ubicaciones.map((u) => (
              <li key={u.etiqueta} className="flex items-baseline gap-3 py-1 tabular-nums">
                <span className="min-w-0 flex-1 truncate">{u.etiqueta}</span>
                <span className="text-tinta-suave">{u.piezas}</span>
                <span className="text-right whitespace-nowrap">{formatoMXN(u.valorCentavos)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
