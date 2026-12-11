import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const CAMERA_PRESETS = {
  overview: { pos: new THREE.Vector3(7.6, 5.4, 8.6), target: new THREE.Vector3(0, 1.35, 0) },
  window: { pos: new THREE.Vector3(-2.6, 2.15, 5.1), target: new THREE.Vector3(-0.7, 1.65, 1.6) },
  interior: { pos: new THREE.Vector3(0.4, 6.2, 5.2), target: new THREE.Vector3(0, 1.1, -0.2) },
  porch: { pos: new THREE.Vector3(3.4, 2.2, 5.8), target: new THREE.Vector3(1.5, 1.4, 1.8) },
};

export class SmartHome3D {
  constructor(containerEl, labelEls) {
    this.container = containerEl;
    this.labelEls = labelEls;

    this.state = {
      temp: 28,
      humidity: 58,
      gas: 12,
      light: 75,
      servoAngle: 90,
      windowOpen: true,
      ledOn: false,
      highHumidity: false,
      highGas: false,
    };

    this.roofCutaway = false;
    this.autoRotate = false;
    this.labelsVisible = true;
    this.camLerpActive = false;
    this.targetCamPos = new THREE.Vector3();
    this.targetCamLook = new THREE.Vector3();

    this.currentWindowRad = -Math.PI * 0.47;
    this.currentLedGlow = 0;

    this.anchors = {};
    this._projVec = new THREE.Vector3();

    this._initScene();
    this._buildEnvironment();
    this._buildHouse();
    this._buildWeatherEffects();
    this._bindResize();

    this.clock = new THREE.Clock();
    this.renderer.setAnimationLoop(() => this._animate());
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x87ceeb);
    this.scene.fog = new THREE.FogExp2(0x87ceeb, 0.018);

    const w = this.container.clientWidth || 800;
    const h = this.container.clientHeight || 600;

    this.camera = new THREE.PerspectiveCamera(44, w / h, 0.1, 160);
    this.camera.position.copy(CAMERA_PRESETS.overview.pos);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.maxPolarAngle = Math.PI * 0.48;
    this.controls.minDistance = 3.2;
    this.controls.maxDistance = 18;
    this.controls.target.copy(CAMERA_PRESETS.overview.target);

