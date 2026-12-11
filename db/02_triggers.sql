-- =====================================================================
--  RutaMaya - 02_triggers.sql
--  Triggers solicitados (1 a 5) + triggers auxiliares de trazabilidad (A1 a A3)
-- =====================================================================

-- =====================================================================
-- TRIGGER 1. Cancelación de corrida: liberación de recursos y estados
-- =====================================================================
CREATE OR REPLACE FUNCTION fn_al_cancelar_corrida()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.estado = 'CANCELADA' AND OLD.estado IS DISTINCT FROM 'CANCELADA' THEN
        -- 1. Cancelar boletos activos de la corrida (conservando historial)
        UPDATE boleto
        SET estado = 'CANCELADO',
            fecha_cancelacion = CURRENT_TIMESTAMP
        WHERE id_corrida = NEW.id_corrida
          AND estado IN ('EMITIDO', 'CONFIRMADO');

        -- 2. Liberar asignación de conductores de la corrida
        UPDATE asignacion_conductor
        SET estado_asignacion = 'LIBERADO',
            fecha_liberacion = CURRENT_TIMESTAMP
        WHERE id_corrida = NEW.id_corrida
          AND estado_asignacion = 'ASIGNADA';

        -- 3. Liberar asignación de unidad (autobús)
        UPDATE asignacion_unidad
        SET estado_asignacion = 'LIBERADO'
        WHERE id_corrida = NEW.id_corrida
          AND estado_asignacion = 'ASIGNADA';

        -- 4. Liberar cupo/reserva de andén
        UPDATE asignacion_anden
        SET estado_ocupacion = 'CANCELADA'
        WHERE id_corrida = NEW.id_corrida
          AND estado_ocupacion IN ('PROGRAMADA', 'OCUPADA');

        -- 5. Marcar equipaje documentado como pendiente de devolución
        UPDATE equipaje
        SET estado = 'DEVOLUCION_PENDIENTE'
        WHERE id_corrida = NEW.id_corrida
          AND estado = 'DOCUMENTADO';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_after_cancelar_corrida
AFTER UPDATE OF estado ON corrida
FOR EACH ROW
EXECUTE FUNCTION fn_al_cancelar_corrida();


-- =====================================================================
-- TRIGGER 2. Venta de boletos: disponibilidad de asiento por tramo
-- =====================================================================
CREATE OR REPLACE FUNCTION fn_validar_asiento_por_tramo()
RETURNS TRIGGER AS $$
DECLARE
    v_conflicto INTEGER;
BEGIN
    IF NEW.estado IN ('EMITIDO', 'CONFIRMADO') THEN
        SELECT COUNT(*)
        INTO v_conflicto
        FROM boleto b
        WHERE b.id_corrida = NEW.id_corrida
          AND b.id_asiento = NEW.id_asiento
          AND b.estado IN ('EMITIDO', 'CONFIRMADO')
          AND b.id_boleto <> COALESCE(NEW.id_boleto, -1)
          AND NEW.orden_escala_origen < b.orden_escala_destino
          AND NEW.orden_escala_destino > b.orden_escala_origen;

        IF v_conflicto > 0 THEN
            RAISE EXCEPTION 'El asiento % ya se encuentra ocupado en uno o más tramos solicitados de la corrida %.',
                NEW.id_asiento, NEW.id_corrida;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_before_boleto_traslape
BEFORE INSERT OR UPDATE OF id_corrida, id_asiento, orden_escala_origen, orden_escala_destino, estado
ON boleto
FOR EACH ROW
EXECUTE FUNCTION fn_validar_asiento_por_tramo();


-- =====================================================================
-- TRIGGER 3. Asignación de conductores: licencia, traslapes y descanso
-- =====================================================================
CREATE OR REPLACE FUNCTION fn_validar_asignacion_conductor()
RETURNS TRIGGER AS $$
DECLARE
    v_licencia_vigente DATE;
    v_fecha_salida TIMESTAMP;
    v_fecha_llegada TIMESTAMP;
    v_traslape INTEGER;
    v_descanso_insuficiente INTEGER;
