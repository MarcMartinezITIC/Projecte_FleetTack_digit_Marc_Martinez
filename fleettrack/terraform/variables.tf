variable "aws_region" {
  description = "Regió AWS on desplegar els recursos"
  type        = string
  default     = "eu-west-1"
}

variable "environment" {
  description = "Entorn de desplegament"
  type        = string
  default     = "prod"
}

variable "project_name" {
  description = "Nom del projecte (prefix per als recursos)"
  type        = string
  default     = "fleettrack"
}

variable "alert_email" {
  description = "Adreça de correu per rebre alertes via SNS"
  type        = string
  default     = "alertes@securetransport.cat"
}

variable "alert_phone" {
  description = "Número de telèfon per rebre alertes SMS via SNS"
  type        = string
  default     = "+34600000000"
}

variable "vehicle_ids" {
  description = "Llista d'identificadors dels vehicles de la flota"
  type        = list(string)
  default     = ["FT-001", "FT-003", "FT-007", "FT-011", "FT-014"]
}

variable "deviation_threshold_m" {
  description = "Distància màxima de desviació de ruta permesa (metres)"
  type        = number
  default     = 500
}

variable "stop_threshold_min" {
  description = "Temps màxim d'aturada permès sense alerta (minuts)"
  type        = number
  default     = 15
}
