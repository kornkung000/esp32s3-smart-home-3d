import { SmartHome3D } from './house3d.js';
import { SmartHomeMqttClient } from './mqttClient.js';

const STORAGE_KEY = 'esp32s3-smart-home-settings-v1';

const DEFAULT_SETTINGS = {
  brokerUrl: 'wss://broker.emqx.io:8084/mqtt',
  topicPrefix: 'esp32s3/smart-home/korn-house-01',
};

const PRESETS = {
  normal: { temp: 28, humidity: 58, gas: 12, light: 75 },
  humid: { temp: 26, humidity: 88, gas: 14, light: 55 },
  gas: { temp: 31, humidity: 55, gas: 68, light: 70 },
  night: { temp: 25, humidity: 64, gas: 10, light: 15 },
  day: { temp: 30, humidity: 50, gas: 8, light: 90 },
};

const REASON_LABELS = {
  SAFE_OPEN: 'ความชื้น, แก๊ส และอุณหภูมิอยู่ในเกณฑ์ปลอดภัย — เปิดหน้าต่าง',
  HUMIDITY_HIGH: 'ความชื้นสูงเกินเกณฑ์ — Servo ขา 18 สั่งปิดหน้าต่าง',
  GAS_HIGH: 'ตรวจพบค่าแก๊สเกินเกณฑ์! — Servo ขา 18 สั่งปิดหน้าต่าง',
  HUMIDITY_AND_GAS_HIGH: 'ความชื้นและแก๊สสูงเกินเกณฑ์! — สั่งปิดหน้าต่างฉุกเฉิน',
  TEMP_ABOVE_LIMIT_HOLD: 'ความชื้น/แก๊สปกติ แต่อุณหภูมิเกินเกณฑ์เปิด — คงสถานะหน้าต่างเดิม',
  MANUAL_OPEN: 'สั่งเปิดหน้าต่างด้วยตนเอง (Manual Override)',
  MANUAL_CLOSE: 'สั่งปิดหน้าต่างด้วยตนเอง (Manual Override)',
};

function loadSettings() {
  const params = new URLSearchParams(window.location.search);
  let saved = { ...DEFAULT_SETTINGS };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) saved = { ...saved, ...JSON.parse(raw) };
  } catch {
    // Ignore storage parse failure
  }
  if (params.get('topic')) saved.topicPrefix = params.get('topic');
  if (params.get('broker')) saved.brokerUrl = params.get('broker');
  return saved;
}

function saveSettings(settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage write failure
  }
}

// --- Application State ---
const settings = loadSettings();

const appState = {
  mode: 'sim', // 'sim' | 'live'
  temp: 28.0,
  humidity: 58.0,
  gas: 12.0,
  light: 75.0,
  humMax: 80.0,
  gasMax: 50.0,
  tempMax: 35.0,
  ldrMin: 45.0,
  windowMode: 'auto',
  ledMode: 'auto',
  windowOpen: true,
  servoAngle: 90,
  ledOn: false,
  isDark: false,
  reason: 'SAFE_OPEN',
  history: [],
};

// --- DOM References ---
const $ = (id) => document.getElementById(id);

const labelEls = {
  window: document.querySelector('.pin-tag[data-pin="window"]'),
  dht: document.querySelector('.pin-tag[data-pin="dht"]'),
  mq2: document.querySelector('.pin-tag[data-pin="mq2"]'),
  ldr: document.querySelector('.pin-tag[data-pin="ldr"]'),
  led: document.querySelector('.pin-tag[data-pin="led"]'),
};

const house3d = new SmartHome3D($('canvasHost'), labelEls);

const mqttClient = new SmartHomeMqttClient({
  onStatus: (kind, text) => {
    if (appState.mode !== 'live') return;
    setConnPill(kind, text);
  },
  onTelemetry: (data) => {
    if (appState.mode !== 'live') return;
    applyLiveTelemetry(data);
  },
});

function setConnPill(kind, text) {
  const pill = $('connPill');
  pill.className = `conn-pill ${kind}`;
  $('connText').textContent = text;
}

