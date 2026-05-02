#include <Arduino.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <TinyGPS++.h>
#include <DHT.h>
#include <ArduinoJson.h>
#include <SPIFFS.h>
#include "config.h"

// --- Estructura d'estat del sistema ---
struct SystemState {
    double  lat, lon;
    float   speed_kmh;
    float   temp_c;
    float   humidity_pct;
    bool    gps_valid;
    bool    alarm_active;
    bool    mqtt_connected;
    float   deviation_m;
};

// --- Lectura GPS per al buffer offline ---
struct GpsReading {
    double lat, lon;
    float  speed_kmh;
    float  temp_c;
    float  deviation_m;
    bool   alarm_active;
    unsigned long ts;
};

SystemState   sys = {};
GpsReading    offlineBuf[100];
int           offlineBufCount = 0;

HardwareSerial gpsSerial(2);
TinyGPSPlus    gps;
DHT            dht(PIN_DHT, DHT22);
WiFiClientSecure wifiClient;
PubSubClient     mqttClient(wifiClient);

unsigned long lastGpsPublish  = 0;
unsigned long lastDhtRead     = 0;
unsigned long stopStartTs     = 0;
bool          wasStopped      = false;
const char*   FW_VERSION      = "1.2.0";

// --- Càlcul de distància entre dos punts GPS (haversine) ---
float haversineM(double lat1, double lon1, double lat2, double lon2) {
    const float R = 6371000.0f;
    float dLat = radians(lat2 - lat1);
    float dLon = radians(lon2 - lon1);
    float a = sin(dLat / 2) * sin(dLat / 2) +
              cos(radians(lat1)) * cos(radians(lat2)) *
              sin(dLon / 2) * sin(dLon / 2);
    return R * 2.0f * atan2(sqrt(a), sqrt(1.0f - a));
}

// --- Distància mínima al segment de ruta més proper ---
float distToRoute(double lat, double lon) {
    float minDist = 1e9f;
    for (int i = 0; i < ROUTE_POINTS - 1; i++) {
        float d = haversineM(lat, lon, ROUTE_LAT[i], ROUTE_LON[i]);
        if (d < minDist) minDist = d;
        float d2 = haversineM(lat, lon, ROUTE_LAT[i + 1], ROUTE_LON[i + 1]);
        if (d2 < minDist) minDist = d2;
    }
    return minDist;
}

void setAlarm(bool on) {
    sys.alarm_active = on;
    digitalWrite(PIN_LED_ALARM, on ? HIGH : LOW);
    if (on) tone(PIN_BUZZER, 1000); else noTone(PIN_BUZZER);
}

// --- Carregar certificats TLS des de SPIFFS ---
void loadCerts() {
    File cert = SPIFFS.open("/cert.pem");
    File key  = SPIFFS.open("/private.key");
    File ca   = SPIFFS.open("/ca.pem");
    if (!cert || !key || !ca) {
        Serial.println("[CERT] Error: fitxers de certificat no trobats a SPIFFS");
        return;
    }
    wifiClient.loadCertificate(cert);
    wifiClient.loadPrivateKey(key);
    wifiClient.loadCACert(ca);
    cert.close(); key.close(); ca.close();
    Serial.println("[CERT] Certificats carregats correctament");
}

void connectWiFi() {
    Serial.printf("[WiFi] Connectant a %s...\n", WIFI_SSID);
    WiFi.begin(WIFI_SSID, WIFI_PASS);
    unsigned long t = millis();
    while (WiFi.status() != WL_CONNECTED && millis() - t < 20000) {
        delay(500); Serial.print('.');
    }
    if (WiFi.status() == WL_CONNECTED) {
        Serial.printf("\n[WiFi] Connectat. IP: %s\n", WiFi.localIP().toString().c_str());
    } else {
        Serial.println("\n[WiFi] Error: no s'ha pogut connectar en 20 s");
    }
}

void mqttCallback(char* topic, byte* payload, unsigned int length);

void connectMQTT() {
    mqttClient.setServer(AWS_ENDPOINT, 8883);
    mqttClient.setCallback(mqttCallback);
    mqttClient.setBufferSize(1024);
    Serial.print("[MQTT] Connectant a AWS IoT Core...");
    String clientId = String(THING_NAME);
    if (mqttClient.connect(clientId.c_str())) {
        sys.mqtt_connected = true;
        String cmdTopic = "fleettrack/" + String(VEHICLE_ID) + "/cmd";
        mqttClient.subscribe(cmdTopic.c_str());
        Serial.println(" connectat.");
    } else {
        sys.mqtt_connected = false;
        Serial.printf(" error (rc=%d)\n", mqttClient.state());
    }
}

