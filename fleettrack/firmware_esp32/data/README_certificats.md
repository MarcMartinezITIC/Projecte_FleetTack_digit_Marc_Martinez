# Certificats AWS IoT Core per a l'ESP32

Seguir aquests passos per generar i instal·lar els certificats TLS necessaris per connectar l'ESP32 a AWS IoT Core.

## Passos

1. Anar a **AWS IoT Core → Manage → Things → Create Thing**
   - Nom del Thing: `fleettrack-FT001`
   - Seleccionar "Auto-generate a new certificate"

2. Descarregar els tres fitxers:
   - `cert.pem` — certificat del dispositiu
   - `private.key` — clau privada del dispositiu
   - `AmazonRootCA1.pem` → guardar-lo com a **`ca.pem`**

3. Copiar els 3 fitxers a aquesta carpeta (`firmware_esp32/data/`):
   ```
   firmware_esp32/data/
   ├── cert.pem
   ├── private.key
   └── ca.pem
   ```

4. Executar el comandament per pujar-los a la memòria SPIFFS de l'ESP32:
   ```bash
   pio run --target uploadfs
   ```

5. Actualitzar `src/config.h` amb l'endpoint AWS IoT:
   ```bash
   aws iot describe-endpoint --endpoint-type iot:Data-ATS
   ```
   Copiar el valor `endpointAddress` a la constant `AWS_ENDPOINT`.

## ⚠️ Advertència de seguretat

Aquests fitxers contenen claus privades i **NO s'han de pujar mai a Git**.
Ja estan inclosos al `.gitignore` del projecte.
