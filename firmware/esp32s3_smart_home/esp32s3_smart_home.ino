#include <Arduino.h>
#include <WiFi.h>
#if MQTT_USE_TLS
  #include <WiFiClientSecure.h>
#endif
#include <PubSubClient.h>
#include <DHT.h>
#include "config.h"

// ============================================================================
// ESP32-S3 Smart Home Automation + Real-time MQTT 3D Web Telemetry
// ============================================================================
// Window Control (Servo on GPIO 18):
//   - CLOSE if Humidity > 80% OR Gas > 50%
//   - OPEN  if Humidity <= 80% AND Gas <= 50% AND Temp <= 35C
//   - Supports live Auto / Manual Open / Manual Close override from Web UI
//
// Lighting Control (LDR on GPIO 5 -> LED on GPIO 17):
//   - Dark outside (Light < threshold)  -> LED ON
//   - Bright outside (Light >= threshold) -> LED OFF
//   - Supports live Auto / Manual On / Manual Off override from Web UI
// ============================================================================

#define SERVO_PWM_FREQ 50
#define SERVO_PWM_RES 14
#define SERVO_LEDC_CHANNEL 0
#define SERVO_LEDC_MAX_DUTY ((1 << SERVO_PWM_RES) - 1)

DHT dht(DHT_PIN, DHT11);

#if MQTT_USE_TLS
  WiFiClientSecure networkClient;
#else
  WiFiClient networkClient;
#endif
PubSubClient mqttClient(networkClient);

String telemetryTopic;
String commandTopic;

// Runtime thresholds (adjustable over MQTT from the 3D Web Dashboard)
float humMaxThreshold = DEFAULT_HUMIDITY_CLOSE_PCT;
float gasMaxThreshold = DEFAULT_GAS_CLOSE_PCT;
float tempMaxThreshold = DEFAULT_TEMP_OPEN_MAX_C;
float ldrDarkThreshold = DEFAULT_LDR_DARK_PCT;
bool invertLdr = !LDR_BRIGHT_IS_HIGH;

// Control modes: "auto", "open"/"close" for window, "on"/"off" for LED
String windowMode = "auto";
String ledMode = "auto";

// Sensor & actuator state
float currentTempC = 27.0f;
float currentHumidity = 55.0f;
float currentGasPct = 10.0f;
float currentLightPct = 70.0f;
bool dhtValid = false;

bool isDarkOutside = false;
bool windowIsOpen = true;
bool ledIsOn = false;
String windowReason = "INIT_OPEN";

int currentServoAngle = SERVO_OPEN_ANGLE;
int targetServoAngle = SERVO_OPEN_ANGLE;

unsigned long lastSensorReadMs = 0;
unsigned long lastServoStepMs = 0;
unsigned long lastMqttAttemptMs = 0;
unsigned long lastPublishMs = 0;

// ----------------------------------------------------------------------------
// Servo Helper (Compatible with both Arduino-ESP32 Core 2.x and 3.x)
// ----------------------------------------------------------------------------
void writeServoAngle(int angleDeg) {
  int clamped = constrain(angleDeg, 0, 180);
  float pulseUs = SERVO_MIN_PULSE_US +
                  (clamped / 180.0f) * (SERVO_MAX_PULSE_US - SERVO_MIN_PULSE_US);
  uint32_t duty = (uint32_t)((pulseUs / 20000.0f) * SERVO_LEDC_MAX_DUTY);

  #if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
    ledcWrite(SERVO_PIN, duty);
  #else
    ledcWrite(SERVO_LEDC_CHANNEL, duty);
  #endif
}

void initServo() {
  #if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
    ledcAttach(SERVO_PIN, SERVO_PWM_FREQ, SERVO_PWM_RES);
  #else
    ledcSetup(SERVO_LEDC_CHANNEL, SERVO_PWM_FREQ, SERVO_PWM_RES);
    ledcAttachPin(SERVO_PIN, SERVO_LEDC_CHANNEL);
  #endif
  writeServoAngle(currentServoAngle);
}

void updateServoSmooth() {
  if (currentServoAngle == targetServoAngle) {
    return;
  }
  unsigned long now = millis();
  if (now - lastServoStepMs < SERVO_STEP_INTERVAL_MS) {
    return;
  }
  lastServoStepMs = now;

  if (currentServoAngle < targetServoAngle) {
    currentServoAngle++;
  } else {
    currentServoAngle--;
  }
  writeServoAngle(currentServoAngle);
}

