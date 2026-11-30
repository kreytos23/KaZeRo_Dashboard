import Link from 'next/link';
import { formatoMXN } from '@/domain/dinero';
import { fechaCorta } from '@/domain/fechas';
import { formatoFolio } from '@/domain/pedidos';
import { hayOtros, totalesVentas, type VentaTabla } from '@/domain/reporte-exhibidor';
import type { HojaExhibidor as Hoja } from '@/server/reportes/exhibidores';

const ESTADO = { abierto: 'Abierta', liquidado: 'Pagada', cancelado: 'Cancelada' } as const;

function VentasDelMes({ h }: { h: Hoja }) {
  const otros = hayOtros(h.ventas);
  const t = totalesVentas(h.ventas);
  const montos = (v: VentaTabla) =>
    [
      ['Total', v.totalCentavos],
      ['Efectivo', v.efectivoCentavos],
      ['Transferencia', v.transferenciaCentavos],
      ...(otros ? ([['Otros', v.otrosCentavos]] as const) : []),
      ['Saldo', v.saldoCentavos],
    ] as const;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-monto font-semibold">Ventas del mes</h3>
      {h.ventas.length === 0 ? (
        <p className="text-dato text-tinta-suave">Sin ventas en el mes.</p>
      ) : (
        <>
          {/* Celular: una tarjeta por nota y la de totales al final. */}
          <ul className="flex flex-col divide-y divide-borde text-dato sm:hidden">
            {h.ventas.map((v) => (
              <li key={v.pedidoId} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 tabular-nums">
                <Link
                  href={`/panel/pedidos/${v.folio}`}
                  className="enlace inline-flex min-h-11 items-center font-semibold"
                >
                  {formatoFolio(v.folio)}
                </Link>
                <span>{fechaCorta(v.fecha)}</span>
                <span>
                  {v.piezas} {v.piezas === 1 ? 'pieza' : 'piezas'}
                </span>
                {montos(v).map(([etiqueta, c]) => (
                  <span key={etiqueta}>
                    {etiqueta} {formatoMXN(c)}
                  </span>
                ))}
                <span className="text-tinta-suave">{ESTADO[v.estado]}</span>
              </li>
            ))}
            <li className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 font-semibold tabular-nums">
              <span>Totales</span>
              <span>
                {t.piezas} {t.piezas === 1 ? 'pieza' : 'piezas'}
              </span>
              {montos(t).map(([etiqueta, c]) => (
                <span key={etiqueta}>
                  {etiqueta} {formatoMXN(c)}
                </span>
              ))}
            </li>
          </ul>
          <table className="hidden w-full text-left text-dato sm:table">
            <caption className="sr-only">Ventas del mes de {h.nombre}</caption>
            <thead className="text-meta font-semibold text-tinta-suave">
              <tr>
                <th scope="col" className="py-2 pr-3">
                  Folio
                </th>
                <th scope="col" className="py-2 pr-3">
                  Fecha
                </th>
                <th scope="col" className="py-2 pr-3 text-right">
                  Pzas
                </th>
                {montos(t).map(([etiqueta]) => (
                  <th key={etiqueta} scope="col" className="py-2 pr-3 text-right">
                    {etiqueta}
                  </th>
                ))}
                <th scope="col" className="py-2">
                  Estado
                </th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {h.ventas.map((v) => (
                <tr key={v.pedidoId} className="border-t border-borde align-baseline">
                  <td className="py-2 pr-3 whitespace-nowrap">
                    <Link href={`/panel/pedidos/${v.folio}`} className="enlace font-semibold">
                      {formatoFolio(v.folio)}
                    </Link>
                  </td>
                  <td className="py-2 pr-3 whitespace-nowrap">{fechaCorta(v.fecha)}</td>
                  <td className="py-2 pr-3 text-right">{v.piezas}</td>
                  {montos(v).map(([etiqueta, c]) => (
                    <td key={etiqueta} className="py-2 pr-3 text-right whitespace-nowrap">
                      {formatoMXN(c)}
                    </td>
                  ))}
                  <td className="py-2 text-tinta-suave">{ESTADO[v.estado]}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="font-semibold tabular-nums">
              <tr className="border-t border-borde">
                <th scope="row" colSpan={2} className="py-2 pr-3">
                  Totales
                </th>
                <td className="py-2 pr-3 text-right">{t.piezas}</td>
                {montos(t).map(([etiqueta, c]) => (
                  <td key={etiqueta} className="py-2 pr-3 text-right whitespace-nowrap">
                    {formatoMXN(c)}
                  </td>
                ))}
                <td />
              </tr>
            </tfoot>
          </table>
        </>
      )}
    </section>
  );
}

/**
 * Vista en pantalla de la «Relación de ventas» que se imprime para el exhibidor: las piezas que quedan en él con
 * su precio de venta. La columna «Fecha de venta» solo existe en el PDF, porque se llena a mano.
 */
export function HojaExhibidor({ h, ventas, entrega }: { h: Hoja; ventas: boolean; entrega: string }) {
  const n = h.piezasAlCierre.length;
  return (
    <article className="tarjeta flex min-w-0 flex-col gap-5 p-4">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-balance break-words">{h.nombre}</h2>
          <p className="text-meta text-tinta-suave">Asociado: {h.vendedorNombre}</p>
        </div>
        <p className="text-meta text-tinta-suave tabular-nums">
          {n} {n === 1 ? 'pieza' : 'piezas'}
        </p>
      </header>
      {n === 0 ? (
        <p className="text-dato text-tinta-suave">No quedaron piezas en el exhibidor.</p>
      ) : (
        <table className="w-full text-left text-dato">
          <caption className="sr-only">Relación de ventas de {h.nombre}</caption>
          <thead className="text-meta font-semibold text-tinta-suave">
            <tr>
              <th scope="col" className="py-2 pr-3">
                ID
              </th>
              <th scope="col" className="py-2 pr-3">
                Descripción
              </th>
              <th scope="col" className="py-2 text-right">
                Precio de venta
              </th>
            </tr>
          </thead>
          <tbody>
            {h.piezasAlCierre.map((z) => (
              <tr key={z.codigo} className="border-t border-borde align-baseline">
                <td className="py-2 pr-3 font-medium whitespace-nowrap">{z.codigo}</td>
                <td className="py-2 pr-3 break-words">{z.descripcion}</td>
                <td className="py-2 text-right whitespace-nowrap tabular-nums">
                  {formatoMXN(z.precioCentavos)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {ventas && <VentasDelMes h={h} />}
      <p className="text-meta text-tinta-suave sm:text-right">Fecha de entrega: {entrega}</p>
    </article>
  );
}
