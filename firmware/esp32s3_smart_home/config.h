#pragma once

// ============================================================================
// ESP32-S3 Smart Home Configuration
// ============================================================================
// IMPORTANT PIN NOTE FOR ESP32-S3:
// Original GPIO 32 / 34 / 35 are NOT safe/available as ADC inputs on ESP32-S3
// (GPIO 26-32 connect to SPI Flash; GPIO 33-37 connect to Octal PSRAM on
// N8R8/N16R8 boards, and GPIOs 32-35 have no ADC hardware on ESP32-S3).
// Below are the verified, Wi-Fi-safe ESP32-S3 pins:
//   - MQ-2 Gas Sensor (AO) : GPIO 4  (ADC1_CH3 - safe with Wi-Fi)
//   - LDR Light Sensor (AO): GPIO 5  (ADC1_CH4 - safe with Wi-Fi)
//   - DHT11 Temp/Humidity  : GPIO 15 (Safe bidirectional digital I/O)
//   - Window Servo (PWM)   : GPIO 18 (Safe LEDC PWM output, kept as requested)
//   - Exterior/Room LED    : GPIO 17 (Safe digital output)
// ============================================================================

// --- Wi-Fi Credentials (Update these for your network) ---
#define WIFI_SSID "YOUR_WIFI_SSID"
#define WIFI_PASSWORD "YOUR_WIFI_PASSWORD"

// --- MQTT Configuration (Must match the 3D Web Dashboard settings) ---
#define MQTT_BROKER "broker.emqx.io"
#define MQTT_USE_TLS 0 // 0 = TCP port 1883 (recommended), 1 = TLS port 8883
#if MQTT_USE_TLS
  #define MQTT_PORT 8883
#else
  #define MQTT_PORT 1883
#endif

// Change this Topic Prefix to something unique to your house, and enter the
// exact same Topic Prefix in the GitHub Pages 3D Dashboard Settings!
#define MQTT_TOPIC_PREFIX "esp32s3/smart-home/korn-house-01"
#define DEVICE_ID "esp32s3-smart-home-01"

// --- GPIO Pin Mapping (ESP32-S3 Safe Pins) ---
#define MQ2_PIN 4    // Analog input (ADC1_CH3) - use voltage divider if MQ2 AO > 3.3V
#define LDR_PIN 5    // Analog input (ADC1_CH4)
#define DHT_PIN 15   // Digital I/O for DHT11 DATA pin
#define LED_PIN 17   // Digital output for LED (220-330 ohm resistor in series)
#define SERVO_PIN 18 // PWM output for Window Servo (power servo from 5V, share GND)

// --- Sensor Calibration ---
// MQ-2 Calibration (in millivolts at GPIO 4, 0..3300 mV)
// Tip: If powering MQ-2 with 5V, add a 10k + 20k voltage divider on AO -> GPIO 4.
#define MQ2_CLEAN_AIR_MV 400.0f
#define MQ2_MAX_GAS_MV 3000.0f

// LDR Polarity & Calibration (in millivolts at GPIO 5, 0..3300 mV)
// Set true  if voltage INCREASES when bright (e.g., 3.3V -> LDR -> GPIO5 -> 10k -> GND)
// Set false if voltage DECREASES when bright (common on 3/4-pin LM393 LDR AO modules)
#define LDR_BRIGHT_IS_HIGH false
#define LDR_MIN_MV 150.0f
#define LDR_MAX_MV 3150.0f

// LED Logic Polarity
#define LED_ACTIVE_HIGH true

// --- Automation Thresholds (Defaults, can also be updated live from Web UI) ---
#define DEFAULT_HUMIDITY_CLOSE_PCT 80.0f // Close window if humidity > 80%
#define DEFAULT_GAS_CLOSE_PCT 50.0f      // Close window if gas > 50%
#define DEFAULT_TEMP_OPEN_MAX_C 35.0f    // Open window only when temp <= 35 C (and hum/gas safe)
#define DEFAULT_LDR_DARK_PCT 45.0f       // LED ON when light < 45%, LED OFF when light >= 45%

// --- Servo Angles & Timing ---
#define SERVO_CLOSED_ANGLE 0
#define SERVO_OPEN_ANGLE 90
#define SERVO_MIN_PULSE_US 500
#define SERVO_MAX_PULSE_US 2400
#define SERVO_STEP_INTERVAL_MS 15
#define SENSOR_READ_INTERVAL_MS 2000
#define MQTT_PUBLISH_INTERVAL_MS 2000