// ----------------------------------------------------------------------------
// Analog & Sensor Reading Helpers
// ----------------------------------------------------------------------------
float readPinMilliVoltsAvg(uint8_t pin, uint8_t samples = 16) {
  uint32_t sum = 0;
  for (uint8_t i = 0; i < samples; i++) {
    sum += analogReadMilliVolts(pin);
    delayMicroseconds(250);
  }
  return (float)sum / (float)samples;
}

float mapFloatClamped(float val, float inMin, float inMax, float outMin, float outMax) {
  if (inMax == inMin) {
    return outMin;
  }
  float ratio = (val - inMin) / (inMax - inMin);
  if (ratio < 0.0f) ratio = 0.0f;
  if (ratio > 1.0f) ratio = 1.0f;
  return outMin + ratio * (outMax - outMin);
}

void readSensors() {
  // 1. DHT11 Temperature & Humidity
  float h = dht.readHumidity();
  float t = dht.readTemperature();
  if (!isnan(h) && !isnan(t)) {
    currentHumidity = h;
    currentTempC = t;
    dhtValid = true;
  } else {
    Serial.println("[DHT11] Warning: failed to read sample, keeping previous reading.");
  }

  // 2. MQ-2 Gas Sensor (%)
  float mq2Mv = readPinMilliVoltsAvg(MQ2_PIN);
  currentGasPct = mapFloatClamped(mq2Mv, MQ2_CLEAN_AIR_MV, MQ2_MAX_GAS_MV, 0.0f, 100.0f);

  // 3. LDR Light Sensor (% brightness: 0 = pitch dark, 100 = bright light)
  float ldrMv = readPinMilliVoltsAvg(LDR_PIN);
  float rawPct = mapFloatClamped(ldrMv, LDR_MIN_MV, LDR_MAX_MV, 0.0f, 100.0f);
  currentLightPct = invertLdr ? (100.0f - rawPct) : rawPct;
}

// ----------------------------------------------------------------------------
// Automation Logic
// ----------------------------------------------------------------------------
void setLedOutput(bool turnOn) {
  ledIsOn = turnOn;
  digitalWrite(LED_PIN, (turnOn == LED_ACTIVE_HIGH) ? HIGH : LOW);
}

void applyAutomationLogic() {
  // --- 1. Window Servo Logic (GPIO 18) ---
  if (windowMode == "open") {
    windowIsOpen = true;
    windowReason = "MANUAL_OPEN";
  } else if (windowMode == "close") {
    windowIsOpen = false;
    windowReason = "MANUAL_CLOSE";
  } else {
    bool highHumidity = dhtValid && (currentHumidity > humMaxThreshold);
    bool highGas = (currentGasPct > gasMaxThreshold);
    bool tempWithinOpenLimit = (!dhtValid) || (currentTempC <= tempMaxThreshold);

    if (highHumidity || highGas) {
      windowIsOpen = false;
      if (highHumidity && highGas) {
        windowReason = "HUMIDITY_AND_GAS_HIGH";
      } else if (highGas) {
        windowReason = "GAS_HIGH";
      } else {
        windowReason = "HUMIDITY_HIGH";
      }
    } else if ((!dhtValid || currentHumidity <= humMaxThreshold) &&
               currentGasPct <= gasMaxThreshold &&
               tempWithinOpenLimit) {
      windowIsOpen = true;
      windowReason = "SAFE_OPEN";
    } else {
      // Humidity and gas are safe, but temperature is above open threshold -> hold state
      windowReason = "TEMP_ABOVE_LIMIT_HOLD";
    }
  }

  targetServoAngle = windowIsOpen ? SERVO_OPEN_ANGLE : SERVO_CLOSED_ANGLE;

  // --- 2. LDR & LED Lighting Logic (GPIO 5 -> GPIO 17) ---
  isDarkOutside = (currentLightPct < ldrDarkThreshold);

  if (ledMode == "on") {
    setLedOutput(true);
  } else if (ledMode == "off") {
    setLedOutput(false);
  } else {
    // Auto mode: bright -> LED OFF, dark -> LED ON
    setLedOutput(isDarkOutside);
  }
}

