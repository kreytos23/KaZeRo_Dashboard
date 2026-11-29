'use client';

import { Fragment } from 'react';
import { CampoKey } from '@/features/pedidos/CampoKey';
import { AreaTexto } from '@/features/ui/Campo';
import { FormAccion } from '@/features/ui/FormAccion';
import { accionActualizarNotas } from '../acciones';

/**
 * «Editar notas»: cambia solo las notas, también en un pedido liquidado o cancelado. Mismo campo (etiqueta, 500
 * caracteres) que Nuevo pedido y Editar. Con cada versión nueva el campo se reinicia y estrena llave de idempotencia;
 * el aviso de «Notas guardadas.» vive fuera del Fragment y se queda.
 */
export function FormNotas({
  pedidoId,
  folio,
  version,
  notas,
}: {
  pedidoId: string;
  folio: number;
  version: number;
  notas: string;
}) {
  return (
    <details className="mt-1">
      <summary className="min-h-11 cursor-pointer content-center text-meta font-medium">Editar notas</summary>
      <FormAccion
        accion={accionActualizarNotas}
        textoBoton="Guardar notas"
        etiqueta="Editar notas"
        className="mt-2 flex max-w-prose flex-col gap-3"
      >
        <Fragment key={version}>
          <CampoKey />
          <input type="hidden" name="pedidoId" value={pedidoId} />
          <input type="hidden" name="folio" value={folio} />
          <input type="hidden" name="version" value={version} />
          <AreaTexto etiqueta="Notas" name="notas" rows={2} maxLength={500} defaultValue={notas} />
        </Fragment>
      </FormAccion>
    </details>
  );
}