BEGIN
    SELECT fecha_hora_salida_prog, fecha_hora_llegada_prog
    INTO v_fecha_salida, v_fecha_llegada
    FROM corrida
    WHERE id_corrida = NEW.id_corrida;

    SELECT fecha_vencimiento_licencia
    INTO v_licencia_vigente
    FROM conductor
    WHERE id_conductor = NEW.id_conductor;

    IF v_licencia_vigente IS NULL OR v_licencia_vigente < v_fecha_llegada::DATE THEN
        RAISE EXCEPTION 'El conductor % no cuenta con licencia vigente para la corrida %.',
            NEW.id_conductor, NEW.id_corrida;
    END IF;

    SELECT COUNT(*)
    INTO v_traslape
    FROM asignacion_conductor ac
    JOIN corrida c ON c.id_corrida = ac.id_corrida
    WHERE ac.id_conductor = NEW.id_conductor
      AND ac.estado_asignacion = 'ASIGNADA'
      AND c.estado <> 'CANCELADA'
      AND c.id_corrida <> NEW.id_corrida
      AND v_fecha_salida < c.fecha_hora_llegada_prog
      AND v_fecha_llegada > c.fecha_hora_salida_prog;

    IF v_traslape > 0 THEN
        RAISE EXCEPTION 'El conductor % ya tiene una corrida asignada en horario traslapado.',
            NEW.id_conductor;
    END IF;

    SELECT COUNT(*)
    INTO v_descanso_insuficiente
    FROM asignacion_conductor ac
    JOIN corrida c ON c.id_corrida = ac.id_corrida
    WHERE ac.id_conductor = NEW.id_conductor
      AND ac.estado_asignacion = 'ASIGNADA'
      AND c.estado <> 'CANCELADA'
      AND c.id_corrida <> NEW.id_corrida
      AND c.fecha_hora_llegada_prog <= v_fecha_salida
      AND EXTRACT(EPOCH FROM (v_fecha_salida - c.fecha_hora_llegada_prog)) / 3600.0 < 8;

    IF v_descanso_insuficiente > 0 THEN
        RAISE EXCEPTION 'El conductor % no cumple el mínimo de 8 horas de descanso.',
            NEW.id_conductor;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_before_asignar_conductor
BEFORE INSERT OR UPDATE OF id_conductor, id_corrida, estado_asignacion ON asignacion_conductor
FOR EACH ROW
WHEN (NEW.estado_asignacion = 'ASIGNADA')
EXECUTE FUNCTION fn_validar_asignacion_conductor();


-- =====================================================================
-- TRIGGER 4. Control de andenes: cupo máximo por ventana horaria
-- =====================================================================
CREATE OR REPLACE FUNCTION fn_validar_cupo_anden()
RETURNS TRIGGER AS $$
DECLARE
    v_cupo_max INTEGER;
    v_ocupados INTEGER;
BEGIN
    SELECT cupo_maximo
    INTO v_cupo_max
    FROM anden
    WHERE id_anden = NEW.id_anden;

    SELECT COUNT(*)
    INTO v_ocupados
    FROM asignacion_anden aa
    WHERE aa.id_anden = NEW.id_anden
      AND aa.estado_ocupacion IN ('PROGRAMADA', 'OCUPADA')
      AND aa.id_asignacion_anden <> COALESCE(NEW.id_asignacion_anden, -1)
      AND NEW.hora_inicio_prog < aa.hora_fin_prog
      AND NEW.hora_fin_prog > aa.hora_inicio_prog;

    IF v_ocupados >= v_cupo_max THEN
        RAISE EXCEPTION 'Cupo máximo (%) alcanzado para el andén % en el horario solicitado.',
            v_cupo_max, NEW.id_anden;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_before_asignar_anden
BEFORE INSERT OR UPDATE OF id_anden, hora_inicio_prog, hora_fin_prog, estado_ocupacion ON asignacion_anden
FOR EACH ROW
WHEN (NEW.estado_ocupacion IN ('PROGRAMADA', 'OCUPADA'))
EXECUTE FUNCTION fn_validar_cupo_anden();