    // Cancel preset transition as soon as user interacts manually
    this.controls.addEventListener('start', () => {
      this.camLerpActive = false;
    });
  }

  _buildEnvironment() {
    this.hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x3f6212, 0.9);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfffbeb, 1.8);
    this.sunLight.position.set(8, 12, 7);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 36;
    const d = 9;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);

    // Sun / Moon orb
    this.celestialMat = new THREE.MeshBasicMaterial({ color: 0xfde047 });
    this.celestialOrb = new THREE.Mesh(new THREE.SphereGeometry(0.65, 24, 24), this.celestialMat);
    this.celestialOrb.position.set(9, 10, -8);
    this.scene.add(this.celestialOrb);

    // Starfield (visible when LDR light drops)
    const starCount = 280;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const r = 28 + Math.random() * 18;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.42;
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi) + 4;
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    this.starMat = new THREE.PointsMaterial({
      color: 0xe2e8f0,
      size: 0.16,
      transparent: true,
      opacity: 0,
    });
    this.stars = new THREE.Points(starGeo, this.starMat);
    this.scene.add(this.stars);

    // Grass yard
    const grass = new THREE.Mesh(
      new THREE.CylinderGeometry(13.5, 13.5, 0.35, 48),
      new THREE.MeshStandardMaterial({ color: 0x3b7a3e, roughness: 0.92 })
    );
    grass.position.y = -0.18;
    grass.receiveShadow = true;
    this.scene.add(grass);

    // Stepping stones to front porch
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.85 });
    for (let i = 0; i < 4; i++) {
      const stone = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.06, 0.55), stoneMat);
      stone.position.set(1.45, 0.02, 3.3 + i * 0.95);
      stone.receiveShadow = true;
      this.scene.add(stone);
    }

    // Stylized garden trees
    this._addTree(-4.8, -2.5, 1.05);
    this._addTree(4.9, -2.2, 0.9);
    this._addTree(-4.6, 2.8, 0.72);
  }

  _addTree(x, z, scale = 1) {
    const group = new THREE.Group();
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.2, 1.4, 10),
      new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.9 })
    );
    trunk.position.y = 0.7;
    trunk.castShadow = true;
    group.add(trunk);

    const leafMat = new THREE.MeshStandardMaterial({ color: 0x2f855a, roughness: 0.8 });
    const c1 = new THREE.Mesh(new THREE.ConeGeometry(0.9, 1.6, 10), leafMat);
    c1.position.y = 1.8;
    c1.castShadow = true;
    const c2 = new THREE.Mesh(new THREE.ConeGeometry(0.68, 1.25, 10), leafMat);
    c2.position.y = 2.55;
    c2.castShadow = true;
    group.add(c1, c2);

    group.position.set(x, 0, z);
    group.scale.setScalar(scale);
    this.scene.add(group);
  }

  _buildHouse() {
    this.houseGroup = new THREE.Group();
    this.scene.add(this.houseGroup);

    const wallMat = new THREE.MeshStandardMaterial({ color: 0xf1ece1, roughness: 0.82 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x9a6b43, roughness: 0.75 });
    const floorMat = new THREE.MeshStandardMaterial({ color: 0xc29364, roughness: 0.7 });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0.42,
      roughness: 0.1,
      metalness: 0.05,
    });

    // Concrete foundation + Front wooden porch deck
    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(6.2, 0.28, 4.6),
      new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.85 })
    );
    slab.position.set(0, 0.14, 0);
    slab.receiveShadow = true;
    slab.castShadow = true;
    this.houseGroup.add(slab);

    const porch = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.2, 1.35), woodMat);
    porch.position.set(1.45, 0.1, 2.75);
    porch.receiveShadow = true;
    porch.castShadow = true;
    this.houseGroup.add(porch);

    // Interior floor
    const floor = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.04, 4.0), floorMat);
    floor.position.set(0, 0.3, 0);
    floor.receiveShadow = true;
    this.houseGroup.add(floor);

    // Walls (height = 2.8, base at y=0.28 -> center y=1.68)
    const wallH = 2.8;
    const wallT = 0.18;

    // Back wall
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(5.8, wallH, wallT), wallMat);
    backWall.position.set(0, 0.28 + wallH / 2, -2.0);
    backWall.castShadow = true;
    backWall.receiveShadow = true;
    this.houseGroup.add(backWall);

    // Left wall
    const leftWall = new THREE.Mesh(new THREE.BoxGeometry(wallT, wallH, 4.18), wallMat);
    leftWall.position.set(-2.9, 0.28 + wallH / 2, 0);
    leftWall.castShadow = true;
    leftWall.receiveShadow = true;
    this.houseGroup.add(leftWall);

    // Right wall
    const rightWall = new THREE.Mesh(new THREE.BoxGeometry(wallT, wallH, 4.18), wallMat);
    rightWall.position.set(2.9, 0.28 + wallH / 2, 0);
    rightWall.castShadow = true;
    rightWall.receiveShadow = true;
    this.houseGroup.add(rightWall);

    // Front wall with REAL opening for window (x: -1.9 to 0.3, y: 1.05 to 2.45)
    // and front door (x: 0.9 to 2.0, y: 0.28 to 2.35)
    const fwParts = [
      // Left corner pier: x [-2.9, -1.9]
      { w: 1.0, h: wallH, x: -2.4, y: 0.28 + wallH / 2 },
      // Below window: x [-1.9, 0.3], y [0.28, 1.05]
      { w: 2.2, h: 0.77, x: -0.8, y: 0.28 + 0.77 / 2 },
      // Above window: x [-1.9, 0.3], y [2.45, 3.08]
      { w: 2.2, h: 0.63, x: -0.8, y: 2.45 + 0.63 / 2 },
      // Pillar between window & door: x [0.3, 0.9]
      { w: 0.6, h: wallH, x: 0.6, y: 0.28 + wallH / 2 },
      // Above door: x [0.9, 2.0], y [2.35, 3.08]
      { w: 1.1, h: 0.73, x: 1.45, y: 2.35 + 0.73 / 2 },
      // Right corner pier: x [2.0, 2.9]
      { w: 0.9, h: wallH, x: 2.45, y: 0.28 + wallH / 2 },
    ];
    fwParts.forEach((p) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(p.w, p.h, wallT), wallMat);
      m.position.set(p.x, p.y, 2.0);
      m.castShadow = true;
      m.receiveShadow = true;
      this.houseGroup.add(m);
    });

    // Window outer frame & sill
    const sill = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.08, 0.32), trimMat);
    sill.position.set(-0.8, 1.05, 2.04);
    sill.castShadow = true;
    this.houseGroup.add(sill);

    // Front Door (with glass inset)
    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.06, 2.05, 0.08), woodMat);
    doorFrame.position.set(1.45, 1.32, 2.0);
    doorFrame.castShadow = true;
    this.houseGroup.add(doorFrame);
    const doorGlass = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.3, 0.1), glassMat);
    doorGlass.position.set(1.45, 1.5, 2.0);
    this.houseGroup.add(doorGlass);

    // --- Animated Smart Casement Window + SG90 Servo (GPIO 18) ---
    // Hinged on the left side of the window opening (x = -1.88, z = 2.02)
    this.windowPivot = new THREE.Group();
    this.windowPivot.position.set(-1.88, 1.75, 2.02);
    this.houseGroup.add(this.windowPivot);

    const winW = 2.16;
    const winH = 1.36;
    const frameThick = 0.08;
    // Window sash frame bars
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(winW, frameThick, 0.08), trimMat);
    topBar.position.set(winW / 2, winH / 2 - frameThick / 2, 0);
    const botBar = new THREE.Mesh(new THREE.BoxGeometry(winW, frameThick, 0.08), trimMat);
    botBar.position.set(winW / 2, -winH / 2 + frameThick / 2, 0);
    const leftBar = new THREE.Mesh(new THREE.BoxGeometry(frameThick, winH, 0.08), trimMat);
    leftBar.position.set(frameThick / 2, 0, 0);
    const rightBar = new THREE.Mesh(new THREE.BoxGeometry(frameThick, winH, 0.08), trimMat);
    rightBar.position.set(winW - frameThick / 2, 0, 0);
    const midBar = new THREE.Mesh(new THREE.BoxGeometry(0.05, winH - 0.1, 0.07), trimMat);
    midBar.position.set(winW / 2, 0, 0);
    const glassPane = new THREE.Mesh(new THREE.BoxGeometry(winW - 0.12, winH - 0.12, 0.03), glassMat);
    glassPane.position.set(winW / 2, 0, 0);

    [topBar, botBar, leftBar, rightBar, midBar].forEach((b) => {
      b.castShadow = true;
      this.windowPivot.add(b);
    });
    this.windowPivot.add(glassPane);

    // SG90 Servo Motor mounted above left hinge
    const servoBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.24, 0.18),
      new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.45 })
    );
    servoBody.position.set(-1.85, 2.42, 2.15);
    servoBody.castShadow = true;
    this.houseGroup.add(servoBody);

    this.servoHorn = new THREE.Group();
    this.servoHorn.position.set(-1.85, 2.36, 2.25);
    const hornArm = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.05, 0.04),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 })
    );
    hornArm.position.x = 0.14;
    this.servoHorn.add(hornArm);
    this.houseGroup.add(this.servoHorn);

    const windowAnchor = new THREE.Object3D();
    windowAnchor.position.set(-0.85, 2.55, 2.25);
    this.houseGroup.add(windowAnchor);
    this.anchors.window = windowAnchor;

    // --- Interior Furnishings ---
    // Rug
    const rug = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 0.02, 1.6),
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.95 })
    );
    rug.position.set(-0.7, 0.33, -0.2);
    rug.receiveShadow = true;
    this.houseGroup.add(rug);

    // Sofa
    const sofaMat = new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.85 });
    const sofaBase = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.42, 0.8), sofaMat);
    sofaBase.position.set(-0.8, 0.54, -1.25);
    sofaBase.castShadow = true;
    const sofaBack = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.55, 0.22), sofaMat);
    sofaBack.position.set(-0.8, 0.82, -1.55);
    sofaBack.castShadow = true;
    this.houseGroup.add(sofaBase, sofaBack);

    // Coffee table
    const table = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.34, 0.6), woodMat);
    table.position.set(-0.8, 0.5, -0.2);
    table.castShadow = true;
    this.houseGroup.add(table);

    // Kitchen counter on right side (MQ-2 zone)
    const counter = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 0.85, 1.6),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.6 })
    );
    counter.position.set(2.15, 0.72, -0.8);
    counter.castShadow = true;
    this.houseGroup.add(counter);

    // --- Hardware Sensor Pods ---
    // 1. ESP32-S3 Board inside on back wall
    const espBoard = new THREE.Mesh(
      new THREE.BoxGeometry(0.45, 0.26, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4 })
    );
    espBoard.position.set(0.7, 1.7, -1.87);
    const espChip = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.16, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.7, roughness: 0.3 })
    );
    espChip.position.set(0.7, 1.7, -1.83);
    this.houseGroup.add(espBoard, espChip);

    // 2. DHT11 Sensor Pod (Blue perforated module on interior wall near window)
    const dhtGroup = new THREE.Group();
    dhtGroup.position.set(-2.65, 1.85, 0.8);
    const dhtBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.28, 0.22),
      new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.5 })
    );
    dhtGroup.add(dhtBody);
    this.houseGroup.add(dhtGroup);
    this.anchors.dht = dhtGroup;

    // 3. MQ-2 Gas Sensor Pod (Metallic mesh cylinder on kitchen counter)
    const mq2Group = new THREE.Group();
    mq2Group.position.set(2.15, 1.28, -0.8);
    const mq2Pcb = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.05, 0.28),
      new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.5 })
    );
    this.mq2MeshMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      metalness: 0.8,
      roughness: 0.25,
      emissive: 0xef4444,
      emissiveIntensity: 0,
    });
    const mq2Cap = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.2, 16), this.mq2MeshMat);
    mq2Cap.position.y = 0.12;
    mq2Group.add(mq2Pcb, mq2Cap);
    this.houseGroup.add(mq2Group);
    this.anchors.mq2 = mq2Group;

    // 4. LDR Light Sensor Pod (Outside roof pillar facing sky)
    const ldrGroup = new THREE.Group();
    ldrGroup.position.set(2.75, 2.95, 2.15);
    const ldrBase = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.08, 0.24),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 })
    );
    this.ldrDiskMat = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.3,
    });
    const ldrDisk = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.04, 16), this.ldrDiskMat);
    ldrDisk.position.y = 0.05;
    ldrGroup.add(ldrBase, ldrDisk);
    this.houseGroup.add(ldrGroup);
    this.anchors.ldr = ldrGroup;

    // --- LED Lighting (Interior Ceiling Lamp + Front Porch Lantern) ---
    // Interior bulb
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.5, 8), trimMat);
    cord.position.set(-0.6, 2.8, 0);
    this.houseGroup.add(cord);

    this.interiorBulbMat = new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xfbbf24,
      emissiveIntensity: 0,
      roughness: 0.2,
    });
    const interiorBulb = new THREE.Mesh(new THREE.SphereGeometry(0.18, 16, 16), this.interiorBulbMat);
    interiorBulb.position.set(-0.6, 2.52, 0);
    this.houseGroup.add(interiorBulb);

    this.interiorLight = new THREE.PointLight(0xffcf70, 0, 9.5, 1.6);
    this.interiorLight.position.set(-0.6, 2.4, 0);
    this.houseGroup.add(this.interiorLight);

    // Exterior front porch sconce (next to front door)
    const sconceArm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.22), trimMat);
    sconceArm.position.set(2.25, 2.15, 2.15);
    this.houseGroup.add(sconceArm);

    this.porchBulbMat = new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xfbbf24,
      emissiveIntensity: 0,
      roughness: 0.2,
    });
    const porchBulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 16), this.porchBulbMat);
    porchBulb.position.set(2.25, 2.02, 2.25);
    this.houseGroup.add(porchBulb);

    this.porchLight = new THREE.PointLight(0xffc966, 0, 7.5, 1.6);
    this.porchLight.position.set(2.25, 1.95, 2.45);
    this.houseGroup.add(this.porchLight);

    this.anchors.led = porchBulb;

    // --- Pitched Roof Group (Toggleable Cutaway) ---
    this.roofGroup = new THREE.Group();
    this.houseGroup.add(this.roofGroup);

    const roofMat = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.72 });
    const roofAngle = Math.atan2(1.33, 2.09); // Matches gable slope exactly
    const roofSlopeW = 3.05;
    const roofLen = 6.7;

    const frontSlope = new THREE.Mesh(new THREE.BoxGeometry(roofLen, 0.14, roofSlopeW), roofMat);
    frontSlope.position.set(0, 3.64, 1.28);
    frontSlope.rotation.x = roofAngle;
    frontSlope.castShadow = true;

    const backSlope = new THREE.Mesh(new THREE.BoxGeometry(roofLen, 0.14, roofSlopeW), roofMat);
    backSlope.position.set(0, 3.64, -1.28);
    backSlope.rotation.x = -roofAngle;
    backSlope.castShadow = true;

    const ridge = new THREE.Mesh(new THREE.BoxGeometry(roofLen + 0.05, 0.16, 0.24), trimMat);
    ridge.position.set(0, 4.49, 0);
    ridge.castShadow = true;

    // Gable end triangles
    const gableShape = new THREE.Shape();
    gableShape.moveTo(-2.09, 0);
    gableShape.lineTo(2.09, 0);
    gableShape.lineTo(0, 1.33);
    gableShape.closePath();
    const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: 0.18, bevelEnabled: false });

    const leftGable = new THREE.Mesh(gableGeo, wallMat);
    leftGable.rotation.y = Math.PI / 2;
    leftGable.position.set(-2.99, 3.08, 0);

    const rightGable = new THREE.Mesh(gableGeo, wallMat);
    rightGable.rotation.y = Math.PI / 2;
    rightGable.position.set(2.81, 3.08, 0);

    // Roof Hazard Beacon (pulses red on gas or humidity alert)
    this.beaconMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      emissive: 0xef4444,
      emissiveIntensity: 0,
    });
    const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.22, 16), this.beaconMat);
    beacon.position.set(-2.3, 4.65, 0);

    this.roofGroup.add(frontSlope, backSlope, ridge, leftGable, rightGable, beacon);
  }

  _buildWeatherEffects() {
    // Raindrops (shown when humidity > threshold)
    const rainCount = 180;
    const rainPos = new Float32Array(rainCount * 3);
    for (let i = 0; i < rainCount; i++) {
      rainPos[i * 3] = (Math.random() - 0.5) * 14;
      rainPos[i * 3 + 1] = Math.random() * 8 + 0.5;
      rainPos[i * 3 + 2] = (Math.random() - 0.5) * 12;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
    this.rainMat = new THREE.PointsMaterial({
      color: 0x7dd3fc,
      size: 0.12,
      transparent: true,
      opacity: 0.78,
    });
    this.rainPoints = new THREE.Points(rainGeo, this.rainMat);
    this.rainPoints.visible = false;
    this.scene.add(this.rainPoints);

    // Gas particles (shown near MQ-2 when gas > threshold)
    this.gasParticles = [];
    const gasMat = new THREE.MeshBasicMaterial({
      color: 0x4ade80,
      transparent: true,
      opacity: 0.45,
    });
    this.gasGroup = new THREE.Group();
    for (let i = 0; i < 24; i++) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 10), gasMat.clone());
      puff.userData = {
        offset: Math.random() * Math.PI * 2,
        speed: 0.6 + Math.random() * 0.7,
        spreadX: (Math.random() - 0.5) * 0.9,
        spreadZ: (Math.random() - 0.5) * 0.9,
      };
      this.gasGroup.add(puff);
      this.gasParticles.push(puff);
    }
    this.gasGroup.position.set(2.15, 1.45, -0.8);
    this.gasGroup.visible = false;
    this.scene.add(this.gasGroup);
  }

  updateState(next) {
    Object.assign(this.state, next);
  }

  setCameraPreset(name) {
    const preset = CAMERA_PRESETS[name];
    if (!preset) return;
    this.targetCamPos.copy(preset.pos);
    this.targetCamLook.copy(preset.target);
    this.camLerpActive = true;
  }

  setRoofCutaway(enabled) {
    this.roofCutaway = enabled;
    this.roofGroup.visible = !enabled;
  }

  setAutoRotate(enabled) {
    this.autoRotate = enabled;
    this.controls.autoRotate = enabled;
    this.controls.autoRotateSpeed = 1.4;
  }

  setLabelsVisible(visible) {
    this.labelsVisible = visible;
  }

  _updateLightingFromLDR(lightPct) {
    const t = THREE.MathUtils.clamp(lightPct / 100, 0, 1);

    const nightSky = new THREE.Color(0x070d1e);
    const duskSky = new THREE.Color(0x3b2f63);
    const daySky = new THREE.Color(0x7cc4f5);

    const skyColor = new THREE.Color();
    if (t < 0.45) {
      skyColor.lerpColors(nightSky, duskSky, t / 0.45);
    } else {
      skyColor.lerpColors(duskSky, daySky, (t - 0.45) / 0.55);
    }

    this.scene.background.copy(skyColor);
    this.scene.fog.color.copy(skyColor);

    this.hemiLight.intensity = 0.22 + t * 0.78;
    this.sunLight.intensity = 0.18 + t * 1.75;

    // Move celestial orb along sky arc
    const arcAngle = THREE.MathUtils.lerp(0.25, 1.25, t);
    this.celestialOrb.position.set(Math.cos(arcAngle) * 11, Math.sin(arcAngle) * 12, -8);
    this.sunLight.position.copy(this.celestialOrb.position);

    const isNightSky = t < 0.45;
    this.celestialMat.color.setHex(isNightSky ? 0xe2e8f0 : 0xfde047);
    this.starMat.opacity = isNightSky ? (1 - t / 0.45) * 0.9 : 0;

    this.ldrDiskMat.emissive.setHex(isNightSky ? 0xfbbf24 : 0x38bdf8);
  }

  _updateProjectedLabels() {
    if (!this.labelsVisible) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;

    Object.entries(this.anchors).forEach(([key, obj]) => {
      const el = this.labelEls[key];
      if (!el) return;
      obj.getWorldPosition(this._projVec);
      this._projVec.project(this.camera);
      if (this._projVec.z > 1) {
        el.style.opacity = '0';
        return;
      }
      const x = (this._projVec.x * 0.5 + 0.5) * w;
      const y = (-this._projVec.y * 0.5 + 0.5) * h;
      el.style.opacity = '1';
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
    });
  }

  _animate() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.elapsedTime;

    // Smooth camera preset transition
    if (this.camLerpActive) {
      this.camera.position.lerp(this.targetCamPos, 0.08);
      this.controls.target.lerp(this.targetCamLook, 0.08);
      if (this.camera.position.distanceTo(this.targetCamPos) < 0.04) {
        this.camLerpActive = false;
      }
    }
    this.controls.update();

    // Window & Servo animation (0 deg closed -> 90 deg swung open)
    const normAngle = THREE.MathUtils.clamp(this.state.servoAngle / 90, 0, 1);
    const targetRad = -normAngle * (Math.PI * 0.47);
    this.currentWindowRad = THREE.MathUtils.lerp(this.currentWindowRad, targetRad, 0.14);
    this.windowPivot.rotation.y = this.currentWindowRad;
    this.servoHorn.rotation.y = this.currentWindowRad * 0.9;

    // LED Glow animation
    const targetGlow = this.state.ledOn ? 1 : 0;
    this.currentLedGlow = THREE.MathUtils.lerp(this.currentLedGlow, targetGlow, 0.14);
    this.interiorBulbMat.emissiveIntensity = this.currentLedGlow * 2.4;
    this.porchBulbMat.emissiveIntensity = this.currentLedGlow * 2.6;
    this.interiorLight.intensity = this.currentLedGlow * 6.5;
    this.porchLight.intensity = this.currentLedGlow * 4.5;

    // Sky / Day-Night based on LDR
    this._updateLightingFromLDR(this.state.light);

    // Rain effect (high humidity)
    this.rainPoints.visible = this.state.highHumidity;
    if (this.rainPoints.visible) {
      const posAttr = this.rainPoints.geometry.attributes.position;
      for (let i = 0; i < posAttr.count; i++) {
        let y = posAttr.getY(i) - dt * 7.5;
        if (y < 0.1) y = 8.2;
        posAttr.setY(i, y);
      }
      posAttr.needsUpdate = true;
    }

    // Gas plume & alert beacon
    this.gasGroup.visible = this.state.highGas;
    if (this.gasGroup.visible) {
      this.gasParticles.forEach((p, idx) => {
        const cycle = (elapsed * p.userData.speed + idx * 0.15) % 1.8;
        p.position.set(
          p.userData.spreadX * cycle,
          cycle * 1.2,
          p.userData.spreadZ * cycle
        );
        const s = 0.6 + cycle * 0.9;
        p.scale.setScalar(s);
        p.material.opacity = Math.max(0, 0.55 - cycle * 0.3);
      });
      this.mq2MeshMat.emissiveIntensity = 0.8 + Math.sin(elapsed * 8) * 0.5;
    } else {
      this.mq2MeshMat.emissiveIntensity = 0;
    }

    if (this.state.highGas || this.state.highHumidity) {
      this.beaconMat.emissiveIntensity = 0.6 + Math.abs(Math.sin(elapsed * 6)) * 1.8;
    } else {
      this.beaconMat.emissiveIntensity = 0;
    }

    this.renderer.render(this.scene, this.camera);
    this._updateProjectedLabels();
  }

  _bindResize() {
    const onResize = () => {
      const w = this.container.clientWidth;
      const h = this.container.clientHeight;
      if (!w || !h) return;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(onResize).observe(this.container);
    }
  }
}
