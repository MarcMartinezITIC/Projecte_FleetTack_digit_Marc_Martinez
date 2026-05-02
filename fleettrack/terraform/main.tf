terraform {
  required_version = ">= 1.5.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.4"
    }
  }
}

provider "aws" {
  region = var.aws_region
  default_tags {
    tags = {
      Projecte  = "FleetTrack"
      Autor     = "Marc Martinez"
      Curs      = "ASIX-2A"
      Entorn    = var.environment
      ManagedBy = "Terraform"
    }
  }
}

locals {
  prefix = "${var.project_name}-${var.environment}"
}

data "aws_caller_identity" "current" {}

# ============================================================
# SNS — alertes
# ============================================================
resource "aws_kms_key" "sns" {
  description             = "${local.prefix} SNS encryption key"
  deletion_window_in_days = 7
}

resource "aws_sns_topic" "alertes" {
  name              = "${local.prefix}-alertes"
  kms_master_key_id = aws_kms_key.sns.id
}

resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alertes.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

resource "aws_sns_topic_subscription" "sms" {
  topic_arn = aws_sns_topic.alertes.arn
  protocol  = "sms"
  endpoint  = var.alert_phone
}

# ============================================================
# DynamoDB — gps-live
# ============================================================
resource "aws_dynamodb_table" "gps_live" {
  name         = "${local.prefix}-gps-live"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "vehicle_id"
  range_key    = "ts"

  attribute {
    name = "vehicle_id"
    type = "S"
  }
  attribute {
    name = "ts"
    type = "N"
  }

  ttl {
    attribute_name = "expires_at"
    enabled        = true
  }

  global_secondary_index {
    name            = "ts-index"
    hash_key        = "ts"
    projection_type = "ALL"
  }

  point_in_time_recovery {
    enabled = true
  }

  server_side_encryption {
    enabled = true
  }
}

# ============================================================
# DynamoDB — alertes
# ============================================================
resource "aws_dynamodb_table" "alertes" {
  name         = "${local.prefix}-alertes"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "vehicle_id"
  range_key    = "ts"

  attribute {
    name = "vehicle_id"
    type = "S"
  }
  attribute {
    name = "ts"
    type = "N"
  }

  ttl {
    attribute_name = "expires_at"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = true
  }

  server_side_encryption {
    enabled = true
  }
}

# ============================================================
# S3 — historial
# ============================================================
resource "aws_s3_bucket" "historial" {
  bucket = "${local.prefix}-historial-${data.aws_caller_identity.current.account_id}"
}

resource "aws_s3_bucket_versioning" "historial" {
  bucket = aws_s3_bucket.historial.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "historial" {
  bucket = aws_s3_bucket.historial.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "historial" {
  bucket                  = aws_s3_bucket.historial.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "historial" {
  bucket = aws_s3_bucket.historial.id

  rule {
    id     = "gps-raw-lifecycle"
    status = "Enabled"
    filter { prefix = "gps-raw/" }
    transition {
      days          = 90
      storage_class = "GLACIER"
    }
    expiration {
      days = 365
    }
  }

  rule {
    id     = "trajectes-lifecycle"
    status = "Enabled"
    filter { prefix = "trajectes/" }
    transition {
      days          = 180
      storage_class = "STANDARD_IA"
    }
    transition {
      days          = 365
      storage_class = "GLACIER"
    }
  }
}

# ============================================================
# IAM — rol per a Lambda
# ============================================================
resource "aws_iam_role" "lambda_exec" {
  name = "${local.prefix}-lambda-role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "lambda_policy" {
  name = "${local.prefix}-lambda-policy"
  role = aws_iam_role.lambda_exec.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem", "dynamodb:GetItem", "dynamodb:Query", "dynamodb:UpdateItem"]
        Resource = [aws_dynamodb_table.gps_live.arn, aws_dynamodb_table.alertes.arn]
      },
      {
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:GetObject"]
        Resource = "${aws_s3_bucket.historial.arn}/*"
      },
      {
        Effect   = "Allow"
        Action   = "sns:Publish"
        Resource = aws_sns_topic.alertes.arn
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:*:*:*"
      },
      {
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      }
    ]
  })
}

# ============================================================
# Lambda — gps_processor
# ============================================================
data "archive_file" "lambda_zip" {
  type        = "zip"
  source_file = "${path.module}/lambda/lambda_handler.py"
  output_path = "${path.module}/lambda/lambda_handler.zip"
}

resource "aws_lambda_function" "gps_processor" {
  function_name    = "${local.prefix}-gps-processor"
  filename         = data.archive_file.lambda_zip.output_path
  source_code_hash = data.archive_file.lambda_zip.output_base64sha256
  role             = aws_iam_role.lambda_exec.arn
  handler          = "lambda_handler.handler"
  runtime          = "python3.11"
  timeout          = 30
  memory_size      = 256

  environment {
    variables = {
      TABLE_GPS             = aws_dynamodb_table.gps_live.name
      TABLE_ALERTS          = aws_dynamodb_table.alertes.name
      SNS_ARN               = aws_sns_topic.alertes.arn
      S3_BUCKET             = aws_s3_bucket.historial.bucket
      DEVIATION_THRESHOLD_M = tostring(var.deviation_threshold_m)
      STOP_THRESHOLD_MIN    = tostring(var.stop_threshold_min)
    }
  }

  tracing_config {
    mode = "Active"
  }
}

# ============================================================
# IAM — rol per a IoT Core (invocar Lambda)
# ============================================================
resource "aws_iam_role" "iot_exec" {
  name = "${local.prefix}-iot-role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "iot.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "iot_lambda_policy" {
  name = "${local.prefix}-iot-lambda-policy"
  role = aws_iam_role.iot_exec.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "lambda:InvokeFunction"
      Resource = aws_lambda_function.gps_processor.arn
    }]
  })
}

