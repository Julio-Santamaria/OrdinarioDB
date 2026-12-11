# RutaMaya · Sistema de Gestión Integral para Terminal de Autobuses

Proyecto ordinario de Administración de Bases de Datos. Tres contenedores Docker:

| Servicio   | Imagen                  | Puerto local | Qué hace |
|------------|-------------------------|--------------|----------|
| `db`       | `postgres:16-alpine`    | 5433         | Base de datos. Ejecuta `01_schema.sql`, `02_triggers.sql` y `seed.sql` al crearse. |
| `api`      | `rutamaya-api:1.0` (propia)      | 3001 | API REST en Node.js + Express + `pg`. |
| `frontend` | `rutamaya-frontend:1.0` (propia) | **8090** | Nginx: sirve la página web y hace proxy de `/api` hacia la API. |

## Cómo levantarlo

```powershell
docker compose up -d --build
```

Abre **http://localhost:8090**.

Para reiniciar la base de datos desde cero (vuelve a correr el seed):

```powershell
docker compose down -v
```

```powershell
docker compose up -d
```

Conexión directa a la BD (DBeaver, pgAdmin, psql): `localhost:5433`, BD `rutamaya`, usuario `rutamaya`, contraseña `rutamaya`.

## Estructura

```
OrdinarioDB/
├── docker-compose.yml
├── db/
│   ├── 01_schema.sql     # tablas, llaves, CHECKs, índices, fn_precio_tramo
│   ├── 02_triggers.sql   # 5 triggers solicitados + 3 auxiliares
│   └── seed.sql          # catálogos maestros
├── api/
│   ├── Dockerfile
│   └── src/ (server.js, db.js, errors.js, util.js, routes/*.js)
└── frontend/
    ├── Dockerfile, nginx.conf
    └── public/ (index.html, styles.css, app.js)
```

## Modelo entidad-relación

```mermaid
erDiagram
    TERMINAL ||--o{ ESCALA_RUTA : "es parada de"
    RUTA ||--|{ ESCALA_RUTA : "secuencia ordenada"
    RUTA ||--o{ TARIFA_TRAMO : ""
    TIPO_SERVICIO ||--o{ TARIFA_TRAMO : ""
    TERMINAL ||--o{ ANDEN : ""
    TIPO_SERVICIO ||--o{ AUTOBUS : ""
    AUTOBUS ||--|{ ASIENTO : ""
    RUTA ||--o{ CORRIDA : ""
    TIPO_SERVICIO ||--o{ CORRIDA : ""
    CORRIDA ||--|{ ITINERARIO_CORRIDA : ""
    ESCALA_RUTA ||--o{ ITINERARIO_CORRIDA : ""
    CORRIDA ||--o{ ASIGNACION_UNIDAD : ""
    AUTOBUS ||--o{ ASIGNACION_UNIDAD : ""
    CORRIDA ||--o{ ASIGNACION_CONDUCTOR : ""
    CONDUCTOR ||--o{ ASIGNACION_CONDUCTOR : ""
    CORRIDA ||--o{ ASIGNACION_ANDEN : ""
    ANDEN ||--o{ ASIGNACION_ANDEN : ""
    CORRIDA ||--o{ BOLETO : ""
    ASIENTO ||--o{ BOLETO : ""
    PASAJERO ||--o{ BOLETO : ""
    DESCUENTO ||--o{ BOLETO : ""
    BOLETO ||--|{ PAGO : ""
    BOLETO ||--|{ HISTORIAL_BOLETO : ""
    BOLETO ||--o{ EQUIPAJE : ""
    CORRIDA ||--o{ EQUIPAJE : ""
    EQUIPAJE ||--|{ HISTORIAL_EQUIPAJE : ""
```

## Endpoints

| # | Método | Endpoint | Trigger |
|---|--------|----------|---------|
| 1 | POST  | `/api/corridas` | (genera itinerario con trigger auxiliar) |
| 2 | PATCH | `/api/corridas/{id}/cancelar` | `trg_after_cancelar_corrida` |
| 3 | POST  | `/api/corridas/{id}/asignar-conductor` | `trg_before_asignar_conductor` |
| 4 | POST  | `/api/corridas/{id}/asignar-anden` | `trg_before_asignar_anden` |
| 5 | POST  | `/api/boletos` | `trg_before_boleto_traslape` (INSERT) |
| 6 | PATCH | `/api/boletos/{id}/cambiar-asiento` | `trg_before_boleto_traslape` (UPDATE) |
| 7 | POST  | `/api/boletos/{id}/equipaje` | (alta + auditoría inicial) |
| 8 | PATCH | `/api/equipaje/{id}/estado` | `trg_after_update_equipaje` |

Extras:

| Método | Endpoint | Qué hace |
|--------|----------|----------|
| POST  | `/api/corridas/{id}/asignar-unidad` | Reasigna el autobús (falla mecánica) conservando historial |
| PATCH | `/api/corridas/{id}/itinerario/{orden}` | Registra la hora **real** de llegada o salida en una escala (`trg_after_itinerario_real`) |
| PATCH | `/api/corridas/{id}/andenes/{idAsignacion}` | Ocupación real del andén: `OCUPAR` / `LIBERAR` |
| PATCH | `/api/boletos/{id}/cambiar-corrida` | Cambio de **horario**: mueve el boleto a otra corrida con el mismo origen y destino |
| PATCH | `/api/boletos/{id}/cancelar` | Cancelación individual con reembolso parcial |

Y consultas `GET` (`/api/catalogos`,
`/api/corridas`, `/api/corridas/buscar`, `/api/corridas/{id}`, `/api/corridas/{id}/asientos`, `/api/boletos/{folio|id}`,
`/api/equipaje`, `/api/equipaje/{id}`).

Los errores de un `RAISE EXCEPTION` (código PostgreSQL `P0001`) se devuelven como **HTTP 409** con `"origen": "trigger"`,
y el frontend los pinta en rojo como “BLOQUEADO POR TRIGGER”.

## Datos de prueba del seed

- **Conductores**: *Ricardo Chi Poot* tiene la licencia vencida; *Andrés Tun Cocom* vence el 20-dic-2026.
  *José Luis*, *Fernando* y *Lucía* tienen licencia tipo E (pueden manejar las unidades ejecutivas).
- **Autobuses**: `RM-202` está EN_MANTENIMIENTO (la API no deja usarlo).
- **Andenes**: el andén 1 de Mérida y de Cancún tiene cupo 1; el andén 2 cupo 2.
