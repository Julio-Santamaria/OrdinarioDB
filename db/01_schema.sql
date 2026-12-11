-- =====================================================================
--  RutaMaya - Sistema de Gestión Integral para Terminal de Autobuses
--  01_schema.sql : Estructura de la base de datos (PostgreSQL 16)
--  Se ejecuta automáticamente por /docker-entrypoint-initdb.d/
-- =====================================================================

SET client_encoding = 'UTF8';

-- ---------------------------------------------------------------------
-- 1. RUTAS, ESCALAS Y TARIFAS
-- ---------------------------------------------------------------------

-- Terminales / paradas físicas
CREATE TABLE terminal (
    id_terminal   SERIAL PRIMARY KEY,
    nombre        VARCHAR(100) NOT NULL,
    ciudad        VARCHAR(80)  NOT NULL,
    estado        VARCHAR(80)  NOT NULL,
    direccion     VARCHAR(200),
    CONSTRAINT uq_terminal_nombre UNIQUE (nombre)
);

-- Ruta (encabezado). Las paradas se modelan en escala_ruta para no duplicar rutas.
CREATE TABLE ruta (
    id_ruta  SERIAL PRIMARY KEY,
    codigo   VARCHAR(20)  NOT NULL UNIQUE,
    nombre   VARCHAR(150) NOT NULL,
    activa   BOOLEAN      NOT NULL DEFAULT TRUE
);

-- Secuencia ordenada de escalas de una ruta (orden 1 = origen, último = destino final)
CREATE TABLE escala_ruta (
    id_escala_ruta          SERIAL PRIMARY KEY,
    id_ruta                 INTEGER      NOT NULL REFERENCES ruta(id_ruta) ON DELETE CASCADE,
    id_terminal             INTEGER      NOT NULL REFERENCES terminal(id_terminal),
    orden                   SMALLINT     NOT NULL CHECK (orden >= 1),
    distancia_km_acumulada  NUMERIC(7,2) NOT NULL DEFAULT 0 CHECK (distancia_km_acumulada >= 0),
    minutos_desde_origen    INTEGER      NOT NULL DEFAULT 0 CHECK (minutos_desde_origen >= 0),
    minutos_parada          INTEGER      NOT NULL DEFAULT 0 CHECK (minutos_parada >= 0),
    CONSTRAINT uq_escala_orden    UNIQUE (id_ruta, orden),
    CONSTRAINT uq_escala_terminal UNIQUE (id_ruta, id_terminal)
);

-- Tipos de servicio: Económico, Primera Clase, Ejecutivo
CREATE TABLE tipo_servicio (
    id_tipo_servicio  SERIAL PRIMARY KEY,
    nombre            VARCHAR(40) NOT NULL UNIQUE,
    descripcion       VARCHAR(200)
);

-- Tarifa por tramo consecutivo (orden_origen -> orden_origen+1) y tipo de servicio.
-- El precio de un boleto A->B es la suma de los tramos que recorre.
CREATE TABLE tarifa_tramo (
    id_tarifa         SERIAL PRIMARY KEY,
    id_ruta           INTEGER       NOT NULL REFERENCES ruta(id_ruta) ON DELETE CASCADE,
    id_tipo_servicio  INTEGER       NOT NULL REFERENCES tipo_servicio(id_tipo_servicio),
    orden_origen      SMALLINT      NOT NULL,
    orden_destino     SMALLINT      NOT NULL,
    precio            NUMERIC(10,2) NOT NULL CHECK (precio > 0),
    CONSTRAINT ck_tarifa_tramo CHECK (orden_destino = orden_origen + 1),
    CONSTRAINT uq_tarifa UNIQUE (id_ruta, id_tipo_servicio, orden_origen),
    CONSTRAINT fk_tarifa_origen  FOREIGN KEY (id_ruta, orden_origen)  REFERENCES escala_ruta(id_ruta, orden),
    CONSTRAINT fk_tarifa_destino FOREIGN KEY (id_ruta, orden_destino) REFERENCES escala_ruta(id_ruta, orden)
);

-- ---------------------------------------------------------------------
-- 2. FLOTILLA Y CONDUCTORES
-- ---------------------------------------------------------------------