-- =====================================================================
-- TRIGGER 5. Equipaje: validación de entrega y auditoría de estados
-- =====================================================================
CREATE OR REPLACE FUNCTION fn_auditar_y_validar_equipaje()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.estado = 'ENTREGADO' AND (NEW.validado_por_talon IS DISTINCT FROM TRUE OR NEW.fecha_entrega IS NULL) THEN
        RAISE EXCEPTION 'Para marcar el equipaje % como ENTREGADO debe validarse el talón y registrar fecha_entrega.',
            NEW.id_equipaje;
    END IF;

    IF NEW.estado IS DISTINCT FROM OLD.estado THEN
        INSERT INTO historial_equipaje (
            id_equipaje,
            estado_anterior,
            estado_nuevo,
            fecha_cambio,
            observacion
        )
        VALUES (
            NEW.id_equipaje,
            OLD.estado,
            NEW.estado,
            CURRENT_TIMESTAMP,
            COALESCE(NEW.observacion_estado, 'Cambio de estado automático por trigger')
        );
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_after_update_equipaje
AFTER UPDATE OF estado, validado_por_talon, fecha_entrega ON equipaje
FOR EACH ROW
EXECUTE FUNCTION fn_auditar_y_validar_equipaje();


-- =====================================================================
-- TRIGGERS AUXILIARES (trazabilidad adicional, no sustituyen a los 5 anteriores)
-- =====================================================================

-- A1. Al programar una corrida se genera su itinerario por escala
--     (hora programada de llegada/salida en cada parada de la ruta).
CREATE OR REPLACE FUNCTION fn_generar_itinerario_corrida()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO itinerario_corrida (id_corrida, id_escala_ruta, orden, hora_llegada_prog, hora_salida_prog)
    SELECT NEW.id_corrida,
           e.id_escala_ruta,
           e.orden,
           CASE WHEN e.orden = 1 THEN NULL
                ELSE NEW.fecha_hora_salida_prog + make_interval(mins => e.minutos_desde_origen) END,
           CASE WHEN e.orden = (SELECT MAX(orden) FROM escala_ruta WHERE id_ruta = NEW.id_ruta) THEN NULL
                ELSE NEW.fecha_hora_salida_prog + make_interval(mins => e.minutos_desde_origen + e.minutos_parada) END
    FROM escala_ruta e
    WHERE e.id_ruta = NEW.id_ruta;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_after_insert_corrida_itinerario
AFTER INSERT ON corrida
FOR EACH ROW
EXECUTE FUNCTION fn_generar_itinerario_corrida();

-- A2. Historial de boletos: venta, cambio de horario (otra corrida), cambio de asiento/tramo,
--     uso y cancelación.
CREATE OR REPLACE FUNCTION fn_historial_boleto()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO historial_boleto (id_boleto, tipo_cambio, estado_nuevo, id_asiento_nuevo, tramo_nuevo, id_corrida_nueva)
        VALUES (NEW.id_boleto, 'VENTA', NEW.estado, NEW.id_asiento,
                NEW.orden_escala_origen || '->' || NEW.orden_escala_destino, NEW.id_corrida);
    ELSIF NEW.estado IS DISTINCT FROM OLD.estado
       OR NEW.id_corrida IS DISTINCT FROM OLD.id_corrida
       OR NEW.id_asiento IS DISTINCT FROM OLD.id_asiento
       OR NEW.orden_escala_origen IS DISTINCT FROM OLD.orden_escala_origen
       OR NEW.orden_escala_destino IS DISTINCT FROM OLD.orden_escala_destino THEN
        INSERT INTO historial_boleto (id_boleto, tipo_cambio, estado_anterior, estado_nuevo,
                                      id_asiento_anterior, id_asiento_nuevo, tramo_anterior, tramo_nuevo,
                                      id_corrida_anterior, id_corrida_nueva)
        VALUES (NEW.id_boleto,
                CASE WHEN NEW.estado = 'CANCELADO' AND OLD.estado <> 'CANCELADO' THEN 'CANCELACION'
                     WHEN NEW.estado = 'USADO' AND OLD.estado <> 'USADO' THEN 'VIAJE_REALIZADO'
                     WHEN NEW.id_corrida IS DISTINCT FROM OLD.id_corrida THEN 'CAMBIO_HORARIO'
                     WHEN NEW.id_asiento IS DISTINCT FROM OLD.id_asiento THEN 'CAMBIO_ASIENTO'
                     WHEN NEW.orden_escala_origen IS DISTINCT FROM OLD.orden_escala_origen
                       OR NEW.orden_escala_destino IS DISTINCT FROM OLD.orden_escala_destino THEN 'CAMBIO_TRAMO'
                     ELSE 'CAMBIO_ESTADO' END,
                OLD.estado, NEW.estado, OLD.id_asiento, NEW.id_asiento,
                OLD.orden_escala_origen || '->' || OLD.orden_escala_destino,
                NEW.orden_escala_origen || '->' || NEW.orden_escala_destino,
                OLD.id_corrida, NEW.id_corrida);
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_after_boleto_historial
AFTER INSERT OR UPDATE ON boleto
FOR EACH ROW
EXECUTE FUNCTION fn_historial_boleto();

