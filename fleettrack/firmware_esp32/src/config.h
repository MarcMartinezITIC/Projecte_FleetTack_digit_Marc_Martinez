#pragma once

// --- WiFi ---
#define WIFI_SSID   ""   // SSID de la xarxa WiFi
#define WIFI_PASS   ""   // Contrasenya WiFi

// --- AWS IoT Core ---
#define AWS_ENDPOINT  ""          // Obtenir amb: aws iot describe-endpoint --endpoint-type iot:Data-ATS
#define THING_NAME    "fleettrack-FT001"
#define VEHICLE_ID    "FT-001"

// --- Pins ESP32 ---
#define PIN_GPS_RX    16
#define PIN_GPS_TX    17
#define PIN_DHT       4
#define PIN_LED_ALARM 2
#define PIN_BUZZER    15
#define PIN_TAMPER    34

// --- Temporitzadors (ms) ---
#define GPS_INTERVAL_MOVING  10000UL   // 10 s en moviment
#define GPS_INTERVAL_STOPPED 60000UL   // 60 s aturat
#define STOP_ALERT_TIMEOUT   900000UL  // 15 min aturada per generar alerta

// --- Detecció de desviació ---
#define DEVIATION_THRESHOLD 500.0f     // metres

// --- Waypoints ruta Barcelona → Girona ---
// 7 punts reals de l'AP-7 / N-II
const float ROUTE_LAT[] = { 41.385f, 41.420f, 41.530f, 41.610f, 41.700f, 41.790f, 41.980f };
const float ROUTE_LON[] = {  2.173f,  2.240f,  2.440f,  2.560f,  2.640f,  2.740f,  2.820f };
const int   ROUTE_POINTS = 7;