resource "aws_lambda_permission" "iot_invoke" {
  statement_id  = "AllowIoTInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.gps_processor.function_name
  principal     = "iot.amazonaws.com"
}

# ============================================================
# IoT Topic Rules
# ============================================================
resource "aws_iot_topic_rule" "gps_rule" {
  name        = "${replace(local.prefix, "-", "_")}_gps_rule"
  enabled     = true
  sql         = "SELECT *, topic(2) AS vehicle_id FROM 'fleettrack/+/gps'"
  sql_version = "2016-03-23"

  lambda {
    function_arn = aws_lambda_function.gps_processor.arn
  }

  error_action {
    s3 {
      bucket_name = aws_s3_bucket.historial.bucket
      key         = "errors/$${topic()}/$${timestamp()}.json"
      role_arn    = aws_iam_role.iot_exec.arn
    }
  }
}

resource "aws_iot_topic_rule" "alertes_rule" {
  name        = "${replace(local.prefix, "-", "_")}_alertes_rule"
  enabled     = true
  sql         = "SELECT * FROM 'fleettrack/alertes'"
  sql_version = "2016-03-23"

  sns {
    message_format = "JSON"
    role_arn       = aws_iam_role.iot_exec.arn
    target_arn     = aws_sns_topic.alertes.arn
  }

  error_action {
    s3 {
      bucket_name = aws_s3_bucket.historial.bucket
      key         = "errors/alertes/$${timestamp()}.json"
      role_arn    = aws_iam_role.iot_exec.arn
    }
  }
}

# ============================================================
# IoT Things — un per vehicle
# ============================================================
resource "aws_iot_thing_type" "vehicle" {
  name = "${local.prefix}-vehicle"
  properties {
    description           = "Vehicle de la flota FleetTrack SecureTransport"
    searchable_attributes = ["vehicle_id", "driver", "route"]
  }
}

resource "aws_iot_thing" "vehicles" {
  for_each   = toset(var.vehicle_ids)
  name       = "${local.prefix}-${each.value}"
  thing_type = aws_iot_thing_type.vehicle.name

  attributes = {
    vehicle_id = each.value
  }
}

# ============================================================
# IoT Policy — privilegi mínim per vehicle
# ============================================================
resource "aws_iot_policy" "vehicle_policy" {
  name = "${local.prefix}-vehicle-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "iot:Connect"
        Resource = "arn:aws:iot:${var.aws_region}:${data.aws_caller_identity.current.account_id}:client/$${iot:ClientId}"
      },
      {
        Effect = "Allow"
        Action = "iot:Publish"
        Resource = [
          "arn:aws:iot:${var.aws_region}:${data.aws_caller_identity.current.account_id}:topic/fleettrack/$${iot:ClientId}/gps",
          "arn:aws:iot:${var.aws_region}:${data.aws_caller_identity.current.account_id}:topic/fleettrack/$${iot:ClientId}/status",
          "arn:aws:iot:${var.aws_region}:${data.aws_caller_identity.current.account_id}:topic/fleettrack/alertes"
        ]
      },
      {
        Effect = "Allow"
        Action = ["iot:Subscribe", "iot:Receive"]
        Resource = [
          "arn:aws:iot:${var.aws_region}:${data.aws_caller_identity.current.account_id}:topicfilter/fleettrack/$${iot:ClientId}/cmd",
          "arn:aws:iot:${var.aws_region}:${data.aws_caller_identity.current.account_id}:topic/fleettrack/$${iot:ClientId}/cmd"
        ]
      }
    ]
  })
}

# ============================================================
# CloudWatch — alarmes, logs i dashboard
# ============================================================
resource "aws_cloudwatch_log_group" "lambda_logs" {
  name              = "/aws/lambda/${aws_lambda_function.gps_processor.function_name}"
  retention_in_days = 30
}

resource "aws_cloudwatch_metric_alarm" "lambda_errors" {
  alarm_name          = "${local.prefix}-lambda-errors"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 1
  metric_name         = "Errors"
  namespace           = "AWS/Lambda"
  period              = 300
  statistic           = "Sum"
  threshold           = 5
  alarm_description   = "Més de 5 errors Lambda en 5 minuts"
  alarm_actions       = [aws_sns_topic.alertes.arn]

  dimensions = {
    FunctionName = aws_lambda_function.gps_processor.function_name
  }
}

resource "aws_cloudwatch_dashboard" "fleettrack" {
  dashboard_name = "${local.prefix}-dashboard"
  dashboard_body = jsonencode({
    widgets = [
      {
        type       = "metric"
        x          = 0; y = 0; width = 12; height = 6
        properties = {
          title   = "Lambda gps_processor — Invocacions i Errors"
          metrics = [
            ["AWS/Lambda", "Invocations", "FunctionName", aws_lambda_function.gps_processor.function_name],
            ["AWS/Lambda", "Errors",      "FunctionName", aws_lambda_function.gps_processor.function_name]
          ]
          period = 60
          stat   = "Sum"
          region = var.aws_region
        }
      },
      {
        type       = "metric"
        x          = 12; y = 0; width = 12; height = 6
        properties = {
          title   = "DynamoDB — Lectures i Escriptures"
          metrics = [
            ["AWS/DynamoDB", "ConsumedReadCapacityUnits",  "TableName", aws_dynamodb_table.gps_live.name],
            ["AWS/DynamoDB", "ConsumedWriteCapacityUnits", "TableName", aws_dynamodb_table.gps_live.name]
          ]
          period = 60
          stat   = "Sum"
          region = var.aws_region
        }
      }
    ]
  })
}
