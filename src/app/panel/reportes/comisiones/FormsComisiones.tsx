'use client';

import { useState } from 'react';
import { formatoMXN } from '@/domain/dinero';
import { fechaCorta } from '@/domain/fechas';
import { CampoKey } from '@/features/pedidos/CampoKey';
import { Campo, CampoCasilla, Selector } from '@/features/ui/Campo';
import { EncabezadoAcciones } from '@/features/ui/MenuAcciones';
import { FormAccion } from '@/features/ui/FormAccion';
import { ETIQUETA_METODO } from '../../pedidos/etiquetas';
import { accionAnularPagoComision, accionCerrarCorte, accionRegistrarPagoComision } from './acciones';

/** Dónde estaba la usuaria (corte, vacío = en curso, y vendedora filtrada): la acción vuelve ahí con su aviso. */
function Vista({ corte, vendedor }: { corte: string; vendedor: string }) {
  return (
    <>
      <input type="hidden" name="corte" value={corte} />
      <input type="hidden" name="vendedor" value={vendedor} />
    </>
  );
}

const METODOS = Object.entries(ETIQUETA_METODO).map(([valor, texto]) => ({ valor, texto }));

/**
 * Cerrar el corte «hasta» una fecha: congela los pedidos y montos. La casilla es obligatoria (y la acción la exige
 * también). El texto de confirmación cuenta, con la fecha elegida, lo que se congelaría (en vivo, en el cliente).
 */
export function FormCerrarCorte({
  vendedor,
  desde,
  hoy,
  lineas,
}: {
  vendedor: string;
  desde: string;
  hoy: string;
  /** Pedidos por comisionar del reporte en curso (completo, sin filtro de asociado). */
  lineas: { fechaLiquidacion: string; montoCentavos: number }[];
}) {
  const [hasta, setHasta] = useState(hoy);
  const entran = lineas.filter((l) => l.fechaLiquidacion <= hasta);
  const total = entran.reduce((s, l) => s + l.montoCentavos, 0);
  return (
    <FormAccion accion={accionCerrarCorte} textoBoton="Cerrar corte" className="flex max-w-xl flex-col gap-3">
      <Vista corte="" vendedor={vendedor} />
      <CampoKey />
      <Campo
        etiqueta="Cerrar hasta"
        name="hasta"
        type="date"
        defaultValue={hoy}
        min={desde}
        max={hoy}
        required
        alCambiarFecha={setHasta}
      />
      <CampoCasilla name="confirmo" required>
        {hasta
          ? `Confirmo cerrar el corte hasta el ${fechaCorta(hasta)}: se ${
              entran.length === 1 ? 'congela 1 pedido' : `congelan ${entran.length} pedidos`
            } y ${formatoMXN(total)} en comisiones`
          : 'Confirmo cerrar el corte: elige primero la fecha'}
      </CampoCasilla>
    </FormAccion>
  );
}

/** Pago de una vendedora en un corte cerrado: el monto lo calcula el sistema (se muestra, no se teclea). */
export function FormRegistrarPagoComision({
  corte,
  vendedor,
  corteId,
  vendedorId,
  montoTexto,
  hoy,
}: {
  corte: string;
  vendedor: string;
  corteId: string;
  vendedorId: string;
  montoTexto: string;
  hoy: string;
}) {
  return (
    <FormAccion
      accion={accionRegistrarPagoComision}
      textoBoton="Registrar pago"
      className="flex max-w-xl flex-col gap-3"
    >
      <Vista corte={corte} vendedor={vendedor} />
      <input type="hidden" name="corteId" value={corteId} />
      <input type="hidden" name="vendedorId" value={vendedorId} />
      <CampoKey />
      <p className="text-monto font-semibold tabular-nums">Monto a pagar: {montoTexto}</p>
      <Campo etiqueta="Fecha" name="fecha" type="date" defaultValue={hoy} max={hoy} required />
      <Selector etiqueta="Método" name="metodo" required defaultValue="transferencia" opciones={METODOS} />
      <Campo etiqueta="Nota (opcional)" name="nota" maxLength={200} autoComplete="off" />
    </FormAccion>
  );
}

/** Pago registrado: el resumen y, en «Más acciones», Deshacer pago con motivo obligatorio. */
export function PagoRegistrado({
  corte,
  vendedor,
  pagoId,
  resumen,
}: {
  corte: string;
  vendedor: string;
  pagoId: string;
  resumen: string;
}) {
  return (
    <EncabezadoAcciones
      acciones={[
        {
          id: 'deshacer',
          etiqueta: 'Deshacer pago',
          peligro: true,
          contenido: (
            <FormAccion accion={accionAnularPagoComision} textoBoton="Deshacer pago">
              <Vista corte={corte} vendedor={vendedor} />
              <input type="hidden" name="pagoId" value={pagoId} />
              <CampoKey />
              <Campo etiqueta="Motivo" name="motivo" required maxLength={200} autoComplete="off" />
            </FormAccion>
          ),
        },
      ]}
    >
      <p className="text-dato">{resumen}</p>
    </EncabezadoAcciones>
  );
}
