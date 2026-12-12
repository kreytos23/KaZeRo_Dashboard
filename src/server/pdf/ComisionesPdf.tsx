import { Document, Page, Text, View } from '@react-pdf/renderer';
import { ETIQUETA_METODO, textoCobrado } from '@/app/panel/pedidos/etiquetas';
import {
  COBRADO_VACIO,
  totalesComision,
  type AsociadoCobro,
  type CobradoPorMetodo,
} from '@/domain/cobrado-metodo';
import { formatoMXN, porcentajeLegible } from '@/domain/dinero';
import { fechaCorta, hoyMX } from '@/domain/fechas';
import { formatoFolio } from '@/domain/pedidos';
import { vistaEstadoPago } from '@/features/ui/estado-visual';
import type { ReporteComisiones, VendedoraComision } from '@/server/comisiones/lecturas';
import { Encabezado, Fila, Pie, estilos } from './estilos';

const estadoPago = (v: VendedoraComision) =>
  v.estadoPago === 'pagado' && v.pago
    ? `Pagado el ${fechaCorta(v.pago.fecha)} (${ETIQUETA_METODO[v.pago.metodo]})`
    : vistaEstadoPago(v.estadoPago).texto;

const A_RESUMEN = [34, 8, 12, 23, 23];
const L_RESUMEN: ('l' | 'r')[] = ['l', 'r', 'r', 'r', 'r'];
// Detalle: Folio, Clienta, Liquidado, Total, Efectivo, Transferencia, [Otros], Comisión.
const A_DETALLE = [9, 24, 12, 13, 13, 15, 14];
const A_DETALLE_OTROS = [8, 20, 11, 12, 12, 14, 11, 12];
const A_COBRO = [34, 22, 22, 22];
const L_COBRO: ('l' | 'r')[] = ['l', 'r', 'r', 'r'];
const L_DETALLE: ('l' | 'r')[] = ['l', 'l', 'l', 'r', 'r', 'r', 'r'];
const L_DETALLE_OTROS: ('l' | 'r')[] = [...L_DETALLE, 'r'];

/** «Corte cerrado el 1/12/2026»: el instante de cierre (UTC) se muestra en el día de México. */
export function textoCierre(cerradoAt: string | null): string {
  return `Corte cerrado${cerradoAt ? ` el ${fechaCorta(hoyMX(new Date(cerradoAt)))}` : ''}`;
}