function evaluateSimulationLogic() {
  const highHum = appState.humidity > appState.humMax;
  const highGas = appState.gas > appState.gasMax;
  const tempOk = appState.temp <= appState.tempMax;

  if (appState.windowMode === 'open') {
    appState.windowOpen = true;
    appState.reason = 'MANUAL_OPEN';
  } else if (appState.windowMode === 'close') {
    appState.windowOpen = false;
    appState.reason = 'MANUAL_CLOSE';
  } else if (highHum || highGas) {
    appState.windowOpen = false;
    if (highHum && highGas) appState.reason = 'HUMIDITY_AND_GAS_HIGH';
    else if (highGas) appState.reason = 'GAS_HIGH';
    else appState.reason = 'HUMIDITY_HIGH';
  } else if (!highHum && !highGas && tempOk) {
    appState.windowOpen = true;
    appState.reason = 'SAFE_OPEN';
  } else {
    appState.reason = 'TEMP_ABOVE_LIMIT_HOLD';
  }

  appState.servoAngle = appState.windowOpen ? 90 : 0;
  appState.isDark = appState.light < appState.ldrMin;

  if (appState.ledMode === 'on') appState.ledOn = true;
  else if (appState.ledMode === 'off') appState.ledOn = false;
  else appState.ledOn = appState.isDark;
}

function applyLiveTelemetry(data) {
  if (typeof data.temp === 'number') appState.temp = data.temp;
  if (typeof data.humidity === 'number') appState.humidity = data.humidity;
  if (typeof data.gas === 'number') appState.gas = data.gas;
  if (typeof data.light === 'number') appState.light = data.light;
  if (typeof data.humMax === 'number') appState.humMax = data.humMax;
  if (typeof data.gasMax === 'number') appState.gasMax = data.gasMax;
  if (typeof data.tempMax === 'number') appState.tempMax = data.tempMax;
  if (typeof data.ldrMin === 'number') appState.ldrMin = data.ldrMin;
  if (typeof data.windowOpen === 'boolean') appState.windowOpen = data.windowOpen;
  if (typeof data.servoAngle === 'number') appState.servoAngle = data.servoAngle;
  if (typeof data.ledOn === 'boolean') appState.ledOn = data.ledOn;
  if (typeof data.isDark === 'boolean') appState.isDark = data.isDark;
  if (typeof data.reason === 'string') appState.reason = data.reason;
  if (typeof data.windowMode === 'string') appState.windowMode = data.windowMode;
  if (typeof data.ledMode === 'string') appState.ledMode = data.ledMode;

  syncThresholdInputs();
  syncSegmentedButtons();
  pushHistorySample();
  renderAll();
  $('lastUpdateBadge').textContent = new Date().toLocaleTimeString('th-TH');
}

function pushHistorySample() {
  appState.history.push({
    hum: appState.humidity,
    gas: appState.gas,
    temp: appState.temp,
    light: appState.light,
  });
  if (appState.history.length > 42) {
    appState.history.shift();
  }
}

