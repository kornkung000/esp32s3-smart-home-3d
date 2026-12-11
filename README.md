# ESP32-S3 Smart Home 3D (Arduino + GitHub Pages)

🌐 **Live 3D Dashboard (GitHub Pages):** https://kornkung000.github.io/esp32s3-smart-home-3d/

โปรเจกต์บ้านอัจฉริยะบน **ESP32-S3** ควบคุมหน้าต่างด้วย **Servo Motor** ตามค่าความชื้น/อุณหภูมิ (**DHT11**) และแก๊ส/ควัน (**MQ-2**) พร้อมระบบไฟส่องสว่างอัตโนมัติตามแสงภายนอก (**LDR → LED**) และแสดงผล **โมเดลบ้าน 3 มิติ (Three.js)** แบบ Real-time ผ่าน **MQTT over WebSocket (WSS)** บน GitHub Pages

---

## 1. ผังการต่อสาย (ESP32-S3 Pin Mapping)

> **เหตุผลที่ปรับขาจาก `32 / 34 / 35` เดิม:**
> บนบอร์ด **ESP32-S3** ขา `GPIO 26–32` ถูกใช้งานภายในกับ SPI Flash และ `GPIO 33–37` ถูกใช้งานภายในกับ Octal PSRAM (เช่นรุ่น N8R8 / N16R8) อีกทั้งไม่มี ADC สำหรับอ่านค่า Analog (บน ESP32-S3 พอร์ต **ADC1 ที่ใช้ร่วมกับ Wi-Fi ได้อย่างปลอดภัยคือ `GPIO 1–10`**) ส่วน `GPIO 34` บน ESP32 รุ่นเก่าก็เป็น Input-only ไม่สามารถใช้ส่งสัญญาณเริ่มของ DHT11 ได้
> จึงปรับมาใช้พอร์ตที่ปลอดภัย 100% และยังคง **Servo ไว้ที่ `GPIO 18`** ตามที่กำหนด:

| อุปกรณ์ | ขาเดิม | ขาที่ใช้จริงบน ESP32-S3 | ประเภทสัญญาณ | หมายเหตุการต่อสาย |
| :--- | :---: | :---: | :--- | :--- |
| **MQ-2 Gas Sensor (`AO`)** | ~~32~~ | **`GPIO 4`** | Analog (`ADC1_CH3`) | ใช้ตัวต้านทานแบ่งแรงดัน `10kΩ + 20kΩ` ลดจาก `5V → 3.3V` ก่อนเข้า GPIO 4 |
| **LDR Light Sensor (`AO`)** | ~~35~~ | **`GPIO 5`** | Analog (`ADC1_CH4`) | ต่อไฟเลี้ยง `3.3V` ที่โมดูล LDR (ปรับโพลาริตีได้ใน `config.h`) |
| **DHT11 Temp & Humidity (`DATA`)** | ~~34~~ | **`GPIO 15`** | Digital 1-Wire | ต่อ `VCC 3.3V`, `DATA → GPIO 15`, `GND` (มี R pull-up 10kΩ บนโมดูล) |
| **Servo Motor (หน้าต่าง)** | **18** | **`GPIO 18`** | PWM (50Hz LEDC) | สายสัญญาณเข้า `GPIO 18`, ไฟแดงเข้า **`5V / VBUS`** (ห้ามใช้ 3.3V) และต่อ `GND` ร่วมกัน |
| **LED ไฟส่องสว่าง** | - | **`GPIO 17`** | Digital Output | ต่อ R `220Ω–330Ω` อนุกรมกับขาบวก LED (`+`) และขาลบลง `GND` |

### วงจรแบ่งแรงดันสำหรับ MQ-2 (`5V → 3.3V`)

```text
MQ-2 (AO 0–5V) ──[ 10kΩ ]──┬──▶ ESP32-S3 GPIO 4 (สูงสุด ~3.3V)
                           │
                       [ 20kΩ ]
                           │
                          GND
```

---

## 2. หลักการทำงานของระบบ

1. **ควบคุมหน้าต่าง (`Servo GPIO 18`)**:
   - **ปิดหน้าต่าง (`0°`)**: เมื่อ `ความชื้น > 80%` **หรือ** `ค่าแก๊ส > 50%`
   - **เปิดหน้าต่าง (`90°`)**: เมื่อ `ความชื้น ≤ 80%` **และ** `ค่าแก๊ส ≤ 50%` **และ** `อุณหภูมิ ≤ 35°C`
2. **ควบคุมไฟบ้าน (`LDR GPIO 5 → LED GPIO 17`)**:
   - **สว่าง (`Light ≥ 45%`)**: **ปิดไฟ LED** (ไฟไม่ต้องเปิด)
   - **มืด (`Light < 45%`)**: **เปิดไฟ LED ติดอัตโนมัติ**
3. **แสดงผล 3D บนเว็บแบบ Real-time**:
   - ESP32-S3 ส่งข้อมูล JSON ผ่าน MQTT (`broker.emqx.io:1883`) ไปยังเว็บ 3D บน GitHub Pages (`wss://broker.emqx.io:8084/mqtt`)
   - รองรับการสั่ง **เปิด/ปิดหน้าต่าง**, **เปิด/ปิดไฟ LED**, และ **ปรับค่า Threshold** จากหน้าเว็บ 3D กลับไปที่ ESP32-S3 ได้ทันที
   - มี **โหมดจำลอง (Simulator)** บนหน้าเว็บสำหรับทดสอบบ้าน 3D ได้ทันทีแม้ยังไม่ได้ต่อบอร์ดจริง

---

## 3. วิธีอัปโหลดโค้ดลง ESP32-S3 (Arduino IDE)

1. ติดตั้งบอร์ด **esp32 by Espressif Systems** ใน Boards Manager และเลือกบอร์ด **ESP32S3 Dev Module**
2. ติดตั้งไลบรารีผ่าน Library Manager แค่ 2 ตัว (Servo ใช้ LEDC ในตัว รองรับทั้ง Core 2.x และ 3.x โดยไม่ต้องลง `ESP32Servo` เพิ่ม):
   - `DHT sensor library` by Adafruit (กด Install all พร้อม `Adafruit Unified Sensor`)
   - `PubSubClient` by Nick O'Leary
3. เปิดไฟล์ [`firmware/esp32s3_smart_home/esp32s3_smart_home.ino`](firmware/esp32s3_smart_home/esp32s3_smart_home.ino)
4. แก้ไข `WIFI_SSID`, `WIFI_PASSWORD`, และตั้งค่า `MQTT_TOPIC_PREFIX` ใน [`firmware/esp32s3_smart_home/config.h`](firmware/esp32s3_smart_home/config.h) ให้ตรงกับหน้าเว็บ 3D
5. กด **Upload** และเปิด Serial Monitor (`115200 baud`)

---

## 4. โครงสร้างโปรเจกต์

- `firmware/esp32s3_smart_home/` — โค้ด Arduino สำหรับ ESP32-S3 (`esp32s3_smart_home.ino`, `config.h`)
- `firmware/platformio.ini` — ไฟล์เสริมสำหรับผู้ใช้งาน PlatformIO
- `docs/` — หน้าเว็บ Dashboard บ้าน 3 มิติ (Three.js + MQTT.js) สำหรับ GitHub Pages