void mqttCallback(char* topic, byte* payload, unsigned int length) {
    StaticJsonDocument<256> doc;
    deserializeJson(doc, payload, length);
    const char* action = doc["action"] | "";
    if      (strcmp(action, "ALARM_ON")    == 0) setAlarm(true);
    else if (strcmp(action, "ALARM_OFF")   == 0) setAlarm(false);
    else if (strcmp(action, "REBOOT")      == 0) ESP.restart();
    else if (strcmp(action, "STATUS_REQ")  == 0) {
        // La resposta es gestiona al proper loop
    }
}

void publishGPS() {
    StaticJsonDocument<384> doc;
    doc["vehicle_id"]  = VEHICLE_ID;
    doc["lat"]         = serialized(String(sys.lat, 6));
    doc["lon"]         = serialized(String(sys.lon, 6));
    doc["speed_kmh"]   = round(sys.speed_kmh * 10) / 10.0;
    doc["temp_c"]      = round(sys.temp_c * 10) / 10.0;
    doc["deviation_m"] = round(sys.deviation_m);
    doc["alarm"]       = sys.alarm_active;
    doc["ts"]          = millis() / 1000;

    char buf[384];
    serializeJson(doc, buf);

    String gpsTopic = "fleettrack/" + String(VEHICLE_ID) + "/gps";
    if (sys.mqtt_connected && mqttClient.publish(gpsTopic.c_str(), buf)) {
        Serial.printf("[GPS] Publicat: %s\n", buf);
    } else {
        // Guardar al buffer offline si no hi ha connexió MQTT
        if (offlineBufCount < 100) {
            offlineBuf[offlineBufCount++] = {
                sys.lat, sys.lon, sys.speed_kmh,
                sys.temp_c, sys.deviation_m, sys.alarm_active,
                (unsigned long)(millis() / 1000)
            };
            Serial.printf("[GPS] Offline buf[%d]\n", offlineBufCount);
        }
    }
}

void publishAlert(const char* type, const char* msg) {
    StaticJsonDocument<256> doc;
    doc["vehicle_id"] = VEHICLE_ID;
    doc["type"]       = type;
    doc["msg"]        = msg;
    doc["lat"]        = serialized(String(sys.lat, 6));
    doc["lon"]        = serialized(String(sys.lon, 6));
    doc["ts"]         = millis() / 1000;
    char buf[256];
    serializeJson(doc, buf);
    mqttClient.publish("fleettrack/alertes", buf);
    Serial.printf("[ALERT] %s: %s\n", type, msg);
}

void publishStatus() {
    StaticJsonDocument<256> doc;
    doc["vehicle_id"]   = VEHICLE_ID;
    doc["fw_version"]   = FW_VERSION;
    doc["wifi_rssi"]    = WiFi.RSSI();
    doc["gps_valid"]    = sys.gps_valid;
    doc["offline_buf"]  = offlineBufCount;
    doc["uptime_s"]     = millis() / 1000;
    char buf[256];
    serializeJson(doc, buf);
    String statusTopic = "fleettrack/" + String(VEHICLE_ID) + "/status";
    mqttClient.publish(statusTopic.c_str(), buf);
}

// --- Enviar buffer acumulat quan es recupera la connexió ---
void flushOfflineBuffer() {
    if (offlineBufCount == 0) return;
    Serial.printf("[FLUSH] Enviant %d lectures offline...\n", offlineBufCount);
    String gpsTopic = "fleettrack/" + String(VEHICLE_ID) + "/gps";
    StaticJsonDocument<384> doc;
    char buf[384];
    for (int i = 0; i < offlineBufCount; i++) {
        doc.clear();
        doc["vehicle_id"]  = VEHICLE_ID;
        doc["lat"]         = serialized(String(offlineBuf[i].lat, 6));
        doc["lon"]         = serialized(String(offlineBuf[i].lon, 6));
        doc["speed_kmh"]   = offlineBuf[i].speed_kmh;
        doc["temp_c"]      = offlineBuf[i].temp_c;
        doc["deviation_m"] = offlineBuf[i].deviation_m;
        doc["alarm"]       = offlineBuf[i].alarm_active;
        doc["ts"]          = offlineBuf[i].ts;
        doc["offline"]     = true;
        serializeJson(doc, buf);
        mqttClient.publish(gpsTopic.c_str(), buf);
        delay(50);
    }
    offlineBufCount = 0;
    Serial.println("[FLUSH] Buffer buidat.");
}