function renderAll() {
  const highHum = appState.humidity > appState.humMax;
  const highGas = appState.gas > appState.gasMax;
  const tempHigh = appState.temp > appState.tempMax;
  const isDark = appState.light < appState.ldrMin;

  // Sensor values
  $('valHum').textContent = appState.humidity.toFixed(1);
  $('valGas').textContent = appState.gas.toFixed(1);
  $('valTemp').textContent = appState.temp.toFixed(1);
  $('valLight').textContent = appState.light.toFixed(1);

  $('barHum').style.width = `${Math.min(100, appState.humidity)}%`;
  $('barHum').classList.toggle('danger', highHum);
  $('markHum').style.left = `${appState.humMax}%`;
  $('statHum').textContent = highHum ? 'สูงเกินเกณฑ์!' : 'ปกติ';
  $('cardHum').classList.toggle('alert', highHum);

  $('barGas').style.width = `${Math.min(100, appState.gas)}%`;
  $('barGas').classList.toggle('danger', highGas);
  $('markGas').style.left = `${appState.gasMax}%`;
  $('statGas').textContent = highGas ? 'อันตราย!' : 'ปลอดภัย';
  $('cardGas').classList.toggle('alert', highGas);

  const tempBarPct = Math.min(100, Math.max(0, (appState.temp / 50) * 100));
  const tempMarkPct = Math.min(100, Math.max(0, (appState.tempMax / 50) * 100));
  $('barTemp').style.width = `${tempBarPct}%`;
  $('barTemp').classList.toggle('danger', tempHigh);
  $('markTemp').style.left = `${tempMarkPct}%`;
  $('statTemp').textContent = tempHigh ? 'สูงกว่าเกณฑ์เปิด' : 'ปกติ';

  $('barLight').style.width = `${Math.min(100, appState.light)}%`;
  $('markLight').style.left = `${appState.ldrMin}%`;
  $('statLight').textContent = isDark ? 'มืด (เปิดไฟ)' : 'สว่าง (ปิดไฟ)';
  $('cardLight').classList.toggle('dark-active', isDark);

  $('lblHumMax').textContent = appState.humMax;
  $('lblGasMax').textContent = appState.gasMax;
  $('lblTempMax').textContent = appState.tempMax;
  $('lblLdrMin').textContent = appState.ldrMin;

  // Decision Cards
  const winBox = $('windowDecisionBox');
  winBox.className = `decision-row ${appState.windowOpen ? 'open' : 'closed'}`;
  $('windowDecisionTitle').textContent = appState.windowOpen
    ? `หน้าต่างเปิด (Servo ${appState.servoAngle}°)`
    : `หน้าต่างปิด (Servo ${appState.servoAngle}°)`;
  $('windowDecisionReason').textContent = REASON_LABELS[appState.reason] || appState.reason;

  const ledBox = $('ledDecisionBox');
  ledBox.className = `decision-row ${appState.ledOn ? 'on' : 'off'}`;
  $('ledDecisionTitle').textContent = appState.ledOn
    ? 'ไฟ LED ติดสว่าง (GPIO 17 ON)'
    : 'ไฟ LED ปิดอยู่ (GPIO 17 OFF)';
  $('ledDecisionReason').textContent =
    appState.ledMode === 'auto'
      ? isDark
        ? `ภายนอกมืด (${appState.light.toFixed(0)}% < ${appState.ldrMin}%) — สั่งไฟติดอัตโนมัติ`
        : `ภายนอกสว่าง (${appState.light.toFixed(0)}% ≥ ${appState.ldrMin}%) — ไม่ต้องเปิดไฟ`
      : `โหมดบังคับด้วยตนเอง (${appState.ledMode.toUpperCase()})`;

  $('servoAngleLabel').textContent = `มุมปัจจุบัน: ${appState.servoAngle}°`;
  $('ledStateLabel').textContent = `สถานะ: ${appState.ledOn ? 'เปิดไฟ (ON)' : 'ปิดไฟ (OFF)'}`;

  // 3D Floating Tags
  $('tagWindowText').textContent = appState.windowOpen ? `เปิด ${appState.servoAngle}°` : `ปิด ${appState.servoAngle}°`;
  $('tagDhtText').textContent = `${appState.temp.toFixed(1)}°C · ${appState.humidity.toFixed(0)}%`;
  $('tagMq2Text').textContent = `${appState.gas.toFixed(0)}% ${highGas ? '⚠️' : 'ปกติ'}`;
  $('tagLdrText').textContent = `${isDark ? 'มืด' : 'สว่าง'} ${appState.light.toFixed(0)}%`;
  $('tagLedText').textContent = appState.ledOn ? 'ติดสว่าง ON' : 'ดับ OFF';

  labelEls.dht.classList.toggle('alert', highHum);
  labelEls.mq2.classList.toggle('alert', highGas);
  labelEls.window.classList.toggle('alert', highHum || highGas);
  labelEls.led.classList.toggle('active-glow', appState.ledOn);

  // Hazard Banner
  const hazardBanner = $('hazardBanner');
  if (highGas && highHum) {
    hazardBanner.classList.remove('hidden');
    $('hazardText').textContent = `เตือนภัย! แก๊ส ${appState.gas.toFixed(0)}% และความชื้น ${appState.humidity.toFixed(0)}% เกินเกณฑ์ — ปิดหน้าต่างแล้ว`;
  } else if (highGas) {
    hazardBanner.classList.remove('hidden');
    $('hazardText').textContent = `เตือนภัยแก๊สสูง ${appState.gas.toFixed(0)}% (> ${appState.gasMax}%) — Servo ขา 18 สั่งปิดหน้าต่าง`;
  } else if (highHum) {
    hazardBanner.classList.remove('hidden');
    $('hazardText').textContent = `ความชื้นสูง ${appState.humidity.toFixed(0)}% (> ${appState.humMax}%) — Servo ขา 18 สั่งปิดหน้าต่าง`;
  } else {
    hazardBanner.classList.add('hidden');
  }

  // Update 3D scene
  house3d.updateState({
    temp: appState.temp,
    humidity: appState.humidity,
    gas: appState.gas,
    light: appState.light,
    servoAngle: appState.servoAngle,
    windowOpen: appState.windowOpen,
    ledOn: appState.ledOn,
    highHumidity: highHum,
    highGas: highGas,
  });

  drawTrendChart();
}

