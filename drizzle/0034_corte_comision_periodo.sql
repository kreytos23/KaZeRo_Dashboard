-- Cortes de comisión por fecha (decisión de Kazero, 2026-12-11): ya no se cierra un mes a la vez, sino «hasta» el
-- día que ella elija, y un corte puede juntar varios meses. Expand: `mes` queda nula y sin uso (se quita en una
-- migración posterior, cuando ningún despliegue viejo la lea). En producción no había cortes al escribir esto; las
-- filas que existan (ramas de desarrollo y pruebas) se convierten a su mes completo.
ALTER TABLE "corte_comision" ALTER COLUMN "mes" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "corte_comision" ADD COLUMN "desde" date;--> statement-breakpoint
ALTER TABLE "corte_comision" ADD COLUMN "hasta" date;--> statement-breakpoint
UPDATE "corte_comision" SET "desde" = "mes", "hasta" = ("mes" + interval '1 month' - interval '1 day')::date;--> statement-breakpoint
ALTER TABLE "corte_comision" ALTER COLUMN "desde" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "corte_comision" ALTER COLUMN "hasta" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "corte_comision_hasta_uq" ON "corte_comision" USING btree ("hasta");--> statement-breakpoint
ALTER TABLE "corte_comision" ADD CONSTRAINT "corte_comision_periodo" CHECK ("corte_comision"."desde" <= "corte_comision"."hasta");--> statement-breakpoint
-- Los cortes son contiguos y nunca llegan al futuro (día de México). El candado es el mismo que toma el servicio al
-- cerrar (reentrante en la misma transacción): dos cierres simultáneos, aun por SQL directo, no pueden leer el mismo
-- «último hasta». kazero_app solo tiene SELECT e INSERT en la tabla (0019): un corte no se edita ni se borra.
CREATE OR REPLACE FUNCTION public.kz_validar_corte_comision() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
  AS $$
DECLARE
  ultimo date;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('kz_cierre_comisiones'));
  SELECT max(c.hasta) INTO ultimo FROM public.corte_comision c;
  IF ultimo IS NOT NULL AND NEW.desde <> ultimo + 1 THEN
    RAISE EXCEPTION 'El corte debe empezar el día siguiente al corte anterior'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'corte_comision_contiguo';
  END IF;
  IF NEW.hasta > (now() AT TIME ZONE 'America/Mexico_City')::date THEN
    RAISE EXCEPTION 'Un corte no puede terminar en el futuro'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'corte_comision_futuro';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.kz_validar_corte_comision() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER corte_comision_validar BEFORE INSERT ON corte_comision
  FOR EACH ROW EXECUTE FUNCTION kz_validar_corte_comision();