CREATE TABLE autobus (
    id_autobus                SERIAL PRIMARY KEY,
    numero_economico          VARCHAR(20) NOT NULL UNIQUE,
    placas                    VARCHAR(15) NOT NULL UNIQUE,
    marca                     VARCHAR(40) NOT NULL,
    modelo                    VARCHAR(40) NOT NULL,
    anio                      SMALLINT,
    capacidad                 SMALLINT    NOT NULL CHECK (capacidad > 0),
    id_tipo_servicio          INTEGER     NOT NULL REFERENCES tipo_servicio(id_tipo_servicio),
    tipo_licencia_requerida   CHAR(1)     NOT NULL CHECK (tipo_licencia_requerida IN ('A','B','C','D','E')),
    estado_mantenimiento      VARCHAR(20) NOT NULL DEFAULT 'OPERATIVO'
        CHECK (estado_mantenimiento IN ('OPERATIVO','EN_MANTENIMIENTO','FUERA_DE_SERVICIO'))
);

-- Configuración de asientos de cada autobús
CREATE TABLE asiento (
    id_asiento  SERIAL PRIMARY KEY,
    id_autobus  INTEGER     NOT NULL REFERENCES autobus(id_autobus) ON DELETE CASCADE,
    numero      SMALLINT    NOT NULL CHECK (numero > 0),
    fila        SMALLINT    NOT NULL,
    ubicacion   VARCHAR(10) NOT NULL CHECK (ubicacion IN ('VENTANA','PASILLO')),
    CONSTRAINT uq_asiento UNIQUE (id_autobus, numero)
);

CREATE TABLE conductor (
    id_conductor                SERIAL PRIMARY KEY,
    nombre                      VARCHAR(60) NOT NULL,
    apellidos                   VARCHAR(80) NOT NULL,
    numero_licencia             VARCHAR(30) NOT NULL UNIQUE,
    tipo_licencia               CHAR(1)     NOT NULL CHECK (tipo_licencia IN ('A','B','C','D','E')),
    fecha_vencimiento_licencia  DATE        NOT NULL,
    telefono                    VARCHAR(20),
    activo                      BOOLEAN     NOT NULL DEFAULT TRUE
);

-- ---------------------------------------------------------------------
-- 3. ANDENES
-- ---------------------------------------------------------------------

CREATE TABLE anden (
    id_anden        SERIAL PRIMARY KEY,
    id_terminal     INTEGER     NOT NULL REFERENCES terminal(id_terminal),
    numero          SMALLINT    NOT NULL,
    tipo_operacion  VARCHAR(10) NOT NULL CHECK (tipo_operacion IN ('ABORDAJE','DESCENSO','PASO')),
    cupo_maximo     SMALLINT    NOT NULL CHECK (cupo_maximo > 0),
    CONSTRAINT uq_anden UNIQUE (id_terminal, numero)
);

-- ---------------------------------------------------------------------
-- 4. CORRIDAS (viajes programados) E ITINERARIO REAL
-- ---------------------------------------------------------------------

CREATE TABLE corrida (
    id_corrida               SERIAL PRIMARY KEY,
    id_ruta                  INTEGER     NOT NULL REFERENCES ruta(id_ruta),
    id_tipo_servicio         INTEGER     NOT NULL REFERENCES tipo_servicio(id_tipo_servicio),
    fecha_hora_salida_prog   TIMESTAMP   NOT NULL,
    fecha_hora_llegada_prog  TIMESTAMP   NOT NULL,
    fecha_hora_salida_real   TIMESTAMP,
    fecha_hora_llegada_real  TIMESTAMP,
    estado                   VARCHAR(15) NOT NULL DEFAULT 'PROGRAMADA'
        CHECK (estado IN ('PROGRAMADA','EN_RUTA','FINALIZADA','CANCELADA')),
    fecha_creacion           TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_corrida_horas CHECK (fecha_hora_llegada_prog > fecha_hora_salida_prog)
);

-- Itinerario por escala: hora programada vs. hora real de llegada/salida
CREATE TABLE itinerario_corrida (
    id_itinerario      SERIAL PRIMARY KEY,
    id_corrida         INTEGER   NOT NULL REFERENCES corrida(id_corrida) ON DELETE CASCADE,
    id_escala_ruta     INTEGER   NOT NULL REFERENCES escala_ruta(id_escala_ruta),
    orden              SMALLINT  NOT NULL,
    hora_llegada_prog  TIMESTAMP,
    hora_salida_prog   TIMESTAMP,
    hora_llegada_real  TIMESTAMP,
    hora_salida_real   TIMESTAMP,
    CONSTRAINT uq_itinerario UNIQUE (id_corrida, orden)
);