-- A3. Registro del estado inicial del equipaje en la auditoría.
CREATE OR REPLACE FUNCTION fn_historial_equipaje_alta()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO historial_equipaje (id_equipaje, estado_anterior, estado_nuevo, observacion)
    VALUES (NEW.id_equipaje, NULL, NEW.estado, 'Pieza documentada en origen');
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_after_insert_equipaje
AFTER INSERT ON equipaje
FOR EACH ROW
EXECUTE FUNCTION fn_historial_equipaje_alta();

-- A4. Registro de horas reales en el itinerario: sincroniza la corrida y el equipaje.
--   * Salida real de la escala 1        -> corrida EN_RUTA (fecha_hora_salida_real).
--   * Salida real de la escala k        -> el equipaje DOCUMENTADO de quienes suben en k pasa a EN_TRANSITO.
--   * Llegada real a la escala k        -> el equipaje EN_TRANSITO de quienes bajan en k pasa a DESCARGADO.
--   * Llegada real a la última escala   -> corrida FINALIZADA (fecha_hora_llegada_real) y boletos activos USADO.
--   Los cambios de equipaje pasan por trg_after_update_equipaje, que los deja auditados.
CREATE OR REPLACE FUNCTION fn_sincronizar_itinerario_real()
RETURNS TRIGGER AS $$
DECLARE
    v_ultima   SMALLINT;
    v_terminal VARCHAR(100);
BEGIN
    SELECT MAX(e.orden) INTO v_ultima
    FROM corrida c JOIN escala_ruta e ON e.id_ruta = c.id_ruta
    WHERE c.id_corrida = NEW.id_corrida;

    SELECT t.nombre INTO v_terminal
    FROM escala_ruta e JOIN terminal t ON t.id_terminal = e.id_terminal
    WHERE e.id_escala_ruta = NEW.id_escala_ruta;

    -- Salida real registrada en esta escala
    IF NEW.hora_salida_real IS NOT NULL AND OLD.hora_salida_real IS NULL THEN
        IF NEW.orden = 1 THEN
            UPDATE corrida
            SET estado = 'EN_RUTA',
                fecha_hora_salida_real = NEW.hora_salida_real
            WHERE id_corrida = NEW.id_corrida
              AND estado = 'PROGRAMADA';
        END IF;

        UPDATE equipaje q
        SET estado = 'EN_TRANSITO',
            observacion_estado = 'Cargado en bodega; salida de ' || v_terminal
        FROM boleto b
        WHERE b.id_boleto = q.id_boleto
          AND q.id_corrida = NEW.id_corrida
          AND b.orden_escala_origen = NEW.orden
          AND q.estado = 'DOCUMENTADO';
    END IF;

    -- Llegada real registrada en esta escala
    IF NEW.hora_llegada_real IS NOT NULL AND OLD.hora_llegada_real IS NULL THEN
        UPDATE equipaje q
        SET estado = 'DESCARGADO',
            observacion_estado = 'Descargado en ' || v_terminal
        FROM boleto b
        WHERE b.id_boleto = q.id_boleto
          AND q.id_corrida = NEW.id_corrida
          AND b.orden_escala_destino = NEW.orden
          AND q.estado = 'EN_TRANSITO';

        IF NEW.orden = v_ultima THEN
            UPDATE corrida
            SET estado = 'FINALIZADA',
                fecha_hora_llegada_real = NEW.hora_llegada_real
            WHERE id_corrida = NEW.id_corrida
              AND estado = 'EN_RUTA';

            UPDATE boleto
            SET estado = 'USADO'
            WHERE id_corrida = NEW.id_corrida
              AND estado IN ('EMITIDO', 'CONFIRMADO');
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_after_itinerario_real
AFTER UPDATE OF hora_llegada_real, hora_salida_real ON itinerario_corrida
FOR EACH ROW
EXECUTE FUNCTION fn_sincronizar_itinerario_real();
