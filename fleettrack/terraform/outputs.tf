output "iot_endpoint" {
  description = "Endpoint AWS IoT Core (obtenir manualment)"
  value       = "Executar: aws iot describe-endpoint --endpoint-type iot:Data-ATS --region ${var.aws_region}"
}

output "dynamodb_table_gps" {
  description = "Nom de la taula DynamoDB de lectures GPS"
  value       = aws_dynamodb_table.gps_live.name
}

output "s3_historial_bucket" {
  description = "Nom del bucket S3 d'historial GPS"
  value       = aws_s3_bucket.historial.bucket
}

output "sns_topic_arn" {
  description = "ARN del topic SNS d'alertes"
  value       = aws_sns_topic.alertes.arn
}

output "lambda_function_name" {
  description = "Nom de la funció Lambda processadora de GPS"
  value       = aws_lambda_function.gps_processor.function_name
}

output "cloudwatch_dashboard_url" {
  description = "URL del dashboard de CloudWatch"
  value       = "https://${var.aws_region}.console.aws.amazon.com/cloudwatch/home?region=${var.aws_region}#dashboards:name=${local.prefix}-dashboard"
}