// --- Detecció d'anomalies ---
void checkAnomalies() {
    // Desviació de ruta
    if (sys.gps_valid && sys.deviation_m > DEVIATION_THRESHOLD) {
        if (!sys.alarm_active) {
            setAlarm(true);
            publishAlert("DEVIATION", "Vehicle fora de ruta");
        }
    }

    // Aturada prolongada (>15 min)
    if (sys.gps_valid && sys.speed_kmh < 3.0f) {
        if (!wasStopped) { wasStopped = true; stopStartTs = millis(); }
        else if (millis() - stopStartTs > STOP_ALERT_TIMEOUT) {
            publishAlert("LONG_STOP", "Vehicle aturat >15 min");
            stopStartTs = millis(); // Reiniciar per no repetir
        }
    } else {
        wasStopped = false;
    }

    // Temperatura fora de rang operatiu
    if (sys.temp_c < -5.0f || sys.temp_c > 30.0f) {
        publishAlert("TEMP_ALARM", "Temperatura fora de rang");
    }

    // Detecció tamper (pin HIGH = obertura de la caixa)
    if (digitalRead(PIN_TAMPER) == HIGH) {
        publishAlert("TAMPER", "Obertura de caixa detectada");
    }
}

void setup() {
    Serial.begin(115200);
    Serial.printf("\n[BOOT] FleetTrack firmware v%s — vehicle %s\n", FW_VERSION, VEHICLE_ID);

    pinMode(PIN_LED_ALARM, OUTPUT);
    pinMode(PIN_BUZZER,    OUTPUT);
    pinMode(PIN_TAMPER,    INPUT);

    gpsSerial.begin(9600, SERIAL_8N1, PIN_GPS_RX, PIN_GPS_TX);
    dht.begin();

    if (!SPIFFS.begin(true)) {
        Serial.println("[SPIFFS] Error muntant sistema de fitxers");
    } else {
        loadCerts();
    }

    connectWiFi();
    connectMQTT();

    // Sincronitzar temps per NTP
    configTime(3600, 3600, "pool.ntp.org", "time.nist.gov");
    Serial.println("[NTP] Sincronitzant hora...");
}

void loop() {
    // Processar dades del GPS des de UART
    while (gpsSerial.available()) {
        gps.encode(gpsSerial.read());
    }

    if (gps.location.isUpdated()) {
        sys.lat       = gps.location.lat();
        sys.lon       = gps.location.lng();
        sys.speed_kmh = gps.speed.kmph();
        sys.gps_valid = gps.location.isValid();
        sys.deviation_m = distToRoute(sys.lat, sys.lon);
    }

    // Llegir DHT22 cada 30 s
    if (millis() - lastDhtRead > 30000UL) {
        float t = dht.readTemperature();
        float h = dht.readHumidity();
        if (!isnan(t)) sys.temp_c       = t;
        if (!isnan(h)) sys.humidity_pct = h;
        lastDhtRead = millis();
    }

    // Reconnexió WiFi si cal
    if (WiFi.status() != WL_CONNECTED) {
        Serial.println("[WiFi] Reconnectant...");
        connectWiFi();
    }

    // Reconnexió MQTT i flush del buffer offline
    if (!mqttClient.connected()) {
        sys.mqtt_connected = false;
        connectMQTT();
        if (mqttClient.connected()) flushOfflineBuffer();
    }
    mqttClient.loop();

    // Interval adaptatiu de publicació: 10 s en moviment, 60 s aturat
    unsigned long interval = (sys.speed_kmh > 3.0f)
        ? GPS_INTERVAL_MOVING : GPS_INTERVAL_STOPPED;

    if (millis() - lastGpsPublish > interval) {
        if (sys.gps_valid) {
            checkAnomalies();
            publishGPS();
        }
        lastGpsPublish = millis();
    }

    // Heartbeat LED (parpelleig cada 2 s quan tot és ok)
    if (!sys.alarm_active) {
        digitalWrite(PIN_LED_ALARM, (millis() / 2000) % 2);
    }
}
