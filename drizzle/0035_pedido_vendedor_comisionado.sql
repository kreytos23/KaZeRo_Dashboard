-- Corregir el asociado de un pedido (también liquidado) solo mientras no esté en un corte de comisiones: la línea de
-- comisión ya cerrada es de quien era el pedido al cerrar (kz_validar_comision_linea, 0019) y no debe quedar ajena.
-- El candado es el mismo que toma el cierre de comisiones (servicio y kz_validar_corte_comision, 0034): un cierre en
-- curso termina antes y entonces su línea ya se ve; si el cambio va primero, el cierre lee el asociado nuevo.
-- Invoker: kazero_app lee comision_linea.
CREATE FUNCTION public.kz_validar_vendedor_comisionado() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
  AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('kz_cierre_comisiones'));
  IF EXISTS (SELECT 1 FROM public.comision_linea l WHERE l.pedido_id = NEW.id) THEN
    RAISE EXCEPTION 'El pedido ya está en un corte de comisiones cerrado'
      USING ERRCODE = 'P0001', CONSTRAINT = 'pedido_vendedor_comisionado';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.kz_validar_vendedor_comisionado() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER pedido_vendedor_comisionado BEFORE UPDATE OF vendedor_id ON pedido
  FOR EACH ROW WHEN (OLD.vendedor_id IS DISTINCT FROM NEW.vendedor_id)
  EXECUTE FUNCTION public.kz_validar_vendedor_comisionado();
