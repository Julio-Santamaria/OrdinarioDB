-- =====================================================================
--  RutaMaya - seed.sql
--  Carga inicial de catálogos maestros: terminales, rutas con escalas,
--  tarifas, andenes, autobuses (con asientos), conductores y descuentos.
--  Las corridas, boletos y equipaje se crean dinámicamente vía API.
-- =====================================================================

SET client_encoding = 'UTF8';

-- ---------------------------------------------------------------------
-- Tipos de servicio
-- ---------------------------------------------------------------------
INSERT INTO tipo_servicio (nombre, descripcion) VALUES
('Económico',     'Servicio estándar con paradas intermedias'),
('Primera Clase', 'Asientos reclinables, aire acondicionado, sanitario'),
('Ejecutivo',     'Asientos tipo cama 2+1, snack y pantalla individual');

-- ---------------------------------------------------------------------
-- Descuentos
-- ---------------------------------------------------------------------
INSERT INTO descuento (codigo, nombre, porcentaje) VALUES
('NINGUNO',       'Tarifa completa',     0),
('ESTUDIANTE',    'Estudiante',          50),
('INAPAM',        'Adulto mayor INAPAM', 50),
('MENOR',         'Menor de 12 años',    50),
('VIAJE_REDONDO', 'Viaje redondo',       10);

-- ---------------------------------------------------------------------
-- Terminales
-- ---------------------------------------------------------------------
INSERT INTO terminal (nombre, ciudad, estado, direccion) VALUES
('Terminal CAME Mérida',              'Mérida',                 'Yucatán',      'Calle 70 #555, Centro'),
('Terminal Valladolid',               'Valladolid',             'Yucatán',      'Calle 39 x 46, Centro'),
('Terminal Cancún Centro',            'Cancún',                 'Quintana Roo', 'Av. Uxmal esq. Tulum, SM 23'),
('Terminal Playa del Carmen',         'Playa del Carmen',       'Quintana Roo', 'Av. Juárez esq. 5a Avenida'),
('Terminal Tulum',                    'Tulum',                  'Quintana Roo', 'Av. Tulum entre Alfa y Júpiter'),
('Terminal Felipe Carrillo Puerto',   'Felipe Carrillo Puerto', 'Quintana Roo', 'Calle 65 x 66'),
('Terminal Bacalar',                  'Bacalar',                'Quintana Roo', 'Carretera Federal 307 km 30'),
('Terminal Chetumal',                 'Chetumal',               'Quintana Roo', 'Av. Insurgentes esq. Belice'),
('Terminal Campeche',                 'Campeche',               'Campeche',     'Av. Patricio Trueba 237'),
('Terminal Escárcega',                'Escárcega',              'Campeche',     'Calle 31 s/n'),
('Terminal Palenque',                 'Palenque',               'Chiapas',      'Av. Benito Juárez s/n');

-- ---------------------------------------------------------------------
-- Rutas y su secuencia ordenada de escalas
-- ---------------------------------------------------------------------
INSERT INTO ruta (codigo, nombre) VALUES
('MID-PCM', 'Mérida - Valladolid - Cancún - Playa del Carmen'),
('MID-CTM', 'Mérida - Felipe Carrillo Puerto - Bacalar - Chetumal'),
('CUN-TUL', 'Cancún - Playa del Carmen - Tulum'),
('MID-PQM', 'Mérida - Campeche - Escárcega - Palenque');

-- Helper: inserta escalas usando códigos de ruta y nombres de terminal
INSERT INTO escala_ruta (id_ruta, id_terminal, orden, distancia_km_acumulada, minutos_desde_origen, minutos_parada)
SELECT r.id_ruta, t.id_terminal, v.orden, v.km, v.mins, v.parada
FROM (VALUES
    -- MID-PCM
    ('MID-PCM', 'Terminal CAME Mérida',            1,   0,   0,  0),
    ('MID-PCM', 'Terminal Valladolid',             2, 160, 150, 10),
    ('MID-PCM', 'Terminal Cancún Centro',          3, 320, 300, 15),
    ('MID-PCM', 'Terminal Playa del Carmen',       4, 388, 375,  0),
    -- MID-CTM
    ('MID-CTM', 'Terminal CAME Mérida',            1,   0,   0,  0),
    ('MID-CTM', 'Terminal Felipe Carrillo Puerto', 2, 230, 240, 10),
    ('MID-CTM', 'Terminal Bacalar',                3, 330, 340, 10),
    ('MID-CTM', 'Terminal Chetumal',               4, 380, 390,  0),
    -- CUN-TUL
    ('CUN-TUL', 'Terminal Cancún Centro',          1,   0,   0,  0),
    ('CUN-TUL', 'Terminal Playa del Carmen',       2,  68,  70, 10),
    ('CUN-TUL', 'Terminal Tulum',                  3, 130, 140,  0),
    -- MID-PQM
    ('MID-PQM', 'Terminal CAME Mérida',            1,   0,   0,  0),
    ('MID-PQM', 'Terminal Campeche',               2, 180, 150, 15),
    ('MID-PQM', 'Terminal Escárcega',              3, 330, 300, 10),
    ('MID-PQM', 'Terminal Palenque',               4, 540, 510,  0)
) AS v(cod, terminal, orden, km, mins, parada)
JOIN ruta r     ON r.codigo = v.cod
JOIN terminal t ON t.nombre = v.terminal;

-- ---------------------------------------------------------------------
-- Tarifas por tramo consecutivo y tipo de servicio
-- (precio por km: Económico 1.10, Primera Clase 1.50, Ejecutivo 1.95)
-- ---------------------------------------------------------------------
INSERT INTO tarifa_tramo (id_ruta, id_tipo_servicio, orden_origen, orden_destino, precio)
SELECT e1.id_ruta,
       ts.id_tipo_servicio,
       e1.orden,
       e2.orden,
       ROUND((e2.distancia_km_acumulada - e1.distancia_km_acumulada) *
             CASE ts.nombre WHEN 'Económico' THEN 1.10
                            WHEN 'Primera Clase' THEN 1.50
                            ELSE 1.95 END, 0)
