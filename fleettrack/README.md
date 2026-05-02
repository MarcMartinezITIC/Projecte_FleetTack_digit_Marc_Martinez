# FleetTrack

**Sistema de gestió activa de flota GPS per a SecureTransport**



> Projecte educatiu. Tot el sistema funciona amb dades simulades al navegador. No conté dades reals ni requereix infraestructura activa.

---

## Estructura de carpetes

```
fleettrack/
├── firmware_esp32/        # Codi per a l'ESP32 (documentació tècnica)
│   ├── src/
│   │   ├── main.cpp       # Firmware complet
│   │   └── config.h       # Configuració de pins, WiFi, AWS
│   ├── data/
│   │   └── README_certificats.md  # Instruccions certificats TLS
│   └── platformio.ini     # Configuració PlatformIO
├── terraform/             # Infraestructura AWS (documentació tècnica)
│   ├── main.tf            # Recursos principals (IoT, Lambda, DynamoDB, S3, SNS)
│   ├── variables.tf       # Variables configurables
│   ├── outputs.tf         # Outputs post-desplegament
│   ├── terraform.tfvars.example  # Exemple de configuració
│   └── lambda/
│       └── lambda_handler.py    # Processador d'events GPS
├── dashboard/             # Dashboard web (100% funcional)
│   ├── index.html         # Pàgina principal
│   ├── app.js             # Lògica de simulació i renderitzat
│   ├── style.css          # Estils dark mode
│   └── config.js          # Configuració de vehicles i rutes
├── docs/
│   └── diagrames/
│       └── README_diagrames.md
├── .gitignore
└── README.md
```

---

## Executar el dashboard

Simplement obrir `dashboard/index.html` al navegador:

```bash
# Opció 1: doble clic al fitxer
# Opció 2: des de terminal
xdg-open dashboard/index.html       # Linux
open dashboard/index.html           # macOS
start dashboard/index.html          # Windows
```

El dashboard mostra 5 vehicles circulant per rutes reals de Catalunya amb dades simulades en temps real: posició GPS, velocitat, temperatura, alertes i incidents.

---

## Terraform (documentació tècnica)

> **Requereix accés real a AWS per desplegar-se.** En aquest projecte és documentació tècnica.

Per desplegar en un entorn AWS real (eu-west-1):

```bash
cd terraform
cp terraform.tfvars.example terraform.tfvars
# Editar terraform.tfvars amb els valors reals
terraform init
terraform plan
terraform apply
```

Recursos que crea: IoT Core (Things + Policy + Rules), Lambda, DynamoDB (2 taules), S3 (historial), SNS (alertes), CloudWatch (alarmes + dashboard).

---

## Firmware ESP32 (documentació tècnica)

> **Requereix un ESP32 físic i accés a AWS IoT Core per funcionar.** En aquest projecte és documentació tècnica.

Per compilar i pujar en un entorn real:

```bash
cd firmware_esp32
# Seguir les instruccions de data/README_certificats.md
pio run --target upload
pio run --target uploadfs
```

---

## Autor

**Marc Martínez** — ASIX 2A
