# Diagrames del sistema FleetTrack

Aquesta carpeta conté (o ha de contenir) els diagrames d'arquitectura i flux del sistema.

## Diagrames recomanats

### 1. Arquitectura general

```
ESP32 (GPS+DHT22)
    |  MQTT/TLS
    v
AWS IoT Core
    |  Topic Rule
    v
Lambda gps_processor
    |
    +---> DynamoDB gps-live     (dades en temps real)
    +---> DynamoDB alertes      (incidents i alertes)
    +---> S3 historial          (arxiu a llarg termini)
    +---> SNS alertes           (email + SMS)
    |
    v
Dashboard Web (Vanilla JS)
    └── Simulació local (sense AWS)
```

### 2. Flux de dades GPS

```
Lectura GPS (TinyGPS++)
    --> Càlcul desviació (haversine)
    --> Detecció anomalies (aturada, temperatura, tamper)
    --> Serialització JSON (ArduinoJson)
    --> Publicació MQTT  (PubSubClient)
    |   Si no hi ha connexió --> Buffer offline (SPIFFS)
    v
AWS IoT Core --> Lambda --> DynamoDB + S3 + SNS
```

### 3. Diagrama de topics MQTT

```
fleettrack/{vehicle_id}/gps    --> IoT Rule gps_rule    --> Lambda
fleettrack/{vehicle_id}/status --> (monitoratge manual)
fleettrack/{vehicle_id}/cmd    --> ESP32 (subscripció)
fleettrack/alertes             --> IoT Rule alertes_rule --> SNS
```



```mermaid
graph LR
    ESP32["ESP32\n(GPS + DHT22)"] -->|MQTT TLS| IoT[AWS IoT Core]
    IoT -->|Topic Rule| Lambda[Lambda\ngps_processor]
    Lambda --> DDB1[(DynamoDB\ngps-live)]
    Lambda --> DDB2[(DynamoDB\nalertes)]
    Lambda --> S3[(S3\nhistorial)]
    Lambda -->|SNS| Email[Email/SMS]
    DDB1 -.->|futur| Dashboard[Dashboard Web]
```