function drawTrendChart() {
  const canvas = $('trendChart');
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Grid lines
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  [0.25, 0.5, 0.75].forEach((r) => {
    const y = h * r;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  });

  const data = appState.history;
  if (data.length < 2) return;

  const drawSeries = (getter, color, maxVal = 100) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    data.forEach((pt, idx) => {
      const x = (idx / Math.max(1, data.length - 1)) * (w - 8) + 4;
      const norm = Math.min(1, Math.max(0, getter(pt) / maxVal));
      const y = h - 6 - norm * (h - 12);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  };

  drawSeries((d) => d.hum, '#38bdf8', 100);
  drawSeries((d) => d.gas, '#ef4444', 100);
  drawSeries((d) => d.temp, '#f59e0b', 50);
  drawSeries((d) => d.light, '#a855f7', 100);
}

function syncSlidersFromState() {
  $('simHum').value = appState.humidity;
  $('simHumOut').textContent = appState.humidity;
  $('simGas').value = appState.gas;
  $('simGasOut').textContent = appState.gas;
  $('simTemp').value = appState.temp;
  $('simTempOut').textContent = appState.temp;
  $('simLight').value = appState.light;
  $('simLightOut').textContent = appState.light;
}

function syncThresholdInputs() {
  $('thHumMax').value = appState.humMax;
  $('thGasMax').value = appState.gasMax;
  $('thTempMax').value = appState.tempMax;
  $('thLdrMin').value = appState.ldrMin;
}

function syncSegmentedButtons() {
  document.querySelectorAll('.seg-group').forEach((grp) => {
    const groupKey = grp.dataset.group;
    grp.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.val === appState[groupKey]);
    });
  });
}

function updateConfigSnippet() {
  const url = $('mqttBrokerUrl').value;
  const host = new URL(url).hostname;
  const prefix = $('mqttTopicPrefix').value.trim() || DEFAULT_SETTINGS.topicPrefix;

  $('configSnippet').textContent =
`#define WIFI_SSID "YOUR_WIFI_SSID"
#define WIFI_PASSWORD "YOUR_WIFI_PASSWORD"

#define MQTT_BROKER "${host}"
#define MQTT_USE_TLS 0
#define MQTT_TOPIC_PREFIX "${prefix}"`;
}

function switchMode(mode) {
  appState.mode = mode;
  $('btnModeSim').classList.toggle('active', mode === 'sim');
  $('btnModeLive').classList.toggle('active', mode === 'live');
  $('simPanel').classList.toggle('disabled-sim', mode === 'live');

  if (mode === 'sim') {
    mqttClient.disconnect();
    setConnPill('sim', 'พร้อมจำลอง 3D');
    $('lastUpdateBadge').textContent = 'Simulator';
    evaluateSimulationLogic();
    renderAll();
  } else {
    $('lastUpdateBadge').textContent = 'รอข้อมูล...';
    mqttClient.connect(settings.brokerUrl, settings.topicPrefix);
  }
}

// --- Bind UI Events ---
$('btnModeSim').addEventListener('click', () => switchMode('sim'));
$('btnModeLive').addEventListener('click', () => switchMode('live'));

// Camera views
document.querySelectorAll('.cam-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.cam-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    house3d.setCameraPreset(btn.dataset.view);
  });
});

// View toggles
$('btnToggleRoof').addEventListener('click', (e) => {
  const next = !house3d.roofCutaway;
  house3d.setRoofCutaway(next);
  e.currentTarget.classList.toggle('active', next);
});

$('btnToggleLabels').addEventListener('click', (e) => {
  const next = !house3d.labelsVisible;
  house3d.setLabelsVisible(next);
  $('labelsLayer').classList.toggle('hidden', !next);
  e.currentTarget.classList.toggle('active', next);
});

$('btnToggleRotate').addEventListener('click', (e) => {
  const next = !house3d.autoRotate;
  house3d.setAutoRotate(next);
  e.currentTarget.classList.toggle('active', next);
});

// Simulator sliders
[
  ['simHum', 'simHumOut', 'humidity'],
  ['simGas', 'simGasOut', 'gas'],
  ['simTemp', 'simTempOut', 'temp'],
  ['simLight', 'simLightOut', 'light'],
].forEach(([inputId, outId, key]) => {
  $(inputId).addEventListener('input', (e) => {
    const val = parseFloat(e.target.value);
    appState[key] = val;
    $(outId).textContent = val;
    evaluateSimulationLogic();
    pushHistorySample();
    renderAll();
  });
});

// Quick simulator presets
document.querySelectorAll('.preset-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const p = PRESETS[btn.dataset.preset];
    if (!p) return;
    appState.windowMode = 'auto';
    appState.ledMode = 'auto';
    Object.assign(appState, p);
    syncSlidersFromState();
    syncSegmentedButtons();
    evaluateSimulationLogic();
    pushHistorySample();
    renderAll();
  });
});