-- Asignación física de autobús (historial: permite reasignar por fallas)
CREATE TABLE asignacion_unidad (
    id_asignacion_unidad  SERIAL PRIMARY KEY,
    id_corrida            INTEGER     NOT NULL REFERENCES corrida(id_corrida),
    id_autobus            INTEGER     NOT NULL REFERENCES autobus(id_autobus),
    estado_asignacion     VARCHAR(15) NOT NULL DEFAULT 'ASIGNADA'
        CHECK (estado_asignacion IN ('ASIGNADA','LIBERADO','REEMPLAZADA')),
    motivo                VARCHAR(200),
    fecha_asignacion      TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- Solo una unidad activa por corrida
CREATE UNIQUE INDEX uq_unidad_activa_por_corrida
    ON asignacion_unidad (id_corrida) WHERE estado_asignacion = 'ASIGNADA';

-- Asignación de conductores (titular y relevo) con historial
CREATE TABLE asignacion_conductor (
    id_asignacion_conductor  SERIAL PRIMARY KEY,
    id_corrida               INTEGER     NOT NULL REFERENCES corrida(id_corrida),
    id_conductor             INTEGER     NOT NULL REFERENCES conductor(id_conductor),
    rol                      VARCHAR(10) NOT NULL CHECK (rol IN ('TITULAR','RELEVO')),
    estado_asignacion        VARCHAR(15) NOT NULL DEFAULT 'ASIGNADA'
        CHECK (estado_asignacion IN ('ASIGNADA','LIBERADO','REEMPLAZADA')),
    fecha_asignacion         TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
    fecha_liberacion         TIMESTAMP
);
-- Un solo titular y un solo relevo activos por corrida; un conductor no se repite en la misma corrida
CREATE UNIQUE INDEX uq_rol_activo_por_corrida
    ON asignacion_conductor (id_corrida, rol) WHERE estado_asignacion = 'ASIGNADA';
CREATE UNIQUE INDEX uq_conductor_activo_por_corrida
    ON asignacion_conductor (id_corrida, id_conductor) WHERE estado_asignacion = 'ASIGNADA';

-- Ocupación temporal de andenes por corrida (programada vs. real)
CREATE TABLE asignacion_anden (
    id_asignacion_anden  SERIAL PRIMARY KEY,
    id_corrida           INTEGER     NOT NULL REFERENCES corrida(id_corrida),
    id_anden             INTEGER     NOT NULL REFERENCES anden(id_anden),
    tipo_movimiento      VARCHAR(10) NOT NULL CHECK (tipo_movimiento IN ('SALIDA','LLEGADA','PASO')),
    hora_inicio_prog     TIMESTAMP   NOT NULL,
    hora_fin_prog        TIMESTAMP   NOT NULL,
    hora_inicio_real     TIMESTAMP,
    hora_fin_real        TIMESTAMP,
    estado_ocupacion     VARCHAR(12) NOT NULL DEFAULT 'PROGRAMADA'
        CHECK (estado_ocupacion IN ('PROGRAMADA','OCUPADA','LIBERADA','CANCELADA')),
    CONSTRAINT ck_anden_horas CHECK (hora_fin_prog > hora_inicio_prog)
);

-- ---------------------------------------------------------------------
-- 5. VENTA DE BOLETOS, PAGOS E HISTORIAL
-- ---------------------------------------------------------------------

CREATE TABLE pasajero (
    id_pasajero  SERIAL PRIMARY KEY,
    nombre       VARCHAR(60)  NOT NULL,
    apellidos    VARCHAR(80)  NOT NULL,
    email        VARCHAR(120),
    telefono     VARCHAR(20),
    fecha_registro TIMESTAMP  NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Descuentos: estudiante, INAPAM, menor, viaje redondo
CREATE TABLE descuento (
    id_descuento  SERIAL PRIMARY KEY,
    codigo        VARCHAR(20)  NOT NULL UNIQUE,
    nombre        VARCHAR(60)  NOT NULL,
    porcentaje    NUMERIC(5,2) NOT NULL CHECK (porcentaje BETWEEN 0 AND 100)
);

CREATE TABLE boleto (
    id_boleto             SERIAL PRIMARY KEY,
    folio                 VARCHAR(20)   NOT NULL UNIQUE,
    id_corrida            INTEGER       NOT NULL REFERENCES corrida(id_corrida),
    id_asiento            INTEGER       NOT NULL REFERENCES asiento(id_asiento),
    id_pasajero           INTEGER       NOT NULL REFERENCES pasajero(id_pasajero),
    id_descuento          INTEGER       REFERENCES descuento(id_descuento),
    orden_escala_origen   SMALLINT      NOT NULL,
    orden_escala_destino  SMALLINT      NOT NULL,
    precio_base           NUMERIC(10,2) NOT NULL CHECK (precio_base >= 0),
    monto_descuento       NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (monto_descuento >= 0),
    precio_final          NUMERIC(10,2) NOT NULL CHECK (precio_final >= 0),
    estado                VARCHAR(12)   NOT NULL DEFAULT 'EMITIDO'
        CHECK (estado IN ('EMITIDO','CONFIRMADO','USADO','CANCELADO')),
    fecha_compra          TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    fecha_cancelacion     TIMESTAMP,
    CONSTRAINT ck_boleto_tramo CHECK (orden_escala_destino > orden_escala_origen)
);
CREATE INDEX ix_boleto_corrida_asiento ON boleto (id_corrida, id_asiento) WHERE estado IN ('EMITIDO','CONFIRMADO');

-- Pagos y reembolsos (trazabilidad financiera; nunca se borran)
CREATE TABLE pago (
    id_pago     SERIAL PRIMARY KEY,
    id_boleto   INTEGER       NOT NULL REFERENCES boleto(id_boleto),
    tipo        VARCHAR(10)   NOT NULL CHECK (tipo IN ('COBRO','REEMBOLSO')),
    metodo      VARCHAR(15)   NOT NULL CHECK (metodo IN ('EFECTIVO','TARJETA','TRANSFERENCIA')),
    monto       NUMERIC(10,2) NOT NULL CHECK (monto >= 0),
    fecha_pago  TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    referencia  VARCHAR(100)
);

-- Historial de cambios de boleto (venta, cambio de asiento/tramo, cancelación)
CREATE TABLE historial_boleto (
    id_historial      SERIAL PRIMARY KEY,
    id_boleto         INTEGER     NOT NULL REFERENCES boleto(id_boleto),
    tipo_cambio       VARCHAR(20) NOT NULL,
    estado_anterior   VARCHAR(12),
    estado_nuevo      VARCHAR(12),
    id_asiento_anterior  INTEGER,
    id_asiento_nuevo     INTEGER,
    tramo_anterior    VARCHAR(10),
    tramo_nuevo       VARCHAR(10),
    id_corrida_anterior  INTEGER,
    id_corrida_nueva     INTEGER,
    fecha_cambio      TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ---------------------------------------------------------------------
-- 6. EQUIPAJE EN BODEGA
-- ---------------------------------------------------------------------

CREATE TABLE equipaje (
    id_equipaje          SERIAL PRIMARY KEY,
    id_boleto            INTEGER      NOT NULL REFERENCES boleto(id_boleto),
    id_corrida           INTEGER      NOT NULL REFERENCES corrida(id_corrida),
    codigo_talon         VARCHAR(30)  NOT NULL UNIQUE,
    descripcion          VARCHAR(200) NOT NULL,
    peso_kg              NUMERIC(5,2) NOT NULL CHECK (peso_kg > 0 AND peso_kg <= 50),
    estado               VARCHAR(25)  NOT NULL DEFAULT 'DOCUMENTADO'
        CHECK (estado IN ('DOCUMENTADO','EN_TRANSITO','DESCARGADO','ENTREGADO','DEVOLUCION_PENDIENTE','DEVUELTO')),
    validado_por_talon   BOOLEAN      NOT NULL DEFAULT FALSE,
    fecha_documentacion  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    fecha_entrega        TIMESTAMP,
    observacion_estado   VARCHAR(200)
);

-- Auditoría histórica de estados del equipaje
CREATE TABLE historial_equipaje (
    id_historial     SERIAL PRIMARY KEY,
    id_equipaje      INTEGER      NOT NULL REFERENCES equipaje(id_equipaje),
    estado_anterior  VARCHAR(25),
    estado_nuevo     VARCHAR(25)  NOT NULL,
    fecha_cambio     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    observacion      VARCHAR(200)
);

-- ---------------------------------------------------------------------
-- 7. FUNCIÓN DE APOYO: precio de un tramo (suma de tarifas consecutivas)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_precio_tramo(p_id_ruta INTEGER, p_id_tipo_servicio INTEGER,
                                           p_orden_origen SMALLINT, p_orden_destino SMALLINT)
RETURNS NUMERIC AS $$
    SELECT COALESCE(SUM(precio), 0)
    FROM tarifa_tramo
    WHERE id_ruta = p_id_ruta
      AND id_tipo_servicio = p_id_tipo_servicio
      AND orden_origen >= p_orden_origen
      AND orden_destino <= p_orden_destino;
$$ LANGUAGE sql STABLE;

-- Índices de apoyo para los triggers de traslape
CREATE INDEX ix_asig_conductor_conductor ON asignacion_conductor (id_conductor) WHERE estado_asignacion = 'ASIGNADA';
CREATE INDEX ix_asig_anden_anden ON asignacion_anden (id_anden) WHERE estado_ocupacion IN ('PROGRAMADA','OCUPADA');
CREATE INDEX ix_equipaje_corrida ON equipaje (id_corrida);