export function ComisionesPdf({
  r,
  cobrado,
  soloCobro = [],
  cobradoNotas,
  logo,
}: {
  r: ReporteComisiones;
  /** Lo cobrado en el periodo por método, por asociado (vista adicional, no cambia la comisión). */
  cobrado: ReadonlyMap<string, CobradoPorMetodo>;
  /** Cobraron en el periodo sin pedidos comisionables: van aparte, sin comisión. */
  soloCobro?: readonly AsociadoCobro[];
  /** Lo cobrado de cada pedido comisionable por método (efectivo + transferencia + otros = su total). */
  cobradoNotas: ReadonlyMap<string, CobradoPorMetodo>;
  logo: Buffer;
}) {
  const general = totalesComision(
    r.vendedoras.flatMap((v) => v.pedidosDetalle),
    cobradoNotas,
  );
  return (
    <Document title={`Comisiones — ${r.nombre}`} author="KaZeRo">
      <Page size="LETTER" style={estilos.pagina}>
        <Encabezado
          logo={logo}
          titulo={`Comisiones — ${r.nombre}`}
          meta={[
            `Generado el ${fechaCorta(hoyMX())}`,
            r.cerrado ? textoCierre(r.cerradoAt) : 'Estimado, sin cerrar',
          ]}
        />
        {r.vendedoras.length === 0 && <Text style={estilos.vacio}>No hay comisiones en este periodo.</Text>}
        {r.vendedoras.map((v) => (
          <View key={v.vendedorId} style={estilos.grupo}>
            <Text style={estilos.grupoTitulo} minPresenceAhead={80}>
              {v.vendedorNombre}
            </Text>
            <Fila
              estilo={estilos.filaCab}
              anchos={A_RESUMEN}
              alinear={L_RESUMEN}
              celdas={['Estado de pago', '%', 'Pedidos', 'Base', 'Comisión']}
            />
            <Fila
              anchos={A_RESUMEN}
              alinear={L_RESUMEN}
              celdas={[
                estadoPago(v),
                v.pct ? `${porcentajeLegible(v.pct)}%` : '',
                String(v.pedidos),
                formatoMXN(v.baseCentavos),
                formatoMXN(v.comisionCentavos),
              ]}
            />
            <Text style={estilos.cobrado}>
              Cobrado en el periodo: {textoCobrado(cobrado.get(v.vendedorId) ?? COBRADO_VACIO)}
            </Text>
            {v.pedidosDetalle.length > 0 && <DetallePedidos v={v} cobradoNotas={cobradoNotas} />}
          </View>
        ))}
        {soloCobro.length > 0 && (
          <View style={estilos.grupo}>
            <Text style={estilos.grupoTitulo} minPresenceAhead={60}>
              Cobraron sin pedidos comisionables
            </Text>
            <Fila
              estilo={estilos.filaCab}
              anchos={A_COBRO}
              alinear={L_COBRO}
              celdas={['Asociado', ETIQUETA_METODO.efectivo, ETIQUETA_METODO.transferencia, 'Otros']}
            />
            {soloCobro.map((a) => (
              <Fila
                key={a.vendedorId}
                anchos={A_COBRO}
                alinear={L_COBRO}
                celdas={[
                  a.vendedorNombre,
                  formatoMXN(a.cobrado.efectivoCentavos),
                  formatoMXN(a.cobrado.transferenciaCentavos),
                  formatoMXN(a.cobrado.otrosCentavos),
                ]}
              />
            ))}
            <Text style={estilos.cobrado}>Sin comisión: no tienen pedidos comisionables en el periodo.</Text>
          </View>
        )}
        <View style={estilos.total}>
          <Text>
            Total ({r.numPedidos} pedidos): {formatoMXN(r.totalCentavos)}
          </Text>
        </View>
        {r.numPedidos > 0 && (
          <View style={estilos.subtotal}>
            <Text>
              Total pedidos {formatoMXN(general.baseCentavos)} ·{' '}
              {textoCobrado(general, { sinOtros: !general.hayOtros })}
            </Text>
          </View>
        )}
        <Pie />
      </Page>
    </Document>
  );
}

/** Tabla de pedidos de un asociado con lo cobrado por método y su fila de Totales. «Otros» solo si algún pedido lo tiene. */
function DetallePedidos({
  v,
  cobradoNotas,
}: {
  v: VendedoraComision;
  cobradoNotas: ReadonlyMap<string, CobradoPorMetodo>;
}) {
  const t = totalesComision(v.pedidosDetalle, cobradoNotas);
  const anchos = t.hayOtros ? A_DETALLE_OTROS : A_DETALLE;
  const alinear = t.hayOtros ? L_DETALLE_OTROS : L_DETALLE;
  const metodos = (c: CobradoPorMetodo) => [
    formatoMXN(c.efectivoCentavos),
    formatoMXN(c.transferenciaCentavos),
    ...(t.hayOtros ? [formatoMXN(c.otrosCentavos)] : []),
  ];
  return (
    <View style={{ marginTop: 6 }}>
      <Fila
        estilo={estilos.filaCab}
        anchos={anchos}
        alinear={alinear}
        celdas={[
          'Folio',
          'Clienta',
          'Liquidado',
          'Total',
          ETIQUETA_METODO.efectivo,
          ETIQUETA_METODO.transferencia,
          ...(t.hayOtros ? ['Otros'] : []),
          'Comisión',
        ]}
      />
      {v.pedidosDetalle.map((p) => (
        <Fila
          key={p.pedidoId}
          anchos={anchos}
          alinear={alinear}
          celdas={[
            formatoFolio(p.folio),
            p.clienteNombre,
            fechaCorta(p.fechaLiquidacion),
            formatoMXN(p.baseCentavos),
            ...metodos(cobradoNotas.get(p.pedidoId) ?? COBRADO_VACIO),
            formatoMXN(p.montoCentavos),
          ]}
        />
      ))}
      <Fila
        estilo={estilos.negrita}
        anchos={anchos}
        alinear={alinear}
        celdas={[
          'Totales',
          '',
          '',
          formatoMXN(t.baseCentavos),
          ...metodos(t),
          formatoMXN(t.comisionCentavos),
        ]}
      />
    </View>
  );
}