// ----------------------------------------------------------------------------
// Lightweight Flat-JSON Parsing Helpers (No external ArduinoJson version bugs)
// ----------------------------------------------------------------------------
bool extractJsonString(const String& json, const char* key, String& outValue) {
  String pattern = String("\"") + key + "\"";
  int keyIdx = json.indexOf(pattern);
  if (keyIdx < 0) return false;

  int colonIdx = json.indexOf(':', keyIdx + pattern.length());
  if (colonIdx < 0) return false;

  int firstQuote = json.indexOf('"', colonIdx + 1);
  if (firstQuote < 0) return false;

  int secondQuote = json.indexOf('"', firstQuote + 1);
  if (secondQuote < 0) return false;

  outValue = json.substring(firstQuote + 1, secondQuote);
  return true;
}

bool extractJsonFloat(const String& json, const char* key, float& outValue) {
  String pattern = String("\"") + key + "\"";
  int keyIdx = json.indexOf(pattern);
  if (keyIdx < 0) return false;

  int colonIdx = json.indexOf(':', keyIdx + pattern.length());
  if (colonIdx < 0) return false;

  int start = colonIdx + 1;
  while (start < (int)json.length() && (json[start] == ' ' || json[start] == '\t')) {
    start++;
  }
  int end = start;
  while (end < (int)json.length() &&
         (isDigit(json[end]) || json[end] == '.' || json[end] == '-')) {
    end++;
  }
  if (end <= start) return false;

  outValue = json.substring(start, end).toFloat();
  return true;
}

bool extractJsonBool(const String& json, const char* key, bool& outValue) {
  String pattern = String("\"") + key + "\"";
  int keyIdx = json.indexOf(pattern);
  if (keyIdx < 0) return false;

  int colonIdx = json.indexOf(':', keyIdx + pattern.length());
  if (colonIdx < 0) return false;

  String tail = json.substring(colonIdx + 1);
  tail.trim();
  if (tail.startsWith("true")) {
    outValue = true;
    return true;
  }
  if (tail.startsWith("false")) {
    outValue = false;
    return true;
  }
  return false;
}

// ----------------------------------------------------------------------------
// MQTT Networking & Telemetry
// ----------------------------------------------------------------------------
void publishTelemetry() {
  if (!mqttClient.connected()) {
    return;
  }

  char payload[512];
  snprintf(
    payload,
    sizeof(payload),
    "{\"device\":\"%s\",\"temp\":%.1f,\"humidity\":%.1f,\"gas\":%.1f,"
    "\"light\":%.1f,\"isDark\":%s,\"windowOpen\":%s,\"servoAngle\":%d,"
    "\"ledOn\":%s,\"windowMode\":\"%s\",\"ledMode\":\"%s\","
    "\"reason\":\"%s\",\"humMax\":%.1f,\"gasMax\":%.1f,\"tempMax\":%.1f,"
    "\"ldrMin\":%.1f,\"invertLdr\":%s,\"rssi\":%d,\"uptime\":%lu}",
    DEVICE_ID,
    currentTempC,
    currentHumidity,
    currentGasPct,
    currentLightPct,
    isDarkOutside ? "true" : "false",
    windowIsOpen ? "true" : "false",
    targetServoAngle,
    ledIsOn ? "true" : "false",
    windowMode.c_str(),
    ledMode.c_str(),
    windowReason.c_str(),
    humMaxThreshold,
    gasMaxThreshold,
    tempMaxThreshold,
    ldrDarkThreshold,
    invertLdr ? "true" : "false",
    WiFi.RSSI(),
    millis() / 1000UL
  );

  // Retain last state so the 3D Web Dashboard displays latest values immediately on load
  mqttClient.publish(telemetryTopic.c_str(), payload, true);
}