// Actuator Mode Segmented Controls
document.querySelectorAll('.seg-group').forEach((grp) => {
  const groupKey = grp.dataset.group;
  grp.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState[groupKey] = btn.dataset.val;
      syncSegmentedButtons();
      if (appState.mode === 'live') {
        mqttClient.publishCommand({ [groupKey]: appState[groupKey] });
      } else {
        evaluateSimulationLogic();
        renderAll();
      }
    });
  });
});

// Threshold tuning
$('btnApplyThresholds').addEventListener('click', () => {
  appState.humMax = parseFloat($('thHumMax').value) || 80;
  appState.gasMax = parseFloat($('thGasMax').value) || 50;
  appState.tempMax = parseFloat($('thTempMax').value) || 35;
  appState.ldrMin = parseFloat($('thLdrMin').value) || 45;

  if (appState.mode === 'live') {
    mqttClient.publishCommand({
      humMax: appState.humMax,
      gasMax: appState.gasMax,
      tempMax: appState.tempMax,
      ldrMin: appState.ldrMin,
    });
  } else {
    evaluateSimulationLogic();
    renderAll();
  }
});

$('btnResetThresholds').addEventListener('click', () => {
  appState.humMax = 80;
  appState.gasMax = 50;
  appState.tempMax = 35;
  appState.ldrMin = 45;
  syncThresholdInputs();
  $('btnApplyThresholds').click();
});

// Modals
$('btnPinoutModal').addEventListener('click', () => $('pinoutModal').classList.remove('hidden'));
$('btnMqttModal').addEventListener('click', () => {
  $('mqttBrokerUrl').value = settings.brokerUrl;
  $('mqttTopicPrefix').value = settings.topicPrefix;
  updateConfigSnippet();
  $('mqttModal').classList.remove('hidden');
});

document.querySelectorAll('.close-modal').forEach((btn) => {
  btn.addEventListener('click', () => $(btn.dataset.close).classList.add('hidden'));
});

document.querySelectorAll('.modal').forEach((modal) => {
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.classList.add('hidden');
  });
});

$('mqttBrokerUrl').addEventListener('change', updateConfigSnippet);
$('mqttTopicPrefix').addEventListener('input', updateConfigSnippet);

$('btnConnectMqtt').addEventListener('click', () => {
  settings.brokerUrl = $('mqttBrokerUrl').value;
  settings.topicPrefix = $('mqttTopicPrefix').value.trim() || DEFAULT_SETTINGS.topicPrefix;
  saveSettings(settings);
  $('mqttModal').classList.add('hidden');
  switchMode('live');
});

$('btnTestPublish').addEventListener('click', () => {
  if (appState.mode !== 'live') {
    settings.brokerUrl = $('mqttBrokerUrl').value;
    settings.topicPrefix = $('mqttTopicPrefix').value.trim() || DEFAULT_SETTINGS.topicPrefix;
    saveSettings(settings);
    switchMode('live');
  }
  setTimeout(() => {
    const ok = mqttClient.publishTestTelemetry({
      device: 'web-simulator-test',
      temp: appState.temp,
      humidity: appState.humidity,
      gas: appState.gas,
      light: appState.light,
      isDark: appState.isDark,
      windowOpen: appState.windowOpen,
      servoAngle: appState.servoAngle,
      ledOn: appState.ledOn,
      windowMode: appState.windowMode,
      ledMode: appState.ledMode,
      reason: appState.reason,
      humMax: appState.humMax,
      gasMax: appState.gasMax,
      tempMax: appState.tempMax,
      ldrMin: appState.ldrMin,
    });
    if (!ok) {
      alert('กำลังเชื่อมต่อ Broker กรุณารอ 1–2 วินาทีแล้วกดทดสอบอีกครั้ง');
    }
  }, 900);
});

$('btnCopySnippet').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('configSnippet').textContent);
    $('btnCopySnippet').textContent = 'คัดลอกแล้ว!';
    setTimeout(() => {
      $('btnCopySnippet').textContent = 'คัดลอกโค้ด';
    }, 1800);
  } catch {
    $('btnCopySnippet').textContent = 'เลือกข้อความแล้วกด Ctrl+C';
  }
});

// Periodically record simulator points for live chart animation
setInterval(() => {
  if (appState.mode === 'sim') {
    pushHistorySample();
    drawTrendChart();
  }
}, 2000);

// Initial render
evaluateSimulationLogic();
for (let i = 0; i < 8; i++) pushHistorySample();
syncSlidersFromState();
syncThresholdInputs();
renderAll();
