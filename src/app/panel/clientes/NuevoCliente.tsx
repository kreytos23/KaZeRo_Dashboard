'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { Campo } from '@/features/ui/Campo';
import { FormAccion } from '@/features/ui/FormAccion';
import { accionClientesParecidos, accionCrearCliente } from './acciones';

type Parecido = { id: string; nombre: string; referencia: string | null };
type Pendiente = { nombre: string; referencia: string; parecidos: Parecido[]; enviar: () => void };

/**
 * Alta de cliente con confirmación: antes de crear pide los nombres parecidos y los muestra en un `<dialog>` nativo
 * (Esc cierra), para no duplicar a una clienta que ya existe.
 */
export function NuevoCliente() {
  const dialogo = useRef<HTMLDialogElement>(null);
  const [pendiente, setPendiente] = useState<Pendiente | null>(null);
  const [consultando, setConsultando] = useState(false);

  async function confirmar(datos: FormData, enviar: () => void) {
    if (consultando) return;
    setConsultando(true);
    try {
      const nombre = String(datos.get('nombre') ?? '').trim();
      const referencia = String(datos.get('referencia') ?? '').trim();
      const parecidos = await accionClientesParecidos(nombre).catch(() => []);
      setPendiente({ nombre, referencia, parecidos, enviar });
      // El diálogo se monta con el estado: se abre en el siguiente turno, ya con sus botones.
      setTimeout(() => dialogo.current?.showModal(), 0);
    } finally {
      setConsultando(false);
    }
  }

  const hay = (pendiente?.parecidos.length ?? 0) > 0;
  return (
    <>
      <FormAccion
        accion={accionCrearCliente}
        textoBoton="Agregar cliente"
        limpiarAlGuardar
        deshabilitado={consultando}
        confirmar={(d, e) => void confirmar(d, e)}
      >
        <Campo etiqueta="Nombre" name="nombre" required maxLength={120} />
        <Campo etiqueta="Referencia" name="referencia" maxLength={120} placeholder="5to norte, Voca 9…" />
      </FormAccion>
      <dialog
        ref={dialogo}
        onClose={() => setPendiente(null)}
        aria-labelledby="titulo-confirmar-cliente"
        onClick={(e) => {
          if (e.target === dialogo.current) dialogo.current.close();
        }}
        className="fixed inset-0 m-auto max-h-[85dvh] w-[min(28rem,calc(100%-2rem))] overflow-y-auto rounded-2xl bg-superficie p-0 text-tinta backdrop:bg-tinta/35"
      >
        {pendiente && (
          <div className="flex flex-col gap-3 p-4">
            <div>
              <h2 id="titulo-confirmar-cliente" className="text-lg font-semibold">
                ¿Agregar a «{pendiente.nombre}»?
              </h2>
              {pendiente.referencia && <p className="text-tinta-suave">{pendiente.referencia}</p>}
            </div>
            {hay && (
              <div className="flex flex-col gap-1">
                <p>Ya existen clientes con un nombre parecido:</p>
                <ul className="flex flex-col gap-1">
                  {pendiente.parecidos.map((c) => (
                    <li key={c.id}>
                      <Link href={`/panel/clientes/${c.id}`} className="enlace font-semibold">
                        {c.nombre}
                        {c.referencia ? ` · ${c.referencia}` : ''}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="boton-primario"
                autoFocus={!hay}
                onClick={() => {
                  pendiente.enviar();
                  dialogo.current?.close();
                }}
              >
                Agregar
              </button>
              <button
                type="button"
                className="boton-secundario"
                autoFocus={hay}
                onClick={() => dialogo.current?.close()}
              >
                Cancelar
              </button>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}