void onMqttMessage(char* topic, byte* payload, unsigned int length) {
  String msg;
  msg.reserve(length + 1);
  for (unsigned int i = 0; i < length; i++) {
    msg += (char)payload[i];
  }
  Serial.print("[MQTT] Command received: ");
  Serial.println(msg);

  String strVal;
  float numVal;
  bool boolVal;

  if (extractJsonString(msg, "windowMode", strVal)) {
    if (strVal == "auto" || strVal == "open" || strVal == "close") {
      windowMode = strVal;
    }
  }
  if (extractJsonString(msg, "ledMode", strVal)) {
    if (strVal == "auto" || strVal == "on" || strVal == "off") {
      ledMode = strVal;
    }
  }
  if (extractJsonFloat(msg, "humMax", numVal)) {
    humMaxThreshold = constrain(numVal, 10.0f, 99.0f);
  }
  if (extractJsonFloat(msg, "gasMax", numVal)) {
    gasMaxThreshold = constrain(numVal, 5.0f, 95.0f);
  }
  if (extractJsonFloat(msg, "tempMax", numVal)) {
    tempMaxThreshold = constrain(numVal, 15.0f, 60.0f);
  }
  if (extractJsonFloat(msg, "ldrMin", numVal)) {
    ldrDarkThreshold = constrain(numVal, 5.0f, 95.0f);
  }
  if (extractJsonBool(msg, "invertLdr", boolVal)) {
    invertLdr = boolVal;
  }

  applyAutomationLogic();
  publishTelemetry();
}

void ensureWifiConnected() {
  if (WiFi.status() == WL_CONNECTED) {
    return;
  }
  static bool wifiAttempted = false;
  static unsigned long lastWifiRetry = 0;
  unsigned long now = millis();
  if (wifiAttempted && (now - lastWifiRetry < 10000)) {
    return;
  }
  wifiAttempted = true;
  lastWifiRetry = now;

  Serial.print("[WiFi] Connecting to ");
  Serial.println(WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

void ensureMqttConnected() {
  if (WiFi.status() != WL_CONNECTED) {
    return;
  }
  if (mqttClient.connected()) {
    return;
  }

  static bool mqttAttempted = false;
  unsigned long now = millis();
  if (mqttAttempted && (now - lastMqttAttemptMs < 5000)) {
    return;
  }
  mqttAttempted = true;
  lastMqttAttemptMs = now;

  String clientId = String(DEVICE_ID) + "-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  Serial.print("[MQTT] Connecting to ");
  Serial.print(MQTT_BROKER);
  Serial.print(":");
  Serial.println(MQTT_PORT);

  if (mqttClient.connect(clientId.c_str())) {
    Serial.println("[MQTT] Connected!");
    mqttClient.subscribe(commandTopic.c_str());
    publishTelemetry();
  } else {
    Serial.print("[MQTT] Connect failed, rc=");
    Serial.println(mqttClient.state());
  }
}

void printSerialStatus() {
  Serial.printf(
    "[Sensors] Temp=%.1fC | Hum=%.1f%% | Gas=%.1f%% | Light=%.1f%% (%s) | "
    "Window=%s (%d deg, %s) | LED=%s\n",
    currentTempC,
    currentHumidity,
    currentGasPct,
    currentLightPct,
    isDarkOutside ? "DARK" : "BRIGHT",
    windowIsOpen ? "OPEN" : "CLOSED",
    targetServoAngle,
    windowReason.c_str(),
    ledIsOn ? "ON" : "OFF"
  );
}

// ----------------------------------------------------------------------------
// Setup & Main Loop
// ----------------------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  delay(300);
  Serial.println("\n=== ESP32-S3 Smart Home Starting ===");

  pinMode(LED_PIN, OUTPUT);
  setLedOutput(false);

  analogReadResolution(12);
  analogSetPinAttenuation(MQ2_PIN, ADC_11db);
  analogSetPinAttenuation(LDR_PIN, ADC_11db);

  dht.begin();
  initServo();

  telemetryTopic = String(MQTT_TOPIC_PREFIX) + "/telemetry";
  commandTopic = String(MQTT_TOPIC_PREFIX) + "/command";

  #if MQTT_USE_TLS
    networkClient.setInsecure();
  #endif
  mqttClient.setServer(MQTT_BROKER, MQTT_PORT);
  mqttClient.setBufferSize(512);
  mqttClient.setCallback(onMqttMessage);

  ensureWifiConnected();
}

void loop() {
  ensureWifiConnected();
  ensureMqttConnected();
  if (mqttClient.connected()) {
    mqttClient.loop();
  }

  unsigned long now = millis();
  if (now - lastSensorReadMs >= SENSOR_READ_INTERVAL_MS) {
    lastSensorReadMs = now;
    readSensors();
    applyAutomationLogic();
    printSerialStatus();
  }

  updateServoSmooth();

  if (now - lastPublishMs >= MQTT_PUBLISH_INTERVAL_MS) {
    lastPublishMs = now;
    publishTelemetry();
  }
}
