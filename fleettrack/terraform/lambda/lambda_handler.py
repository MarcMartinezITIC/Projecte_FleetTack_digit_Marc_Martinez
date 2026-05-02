import json
import os
import boto3
import time
from decimal import Decimal

dynamodb = boto3.resource('dynamodb')
sns      = boto3.client('sns')
s3       = boto3.client('s3')

TABLE_GPS    = os.environ['TABLE_GPS']
TABLE_ALERTS = os.environ['TABLE_ALERTS']
SNS_ARN      = os.environ['SNS_ARN']
S3_BUCKET    = os.environ['S3_BUCKET']
DEV_THRESH   = float(os.environ.get('DEVIATION_THRESHOLD_M', '500'))
STOP_THRESH  = float(os.environ.get('STOP_THRESHOLD_MIN', '15'))

# Memòria entre invocacions càlides per detectar aturades prolongades
_stop_start = {}

def handler(event, context):
    try:
        vehicle_id  = event.get('vehicle_id', 'UNKNOWN')
        lat         = float(event.get('lat', 0))
        lon         = float(event.get('lon', 0))
        speed_kmh   = float(event.get('speed_kmh', 0))
        temp_c      = float(event.get('temp_c', 20))
        deviation_m = float(event.get('deviation_m', 0))
        ts          = int(event.get('ts', int(time.time())))

        _save_gps(vehicle_id, lat, lon, speed_kmh, temp_c, deviation_m, ts)
        _archive_s3(vehicle_id, event, ts)
        _check_anomalies(vehicle_id, lat, lon, speed_kmh, temp_c, deviation_m, ts)

        return {'statusCode': 200, 'vehicle_id': vehicle_id}

    except Exception as e:
        print(f'[ERROR] {e}')
        raise

def _save_gps(vehicle_id, lat, lon, speed, temp, deviation, ts):
    try:
        table = dynamodb.Table(TABLE_GPS)
        expires_at = ts + 30 * 24 * 3600  # TTL 30 dies
        table.put_item(Item={
            'vehicle_id':   vehicle_id,
            'ts':           Decimal(str(ts)),
            'lat':          Decimal(str(round(lat, 6))),
            'lon':          Decimal(str(round(lon, 6))),
            'speed_kmh':    Decimal(str(round(speed, 1))),
            'temp_c':       Decimal(str(round(temp, 1))),
            'deviation_m':  Decimal(str(round(deviation))),
            'expires_at':   Decimal(str(expires_at)),
        })
    except Exception as e:
        print(f'[DynamoDB GPS] Error: {e}')
        raise

def _archive_s3(vehicle_id, event, ts):
    try:
        hour_key = time.strftime('%Y/%m/%d/%H', time.gmtime(ts))
        key = f'gps-raw/{vehicle_id}/{hour_key}.json'
        body = json.dumps(event)
        s3.put_object(Bucket=S3_BUCKET, Key=key, Body=body, ContentType='application/json')
    except Exception as e:
        print(f'[S3] Error arxivant: {e}')

def _check_anomalies(vehicle_id, lat, lon, speed, temp, deviation, ts):
    # Aturada prolongada
    if speed < 3.0:
        if vehicle_id not in _stop_start:
            _stop_start[vehicle_id] = ts
        elif (ts - _stop_start[vehicle_id]) / 60 > STOP_THRESH:
            publish_alert(vehicle_id, 'LONG_STOP',
                          f'Vehicle aturat més de {STOP_THRESH} minuts', lat, lon)
            _stop_start[vehicle_id] = ts  # Reiniciar per no repetir
    else:
        _stop_start.pop(vehicle_id, None)

    # Desviació de ruta
    if deviation > DEV_THRESH:
        publish_alert(vehicle_id, 'DEVIATION',
                      f'Desviació de {round(deviation)} m (llindar: {DEV_THRESH} m)', lat, lon)

    # Temperatura fora de rang operatiu
    if temp < -5.0 or temp > 30.0:
        publish_alert(vehicle_id, 'TEMP_ALARM',
                      f'Temperatura fora de rang: {temp}°C', lat, lon)

def publish_alert(vehicle_id, alert_type, msg, lat, lon):
    ts = int(time.time())
    try:
        # Guardar alerta a DynamoDB
        table = dynamodb.Table(TABLE_ALERTS)
        expires_at = ts + 90 * 24 * 3600  # TTL 90 dies
        table.put_item(Item={
            'vehicle_id':  vehicle_id,
            'ts':          Decimal(str(ts)),
            'type':        alert_type,
            'msg':         msg,
            'lat':         Decimal(str(round(lat, 6))),
            'lon':         Decimal(str(round(lon, 6))),
            'expires_at':  Decimal(str(expires_at)),
        })

        # Publicar notificació via SNS
        sns.publish(
            TopicArn=SNS_ARN,
            Subject=f'[FleetTrack] {alert_type} — {vehicle_id}',
            Message=json.dumps({
                'vehicle_id': vehicle_id,
                'type':       alert_type,
                'msg':        msg,
                'lat':        lat,
                'lon':        lon,
                'ts':         ts,
            }, ensure_ascii=False),
        )
        print(f'[ALERT] {alert_type} vehicle={vehicle_id}: {msg}')

    except Exception as e:
        print(f'[ALERT ERROR] {e}')
