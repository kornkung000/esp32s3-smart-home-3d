// Browser MQTT over WebSocket Secure (WSS) client wrapper

export class SmartHomeMqttClient {
  constructor({ onStatus, onTelemetry }) {
    this.onStatus = onStatus;
    this.onTelemetry = onTelemetry;
    this.client = null;
    this.brokerUrl = 'wss://broker.emqx.io:8084/mqtt';
    this.topicPrefix = 'esp32s3/smart-home/korn-house-01';
  }

  get telemetryTopic() {
    return `${this.topicPrefix}/telemetry`;
  }

  get commandTopic() {
    return `${this.topicPrefix}/command`;
  }

  connect(brokerUrl, topicPrefix) {
    this.disconnect();

    this.brokerUrl = brokerUrl;
    this.topicPrefix = topicPrefix.replace(/\/+$/, '');

    if (typeof window.mqtt === 'undefined') {
      this.onStatus('err', 'ไม่พบไลบรารี MQTT.js');
      return;
    }

    this.onStatus('waiting', 'กำลังเชื่อมต่อ Broker...');

    const clientId = `web3d-${Math.random().toString(16).slice(2, 10)}`;
    this.client = window.mqtt.connect(this.brokerUrl, {
      clientId,
      clean: true,
      connectTimeout: 8000,
      reconnectPeriod: 4000,
    });

    this.client.on('connect', () => {
      this.client.subscribe(this.telemetryTopic, (err) => {
        if (err) {
          this.onStatus('err', 'Subscribe ล้มเหลว');
        } else {
          this.onStatus('waiting', 'เชื่อม Broker แล้ว (รอ ESP32-S3...)');
        }
      });
    });

    this.client.on('message', (topic, payload) => {
      if (topic !== this.telemetryTopic) return;
      try {
        const data = JSON.parse(payload.toString());
        this.onStatus('live', 'เชื่อมต่อ ESP32-S3 แล้ว');
        this.onTelemetry(data);
      } catch (err) {
        console.warn('Invalid JSON telemetry payload:', err);
      }
    });

    this.client.on('reconnect', () => {
      this.onStatus('waiting', 'กำลังเชื่อมต่อใหม่...');
    });

    this.client.on('error', (err) => {
      console.error('MQTT error:', err);
      this.onStatus('err', 'เชื่อมต่อ MQTT ไม่สำเร็จ');
    });

    this.client.on('close', () => {
      if (this.client) {
        this.onStatus('waiting', 'ขาดการเชื่อมต่อชั่วคราว');
      }
    });
  }

  publishCommand(cmdObj) {
    if (!this.client || !this.client.connected) return false;
    this.client.publish(this.commandTopic, JSON.stringify(cmdObj));
    return true;
  }

  publishTestTelemetry(stateObj) {
    if (!this.client || !this.client.connected) return false;
    this.client.publish(this.telemetryTopic, JSON.stringify(stateObj), { retain: true });
    return true;
  }

  disconnect() {
    if (this.client) {
      const c = this.client;
      this.client = null;
      try {
        c.end(true);
      } catch {
        // Ignore teardown errors
      }
    }
  }
}