FROM escala_ruta e1
JOIN escala_ruta e2 ON e2.id_ruta = e1.id_ruta AND e2.orden = e1.orden + 1
CROSS JOIN tipo_servicio ts;

-- ---------------------------------------------------------------------
-- Andenes (tipo de operación y cupo máximo simultáneo)
-- ---------------------------------------------------------------------
INSERT INTO anden (id_terminal, numero, tipo_operacion, cupo_maximo)
SELECT t.id_terminal, v.numero, v.tipo, v.cupo
FROM terminal t
CROSS JOIN (VALUES
    (1, 'ABORDAJE', 1),
    (2, 'ABORDAJE', 2),
    (3, 'DESCENSO', 2),
    (4, 'PASO',     1)
) AS v(numero, tipo, cupo)
WHERE t.nombre IN ('Terminal CAME Mérida', 'Terminal Cancún Centro');

INSERT INTO anden (id_terminal, numero, tipo_operacion, cupo_maximo)
SELECT t.id_terminal, v.numero, v.tipo, v.cupo
FROM terminal t
CROSS JOIN (VALUES
    (1, 'ABORDAJE', 1),
    (2, 'DESCENSO', 1),
    (3, 'PASO',     2)
) AS v(numero, tipo, cupo)
WHERE t.nombre NOT IN ('Terminal CAME Mérida', 'Terminal Cancún Centro');

-- ---------------------------------------------------------------------
-- Autobuses
--   Licencia federal: 'B' pasaje convencional, 'E' integral (doble piso / ejecutivo)
-- ---------------------------------------------------------------------
INSERT INTO autobus (numero_economico, placas, marca, modelo, anio, capacidad, id_tipo_servicio, tipo_licencia_requerida, estado_mantenimiento)
SELECT v.eco, v.placas, v.marca, v.modelo, v.anio, v.cap, ts.id_tipo_servicio, v.lic, v.edo
FROM (VALUES
    ('RM-101', '742-HR-3', 'Volvo',         '9800',       2023, 40, 'Económico',     'B', 'OPERATIVO'),
    ('RM-102', '743-HR-3', 'Mercedes-Benz', 'Multego',    2021, 40, 'Económico',     'B', 'OPERATIVO'),
    ('RM-201', '811-JT-4', 'Irizar',        'i6',         2022, 36, 'Primera Clase', 'B', 'OPERATIVO'),
    ('RM-202', '812-JT-4', 'Irizar',        'i6',         2020, 36, 'Primera Clase', 'B', 'EN_MANTENIMIENTO'),
    ('RM-203', '813-JT-4', 'Scania',        'Irizar i8',  2024, 36, 'Primera Clase', 'B', 'OPERATIVO'),
    ('RM-301', '905-KX-5', 'Volvo',         '9800 DD',    2024, 24, 'Ejecutivo',     'E', 'OPERATIVO'),
    ('RM-302', '906-KX-5', 'Scania',        'Marcopolo',  2023, 24, 'Ejecutivo',     'E', 'OPERATIVO')
) AS v(eco, placas, marca, modelo, anio, cap, servicio, lic, edo)
JOIN tipo_servicio ts ON ts.nombre = v.servicio;

-- Asientos: configuración 2+2 (Económico / Primera) y 2+1 (Ejecutivo)
INSERT INTO asiento (id_autobus, numero, fila, ubicacion)
SELECT a.id_autobus,
       n,
       ((n - 1) / cfg.por_fila) + 1,
       CASE
           WHEN cfg.por_fila = 4 AND ((n - 1) % 4) IN (0, 3) THEN 'VENTANA'
           WHEN cfg.por_fila = 3 AND ((n - 1) % 3) IN (0, 2) THEN 'VENTANA'
           ELSE 'PASILLO'
       END
FROM autobus a
JOIN tipo_servicio ts ON ts.id_tipo_servicio = a.id_tipo_servicio
CROSS JOIN LATERAL (SELECT CASE WHEN ts.nombre = 'Ejecutivo' THEN 3 ELSE 4 END AS por_fila) cfg
CROSS JOIN LATERAL generate_series(1, a.capacidad) AS n;

-- ---------------------------------------------------------------------
-- Conductores
-- ---------------------------------------------------------------------
INSERT INTO conductor (nombre, apellidos, numero_licencia, tipo_licencia, fecha_vencimiento_licencia, telefono) VALUES
('José Luis',  'Canché Pech',      'LF-YUC-100231', 'E', '2029-03-15', '999-100-2001'),
('María',      'Dzul Chan',        'LF-YUC-100542', 'B', '2028-08-01', '999-100-2002'),
('Roberto',    'May Uc',           'LF-QRO-200118', 'B', '2027-11-30', '998-200-3003'),
('Fernando',   'Ek Balam',         'LF-YUC-100877', 'E', '2028-01-20', '999-100-2004'),
('Gabriela',   'Pool Koyoc',       'LF-CAM-300019', 'B', '2027-05-10', '981-300-4005'),
('Andrés',     'Tun Cocom',        'LF-QRO-200345', 'B', '2026-12-20', '998-200-3006'),  -- vence pronto
('Ricardo',    'Chi Poot',         'LF-YUC-100002', 'B', '2025-06-30', '999-100-2007'),  -- licencia vencida
('Lucía',      'Cauich Moo',       'LF-CHI-400777', 'E', '2030-02-28', '916-400-5008');
