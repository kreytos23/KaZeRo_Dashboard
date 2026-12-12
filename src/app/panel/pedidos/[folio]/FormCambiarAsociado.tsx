'use client';

import { Fragment, useRef, useState } from 'react';
import { formatoFolio } from '@/domain/pedidos';
import { CampoKey } from '@/features/pedidos/CampoKey';
import { AreaTexto, Selector } from '@/features/ui/Campo';
import { FormAccion } from '@/features/ui/FormAccion';
import { MSG_VENDEDOR_COMISIONADO } from '@/server/pagos/mensajes';
import { accionCambiarAsociadoPedido } from '../acciones';

type Pendiente = { nuevo: string; enviar: () => void };

/**
 * «Cambiar asociado»: corrige el asociado de una nota abierta o liquidada, con motivo y una confirmación. Si la nota
 * ya está en un corte de comisiones cerrado no se ofrece el formulario, solo el motivo en gris. Con cada versión
 * nueva el formulario se reinicia y estrena llave de idempotencia; el aviso «Asociado cambiado.» se queda.
 */
export function FormCambiarAsociado({
  pedidoId,
  folio,
  version,
  asociadoActual,
  asociados,
  comisionado,
}: {
  pedidoId: string;
  folio: number;
  version: number;
  asociadoActual: string;
  /** Asociados activos distintos del actual. */
  asociados: readonly { id: string; nombre: string }[];
  comisionado: boolean;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const [pendiente, setPendiente] = useState<Pendiente | null>(null);

  function confirmar(datos: FormData, enviar: () => void) {
    const nuevo = asociados.find((a) => a.id === datos.get('vendedorId'))?.nombre ?? '';
    setPendiente({ nuevo, enviar });
    // El diálogo se monta con el estado: se abre en el siguiente turno, ya con sus botones.
    setTimeout(() => dialogo.current?.showModal(), 0);
  }

  return (
    <details className="mt-1">
      <summary className="min-h-11 cursor-pointer content-center text-meta font-medium">
        Cambiar asociado
      </summary>
      {comisionado && (
        <p className="mt-2 max-w-prose text-meta text-tinta-suave">{MSG_VENDEDOR_COMISIONADO}</p>
      )}
      <FormAccion
        accion={accionCambiarAsociadoPedido}
        textoBoton="Cambiar asociado"
        etiqueta="Cambiar asociado"
        className="mt-2 flex max-w-prose flex-col gap-3"
        sinControles={comisionado}
        confirmar={confirmar}
      >
        {!comisionado && (
          <Fragment key={version}>
            <CampoKey />
            <input type="hidden" name="pedidoId" value={pedidoId} />
            <input type="hidden" name="folio" value={folio} />
            <input type="hidden" name="version" value={version} />
            <Selector
              etiqueta="Nuevo asociado"
              name="vendedorId"
              required
              opciones={[
                { valor: '', texto: 'Elige un asociado' },
                ...asociados.map((a) => ({ valor: a.id, texto: a.nombre })),
              ]}
            />
            <AreaTexto etiqueta="Motivo del cambio" name="motivo" rows={2} maxLength={200} required />
          </Fragment>
        )}
      </FormAccion>
      <dialog
        ref={dialogo}
        onClose={() => setPendiente(null)}
        aria-labelledby="titulo-cambiar-asociado"
        onClick={(e) => {
          if (e.target === dialogo.current) dialogo.current.close();
        }}
        className="fixed inset-0 m-auto max-h-[85dvh] w-[min(28rem,calc(100%-2rem))] overflow-y-auto rounded-2xl bg-superficie p-0 text-tinta backdrop:bg-tinta/35"
      >
        {pendiente && (
          <div className="flex flex-col gap-3 p-4">
            <div>
              <h2 id="titulo-cambiar-asociado" className="text-lg font-semibold">
                ¿Cambiar el asociado?
              </h2>
              <p>
                La nota {formatoFolio(folio)} pasará de {asociadoActual} a {pendiente.nuevo}. Si el corte de
                comisiones sigue abierto, la comisión será de {pendiente.nuevo}.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="boton-primario"
                onClick={() => {
                  pendiente.enviar();
                  dialogo.current?.close();
                }}
              >
                Cambiar asociado
              </button>
              <button
                type="button"
                className="boton-secundario"
                autoFocus
                onClick={() => dialogo.current?.close()}
              >
                Cancelar
              </button>
            </div>
          </div>
        )}
      </dialog>
    </details>
  );
}
