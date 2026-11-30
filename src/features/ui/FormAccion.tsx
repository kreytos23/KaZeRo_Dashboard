'use client';

import Link from 'next/link';
import { startTransition, useActionState, useEffect, useRef } from 'react';
import { marcarIndiceSucio } from '@/search/eventos';
import { useHidratado } from './hidratado';
import { ErroresCampo, EstadoDeAccion, useEnfocarPrimerInvalido } from './errores-campo';
import type { EstadoAccion } from './estado';

type Accion = (prev: EstadoAccion, fd: FormData) => Promise<EstadoAccion>;

/**
 * Botón de envío con «Guardando…» y un indicador discreto mientras la acción está en curso. Lo comparten
 * todos los formularios para que el aviso de que algo se está guardando se vea igual en toda la app.
 */
export function BotonEnvio({
  textoBoton,
  pendiente,
  hidratado = true,
  deshabilitado = false,
  className = 'boton-primario self-start',
  name,
  value,
}: {
  textoBoton: string;
  /** Se está guardando: muestra «Guardando…» con el indicador. */
  pendiente: boolean;
  /** Hasta hidratar, el botón no envía (un envío nativo pondría los campos en la URL). */
  hidratado?: boolean;
  /** Apagado sin indicador (p. ej. el otro botón de envío mientras uno guarda). */
  deshabilitado?: boolean;
  className?: string;
  name?: string;
  value?: string;
}) {
  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={pendiente || deshabilitado || !hidratado}
      className={className}
    >
      {pendiente ? (
        <>
          <span aria-hidden="true" className="indicador-carga" />
          Guardando…
        </>
      ) : (
        textoBoton
      )}
    </button>
  );
}

/**
 * Se despacha con onSubmit + startTransition en vez del prop `action`: React 19 reinicia el formulario
 * tras cualquier `action`, y con un error el usuario perdería lo que escribió.
 */
export function FormAccion({
  accion,
  textoBoton,
  children,
  limpiarAlGuardar = false,
  className = 'flex flex-col gap-3',
  sinControles = false,
  deshabilitado = false,
  etiqueta,
  alEnviar,
  confirmar,
}: {
  accion: Accion;
  textoBoton: string;
  children: React.ReactNode;
  limpiarAlGuardar?: boolean;
  className?: string;
  /** Mantiene montado el aviso (role=status) pero sin botón: p. ej. tras quitar la foto ya no hay nada que quitar. */
  sinControles?: boolean;
  /** Apaga el botón sin indicador: p. ej. un lote de piezas sin ninguna elegida. */
  deshabilitado?: boolean;
  /** Nombre accesible del formulario (lo vuelve un landmark `form`); útil con varios en la misma página. */
  etiqueta?: string;
  /** Se llama justo al enviar (antes de la acción): p. ej. para recordar qué había en el formulario. */
  alEnviar?: () => void;
  /** Si está, el envío pasa por aquí: recibe los datos y un `enviar` que despacha la acción (p. ej. tras un diálogo). */
  confirmar?: (datos: FormData, enviar: () => void) => void;
}) {
  const [estado, despachar, pendiente] = useActionState(accion, {});
  const form = useRef<HTMLFormElement>(null);
  const hidratado = useHidratado();

  useEffect(() => {
    if (!estado.ok) return;
    marcarIndiceSucio();
    if (limpiarAlGuardar) form.current?.reset();
  }, [estado, limpiarAlGuardar]);

  useEnfocarPrimerInvalido(form, estado);

  return (
    <form
      ref={form}
      method="post"
      aria-label={etiqueta}
      data-hidratado={hidratado ? 'si' : 'no'}
      className={className}
      aria-busy={pendiente}
      onSubmit={(e) => {
        e.preventDefault();
        if (pendiente) return;
        alEnviar?.();
        const datos = new FormData(e.currentTarget);
        const enviar = () => startTransition(() => despachar(datos));
        if (confirmar) confirmar(datos, enviar);
        else enviar();
      }}
    >
      <EstadoDeAccion.Provider value={estado}>
        <ErroresCampo.Provider value={estado.campos ?? {}}>{children}</ErroresCampo.Provider>
      </EstadoDeAccion.Provider>
      {estado.error && (
        <p role="alert" className="aviso-error whitespace-pre-line">
          {/* Con errores por campo, el detalle lo anuncia cada campo (aria-describedby): aquí solo un resumen. */}
          {estado.campos ? 'Revisa los campos marcados.' : estado.error}
        </p>
      )}
      {/* Siempre montado: una región que nace con texto no se anuncia. Al guardar, el aviso dibuja su palomita. */}
      <p role="status" className={estado.ok ? 'aviso-exito' : undefined}>
        {estado.ok}
        {estado.ok && estado.enlace && (
          <>
            {' '}
            <Link href={estado.enlace.href} className="enlace font-semibold">
              {estado.enlace.texto}
            </Link>
          </>
        )}
      </p>
      {!sinControles && (
        <BotonEnvio
          textoBoton={textoBoton}
          pendiente={pendiente}
          hidratado={hidratado}
          deshabilitado={deshabilitado}
        />
      )}
    </form>
  );
}
