import * as THREE from 'three';
import { computeLightState, getSolarPosition, sunDirection } from '@shared/solar';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';

const SUN_RADIUS = 60;
const DAY_BACKGROUND = new THREE.Color('#1a1a20');
const NIGHT_BACKGROUND = new THREE.Color('#0a0a18');
const STATIC_ENV_ALTITUDE = 50;
const SOLAR_ENV_STEP_DEG = 10;
const AMBIENT_GAIN = 0.18;
const FILL_INTENSITY = 0.8;
const STATIC_SUN_INTENSITY = 3.4;
const HEMISPHERE_INTENSITY = 0.45;
const CEILING_BOUNCE_INTENSITY = 0.65;
const FLOOR_FILL_INTENSITY = 1.2;
// trial 2027-01-02 夜版漫反射反弹近似（非定版）：室内灯只向下照、无 GI 时顶面全黑，
// 用低强度 3000K 暖调环境光+向上天花反弹光近似墙地反弹，只修光照不改几何配色。
const NIGHT_BOUNCE_AMBIENT = 0.04;
const NIGHT_BOUNCE_HEMISPHERE = 0.08;
const NIGHT_BOUNCE_CEILING = 0.78;
const ENV_WIDTH = 256;
const ENV_HEIGHT = 128;
const ENV_INTENSITY = 1.1;

export interface SolarStateInput {
  altitudeDeg: number;
  azimuthDeg: number;
}

// trial 2027-01-02 算法日照（非定版，用户批准路线）：太阳位置走 shared/solar 按日期时刻+
// 南宁经纬度（config/environment.yaml: 22.82N/108.37E/UTC+8）；晴天天空 three Sky(Preetham)
// + PMREM 烘环境光；阴天 CIE 阴天天空亮度公式；邻楼遮挡体 castShadow。
// 假设值（楼间距未量测）：层高2.9、本户7F；南侧16层顶相对本户地面 +29.0m，
// 南立面(z=9.8)到南楼北面间距32m——按业主「冬季南面约3h直射」反推（31-32m对应约3-3.5h）；
// 西南26层顶 +58.0m，中心距本户中心45m、方位217.5°（西南30-45°取中），平面30x30m。
const ALGO_LOCATION = { latitudeDeg: 22.82, longitudeDeg: 108.37, timezoneHours: 8 };
const ALGO_TURBIDITY = 4; // 南宁晴天浑浊度合理档（2=极清、10=雾霾），非实测
// 2027-01-02 盲审最小修复包（Gemini不成立/M4有条件/DeepSeek有条件）：
// 综合透光折减0.45=Low-E可见光透射~0.6×窗框有效面积~0.8×纱窗积灰~0.9（量级值，非实测）；
// 固定曝光1.0（相对EV0）+NeutralToneMapping固定白平衡，三图统一不再自动归一。
const ALGO_GLAZING_FACTOR = 0.45;
const ALGO_FIXED_EXPOSURE = 1.0;
const ALGO_OVERCAST_RECT_BASE = 1.33; // ×0.45≈0.60/窗，冬阴餐区探针落几十至百余lux量级
const ALGO_PROBE_LUX_SCALE = 200; // 相对照度标定：窗光解析式→lux量级，非实测
const ALGO_CENTER = { x: 8, z: 4 };
const ALGO_SUN_RADIUS = 130;

export interface AlgorithmicDaylightInput {
  month: number;
  day: number;
  hour: number;
  sky: 'clear' | 'overcast';
}

export class EnvironmentManager {
  private scene: THREE.Scene;
  private renderer: THREE.WebGLRenderer;
  private dirLight!: THREE.DirectionalLight;
  private fillLight!: THREE.DirectionalLight;
  private ambientLight!: THREE.AmbientLight;
  private hemisphereLight!: THREE.HemisphereLight;
  private ceilingBounceLight!: THREE.DirectionalLight;
  private floorFillLight!: THREE.DirectionalLight;
  private envMap: THREE.Texture | null = null;
  private algoGroup: THREE.Group | null = null;
  private algoPrevExposure: number | null = null;
  private algoGlassRestore: Array<{ mat: THREE.MeshStandardMaterial; color: number; opacity: number }> = [];
  private algoEnvMap: THREE.Texture | null = null;
  private staticEnvMap: THREE.Texture | null = null;
  private solarEnvMaps = new Map<number, THREE.Texture>();
  private iblEnabled = true;
  private sunlightEnabled = false;
  private interiorOnlyNightPreview = false;
  private lastState: { altitudeDeg: number; azimuthDeg: number; isNight: boolean } = {
    altitudeDeg: 60,
    azimuthDeg: 180,
    isNight: false,
  };

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.scene = scene;
    this.renderer = renderer;
  }

  setup(): void {
    this.scene.environmentIntensity = ENV_INTENSITY;
    this.setupSkybox();
    this.setupLights();
    this.setupShadows();
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
  }

  private setupSkybox(): void {
    this.staticEnvMap = this.generateEnvironment(STATIC_ENV_ALTITUDE);
    this.envMap = this.staticEnvMap;
    this.scene.environment = this.iblEnabled ? this.envMap : null;
  }

  /**
   * 等距柱状天空：上半球明亮、下半球暗，PMREM 后给 PBR 材质提供有方向的间接光。
   * 日照播放只按 10° 高度角换档，避免每帧重建 PMREM。
   */
  private generateEnvironment(altitudeDeg: number): THREE.Texture {
    const data = new Float32Array(ENV_WIDTH * ENV_HEIGHT * 4);
    const altitude = Math.max(0, Math.min(90, altitudeDeg));
    const daylight = 0.45 + 0.55 * Math.sin(altitude * Math.PI / 180);
    for (let y = 0; y < ENV_HEIGHT; y++) {
      const theta = ((y + 0.5) / ENV_HEIGHT) * Math.PI;
      const dirY = Math.cos(theta);
      for (let x = 0; x < ENV_WIDTH; x++) {
        const offset = (y * ENV_WIDTH + x) * 4;
        if (dirY >= 0) {
          const sky = (0.58 + 0.62 * Math.pow(dirY, 0.55)) * daylight;
          data[offset] = sky * 0.76;
          data[offset + 1] = sky * 0.9;
          data[offset + 2] = sky;
        } else {
          const ground = (0.08 + 0.10 * Math.pow(-dirY, 0.4)) * daylight;
          data[offset] = ground * 0.88;
          data[offset + 1] = ground * 0.97;
          data[offset + 2] = ground;
        }
        data[offset + 3] = 1;
      }
    }

    const texture = new THREE.DataTexture(data, ENV_WIDTH, ENV_HEIGHT, THREE.RGBAFormat, THREE.FloatType);
    texture.mapping = THREE.EquirectangularReflectionMapping;
    texture.colorSpace = THREE.LinearSRGBColorSpace;
    texture.needsUpdate = true;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envMap = pmrem.fromEquirectangular(texture).texture;
    pmrem.dispose();
    texture.dispose();
    return envMap;
  }

  private environmentForSolar(altitudeDeg: number): THREE.Texture {
    const bucket = Math.round(altitudeDeg / SOLAR_ENV_STEP_DEG) * SOLAR_ENV_STEP_DEG;
    let envMap = this.solarEnvMaps.get(bucket);
    if (!envMap) {
      envMap = this.generateEnvironment(bucket);
      this.solarEnvMaps.set(bucket, envMap);
    }
    return envMap;
  }

  private setupLights(): void {
    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.08);
    this.scene.add(this.ambientLight);

    this.hemisphereLight = new THREE.HemisphereLight(0xbcd8ff, 0xb4bcc4, HEMISPHERE_INTENSITY);
    this.scene.add(this.hemisphereLight);

    this.dirLight = new THREE.DirectionalLight(0xffffff, STATIC_SUN_INTENSITY);
    this.dirLight.position.set(12, 20, -8);
    this.dirLight.castShadow = true;
    this.scene.add(this.dirLight);

    this.fillLight = new THREE.DirectionalLight(0xe6eeff, FILL_INTENSITY);
    this.fillLight.position.set(0, 6, 12);
    this.scene.add(this.fillLight);

    this.ceilingBounceLight = new THREE.DirectionalLight(0xdce6ff, CEILING_BOUNCE_INTENSITY);
    this.ceilingBounceLight.position.set(0, -10, 0);
    this.scene.add(this.ceilingBounceLight);

    this.floorFillLight = new THREE.DirectionalLight(0xe6eeff, FLOOR_FILL_INTENSITY);
    this.floorFillLight.position.set(0, 20, 0);
    this.scene.add(this.floorFillLight);
  }

  private setupShadows(): void {
    this.dirLight.shadow.mapSize.set(4096, 4096);
    this.dirLight.shadow.bias = -0.001;
    const cam = this.dirLight.shadow.camera as THREE.OrthographicCamera;
    cam.left = -85;
    cam.right = 85;
    cam.top = 85;
    cam.bottom = -85;
    cam.near = 1;
    cam.far = 320;
    cam.updateProjectionMatrix();
  }

  setSolarState(pos: SolarStateInput): void {
    const light = computeLightState(pos.altitudeDeg);
    this.lastState = { altitudeDeg: pos.altitudeDeg, azimuthDeg: pos.azimuthDeg, isNight: light.isNight };
    this.applyCurrentState();
    this.requestShadowUpdate();
  }

  setSunlightEnabled(enabled: boolean): void {
    if (this.sunlightEnabled === enabled) return;
    this.sunlightEnabled = enabled;
    this.applyCurrentState();
    this.requestShadowUpdate();
  }

  /** Manual night lighting preview: disable all global illumination, even when solar simulation is off. */
  setInteriorOnlyNightPreview(enabled: boolean): void {
    if (this.interiorOnlyNightPreview === enabled) return;
    this.interiorOnlyNightPreview = enabled;
    this.applyCurrentState();
    this.requestShadowUpdate();
  }

  getSunlightEnabled(): boolean {
    return this.sunlightEnabled;
  }

  requestShadowUpdate(): void {
    this.renderer.shadowMap.needsUpdate = true;
  }

  private applySolarState(): void {
    const light = computeLightState(this.lastState.altitudeDeg);
    const dir = sunDirection(this.lastState.altitudeDeg, this.lastState.azimuthDeg);

    this.dirLight.visible = !light.isNight;
    this.dirLight.intensity = light.sunIntensity;
    this.dirLight.color.setHex(light.sunColorHex);
    this.dirLight.position.set(dir.x * SUN_RADIUS, Math.max(dir.y * SUN_RADIUS, 0.5), dir.z * SUN_RADIUS);
    if (light.isNight) {
      this.applyNightOnlyState();
    } else {
      this.ambientLight.intensity = light.ambientIntensity * AMBIENT_GAIN;
      this.hemisphereLight.intensity = HEMISPHERE_INTENSITY * Math.min(1, light.sunIntensity);
      this.hemisphereLight.color.setHex(0xbcd8ff);
      this.hemisphereLight.groundColor.setHex(0xb4bcc4);
      this.ceilingBounceLight.intensity = CEILING_BOUNCE_INTENSITY * Math.min(1, light.sunIntensity);
      this.ceilingBounceLight.color.setHex(0xdce6ff);
      this.floorFillLight.intensity = FLOOR_FILL_INTENSITY * Math.min(1, light.sunIntensity);
      this.envMap = this.environmentForSolar(this.lastState.altitudeDeg);
      this.scene.environment = this.iblEnabled ? this.envMap : null;
      this.fillLight.color.setHex(0xe6eeff);
      this.fillLight.intensity = FILL_INTENSITY;
      this.ambientLight.color.setHex(0xffffff);
    }
    this.scene.background = light.isNight ? NIGHT_BACKGROUND : DAY_BACKGROUND;
  }

  private applyCurrentState(): void {
    if (this.interiorOnlyNightPreview || this.lastState.isNight) {
      this.applyNightOnlyState();
    } else if (this.sunlightEnabled) {
      this.applySolarState();
    } else {
      this.applyStaticPreset();
    }
  }

  private applyNightOnlyState(): void {
    // This includes both real solar night and the explicit manual night preview.
    this.dirLight.visible = false;
    this.dirLight.intensity = 0;
    // 漫反射反弹近似：暖调低强度环境/半球光 + 自下而上的天花反弹光，
    // 让朝下面（扣板/边吊）收到墙地反弹的 3000K 暖光，不再全黑。
    this.ambientLight.intensity = NIGHT_BOUNCE_AMBIENT;
    this.ambientLight.color.setHex(0xffd9ae);
    this.hemisphereLight.intensity = NIGHT_BOUNCE_HEMISPHERE;
    this.hemisphereLight.color.setHex(0xffe6c4);
    this.hemisphereLight.groundColor.setHex(0xffcf9e);
    this.ceilingBounceLight.intensity = NIGHT_BOUNCE_CEILING;
    this.ceilingBounceLight.color.setHex(0xffd9ae);
    this.floorFillLight.intensity = 0;
    this.fillLight.color.setHex(0x7f8ab0);
    this.fillLight.intensity = 0;
    this.scene.environment = null;
    this.scene.background = NIGHT_BACKGROUND;
  }

  private applyStaticPreset(): void {
    this.dirLight.visible = true;
    this.dirLight.intensity = STATIC_SUN_INTENSITY;
    this.dirLight.color.setHex(0xffffff);
    this.dirLight.position.set(12, 20, -8);
    this.ambientLight.intensity = 0.08;
    this.hemisphereLight.intensity = HEMISPHERE_INTENSITY;
    this.hemisphereLight.color.setHex(0xbcd8ff);
    this.hemisphereLight.groundColor.setHex(0xb4bcc4);
    this.ceilingBounceLight.intensity = CEILING_BOUNCE_INTENSITY;
    this.ceilingBounceLight.color.setHex(0xdce6ff);
    this.floorFillLight.intensity = FLOOR_FILL_INTENSITY;
    this.ambientLight.color.setHex(0xffffff);
    this.fillLight.color.setHex(0xe6eeff);
    this.fillLight.intensity = FILL_INTENSITY;
    if (!this.staticEnvMap) this.staticEnvMap = this.generateEnvironment(STATIC_ENV_ALTITUDE);
    this.envMap = this.staticEnvMap;
    this.scene.environment = this.iblEnabled ? this.envMap : null;
    this.scene.background = DAY_BACKGROUND;
  }


  /** 算法日照：solar 定位 + Sky/CIE 天空 + PMREM 环境光 + 邻楼遮挡。返回太阳高度/方位供自检。 */
  applyAlgorithmicDaylight(input: AlgorithmicDaylightInput): {
    altitudeDeg: number; azimuthDeg: number; exposure: number;
    probesLux: { southWindow1m: number; diningTable: number; kitchenSink: number };
  } {
    const pos = getSolarPosition({ month: input.month, day: input.day, hour: input.hour, ...ALGO_LOCATION });
    const dir = sunDirection(pos.altitudeDeg, pos.azimuthDeg);
    const sunVec = new THREE.Vector3(dir.x, dir.y, dir.z);
    this.clearAlgorithmicDaylight();
    const group = new THREE.Group();
    group.name = 'ALGO_DAYLIGHT_TRIAL';
    // 遮挡体：只投阴影、不显形（材质 colorWrite/depthWrite 关），避免画面里出现灰盒子
    const occluderMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    const south = new THREE.Mesh(new THREE.BoxGeometry(140, 29, 14), occluderMat);
    south.position.set(ALGO_CENTER.x, 29 / 2, 9.8 + 32 + 7);
    const sw = new THREE.Mesh(new THREE.BoxGeometry(30, 58, 30), occluderMat);
    const swBearing = 217.5 * Math.PI / 180;
    sw.position.set(
      ALGO_CENTER.x + Math.sin(swBearing) * 45,
      58 / 2,
      ALGO_CENTER.z - Math.cos(swBearing) * 45
    );
    for (const m of [south, sw]) { m.castShadow = true; m.receiveShadow = false; group.add(m); }
    this.scene.add(group);
    this.algoGroup = group;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    if (input.sky === 'clear') {
      const sky = new Sky();
      sky.scale.setScalar(1000);
      const u = sky.material.uniforms;
      u.turbidity.value = ALGO_TURBIDITY;
      u.rayleigh.value = 0.6;
      u.mieCoefficient.value = 0.005;
      u.mieDirectionalG.value = 0.8;
      u.sunPosition.value.copy(sunVec);
      const skyScene = new THREE.Scene();
      skyScene.add(sky);
      this.algoEnvMap = pmrem.fromScene(skyScene, 0.04).texture;
      this.scene.background = null;
      this.scene.add(sky);
      group.add(sky);
      // 直射强度随高度角（大气质量近似），色温随高度角由 computeLightState 给
      const light = computeLightState(pos.altitudeDeg);
      this.dirLight.visible = pos.altitudeDeg > 0;
      this.dirLight.intensity = 3.2 * ALGO_GLAZING_FACTOR
        * Math.pow(Math.max(0, Math.sin(pos.altitudeDeg * Math.PI / 180)), 0.65);
      this.dirLight.color.setHex(light.sunColorHex);
    } else {
      // CIE 阴天天空：L(γ)=Lz*(1+2 sinγ)/3，γ=高度角；漫射照度标定 Lz 使室内阴天不黑不蓝
      this.algoEnvMap = this.generateOvercastEnvironment();
      // CIE阴天空灰白且为画面最亮区（盲审硬bug：阴天北窗仍蓝天）
      this.scene.background = new THREE.Color('#eef1f1');
      this.neutralizeGlassForOvercast();
      this.dirLight.visible = false;
      this.dirLight.intensity = 0;
    }
    pmrem.dispose();
    this.dirLight.position.set(
      ALGO_CENTER.x + dir.x * ALGO_SUN_RADIUS,
      Math.max(dir.y * ALGO_SUN_RADIUS, 1),
      ALGO_CENTER.z + dir.z * ALGO_SUN_RADIUS
    );
    this.dirLight.target.position.set(ALGO_CENTER.x, 0, ALGO_CENTER.z);
    this.scene.add(this.dirLight.target);
    // 漫射认遮挡（2027-01-02 业主定性 bug：PMREM/半球光无遮挡，天光穿楼板均匀抬亮顶面）：
    // PMREM 只留极低强度供镜面反射，室内漫射改由北/南窗 RectAreaLight 从窗口进入、
    // 向内衰减；半球光降为低强度墙地反弹。窗光强度/色温由天空状态驱动，非季节手调：
    // 晴天漫射 ∝ sqrt(sin高度角)，立面朝向因子 = 太阳水平方向与立面外法线点积；
    // 阴天 CIE 漫射两窗等强、中性微冷。
    this.scene.environment = this.algoEnvMap;
    this.scene.environmentIntensity = 0.04;
    if (this.algoPrevExposure === null) this.algoPrevExposure = this.renderer.toneMappingExposure;
    this.renderer.toneMappingExposure = ALGO_FIXED_EXPOSURE; // 固定EV，三图统一
    this.ambientLight.intensity = 0.03;
    this.ambientLight.color.setHex(0xffe9d2);
    this.hemisphereLight.intensity = 0.28;
    this.hemisphereLight.color.setHex(0xe9e2d4);
    this.hemisphereLight.groundColor.setHex(0xdccbb2);
    RectAreaLightUniformsLib.init();
    const sinAlt = Math.max(0, Math.sin(pos.altitudeDeg * Math.PI / 180));
    const horiz = Math.hypot(dir.x, dir.z) || 1;
    const northFacing = Math.max(0, -dir.z / horiz);
    const southFacing = Math.max(0, dir.z / horiz);
    const skyDiffuse = 3.96 * Math.sqrt(sinAlt);
    const facade = (facing: number) => skyDiffuse * (0.55 + 0.9 * facing);
    const skyColor = new THREE.Color(0xe7ecea);
    const sunColor = new THREE.Color(0xfff0da);
    const windows: Array<{ x: number; y: number; z: number; w: number; h: number; tx: number; ty: number; tz: number; facing: number }> = [
      // 厨房北落地玻璃 x7.5005..10.0755、0.15..2.201（openings.yaml win_kitchen_north）
      { x: 8.79, y: 1.18, z: -0.05, w: 2.575, h: 2.05, tx: 8.79, ty: 0.9, tz: 3.5, facing: northFacing },
      // 客厅南落地玻璃 z=9.80、通高2.8（living_south_curtain）
      { x: 9.0, y: 1.4, z: 9.65, w: 3.6, h: 2.7, tx: 9.0, ty: 1.1, tz: 5.0, facing: southFacing },
    ];
    const rectIntensities: number[] = [];
    for (const win of windows) {
      // 窗光乘综合透光折减0.45；RectAreaLight几何衰减使远端自然变暗，
      // 折减后远端厨房顶梁不再爆亮、夏至地板不大面积过亮（盲审指控2）
      const intensity = (input.sky === 'overcast' ? ALGO_OVERCAST_RECT_BASE : facade(win.facing))
        * ALGO_GLAZING_FACTOR;
      rectIntensities.push(intensity);
      const color = input.sky === 'overcast'
        ? new THREE.Color(0xe9edf0)
        : skyColor.clone().lerp(sunColor, win.facing * 0.75);
      const rect = new THREE.RectAreaLight(color, intensity, win.w, win.h);
      rect.position.set(win.x, win.y, win.z);
      rect.lookAt(win.tx, win.ty, win.tz);
      group.add(rect);
    }
    // 单次暖色漫反射反弹近似（盲审指控4）：强度随入窗总光量，向上补顶面、向下补地面，
    // 暗部不死黑；接触遮蔽由既有双尺度GTAO后期管线承担（enhanced渲染路径）。
    const meanRect = rectIntensities.reduce((a, b) => a + b, 0) / rectIntensities.length;
    this.ceilingBounceLight.intensity = 0.30 * meanRect;
    this.ceilingBounceLight.color.setHex(0xffe3c2);
    this.floorFillLight.intensity = 0.10 * meanRect;
    this.floorFillLight.color.setHex(0xffe9d2);
    this.fillLight.intensity = 0;
    this.lastState = { altitudeDeg: pos.altitudeDeg, azimuthDeg: pos.azimuthDeg, isNight: false };
    this.requestShadowUpdate();
    return {
      ...pos,
      exposure: ALGO_FIXED_EXPOSURE,
      probesLux: this.algoProbes(windows, rectIntensities, meanRect),
    };
  }

  /** 阴天把玻璃示意蓝中性化（存原值，clearAlgorithmicDaylight恢复），窗外读作CIE灰白天空。 */
  private neutralizeGlassForOvercast(): void {
    this.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial && m.transparent
          && m.color.b > m.color.r + 0.04 && !this.algoGlassRestore.some((r) => r.mat === m)) {
          this.algoGlassRestore.push({ mat: m, color: m.color.getHex(), opacity: m.opacity });
          m.color.setHex(0xe8ecec);
          m.opacity = Math.min(m.opacity, 0.18);
        }
      }
    });
  }

  /** 三个照度探针解析估算（相对量级，非实测）：窗面光 E≈I·A·cos/d²（近场d下限1.2m防奇点）+反弹项。 */
  private algoProbes(
    windows: Array<{ x: number; y: number; z: number; w: number; h: number }>,
    intensities: number[],
    meanRect: number,
  ): { southWindow1m: number; diningTable: number; kitchenSink: number } {
    const probe = (px: number, py: number, pz: number): number => {
      let e = 0.12 * meanRect; // 单次反弹项
      windows.forEach((win, i) => {
        const dx = px - win.x, dy = py - win.y, dz = pz - win.z;
        const d = Math.max(1.2, Math.hypot(dx, dy, dz));
        const cos = Math.min(1, Math.abs(dz) / d + 0.25);
        e += intensities[i] * win.w * win.h * cos / (d * d);
      });
      return Math.round(e * ALGO_PROBE_LUX_SCALE);
    };
    return {
      southWindow1m: probe(9.0, 0.75, 8.8),
      diningTable: probe(9.2, 0.75, 3.145),
      kitchenSink: probe(8.8, 0.9, 0.6),
    };
  }

  clearAlgorithmicDaylight(): void {
    for (const r of this.algoGlassRestore) { r.mat.color.setHex(r.color); r.mat.opacity = r.opacity; }
    this.algoGlassRestore = [];
    if (this.algoPrevExposure !== null) {
      this.renderer.toneMappingExposure = this.algoPrevExposure;
      this.algoPrevExposure = null;
    }
    if (this.algoGroup) {
      this.scene.remove(this.algoGroup);
      this.algoGroup.traverse((o) => {
        if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
      });
      this.algoGroup = null;
    }
    if (this.algoEnvMap) { this.algoEnvMap.dispose(); this.algoEnvMap = null; }
  }

  private generateOvercastEnvironment(): THREE.Texture {
    const data = new Float32Array(ENV_WIDTH * ENV_HEIGHT * 4);
    const Lz = 1.15; // 天顶亮度标定（相对值，配 environmentIntensity 0.9）
    for (let y = 0; y < ENV_HEIGHT; y++) {
      const theta = ((y + 0.5) / ENV_HEIGHT) * Math.PI; // 天顶角
      const sinGamma = Math.cos(theta); // sin(高度角)
      for (let x = 0; x < ENV_WIDTH; x++) {
        const offset = (y * ENV_WIDTH + x) * 4;
        let r: number, g: number, b: number;
        if (sinGamma >= 0) {
          const L = Lz * (1 + 2 * sinGamma) / 3;
          r = L * 0.96; g = L * 0.99; b = L * 1.02; // 阴天天光微冷，不发蓝
        } else {
          const ground = 0.22 * (1 + sinGamma);
          r = ground; g = ground * 0.98; b = ground * 0.94;
        }
        data[offset] = r; data[offset + 1] = g; data[offset + 2] = b; data[offset + 3] = 1;
      }
    }
    const texture = new THREE.DataTexture(data, ENV_WIDTH, ENV_HEIGHT, THREE.RGBAFormat, THREE.FloatType);
    texture.mapping = THREE.EquirectangularReflectionMapping;
    texture.colorSpace = THREE.LinearSRGBColorSpace;
    texture.needsUpdate = true;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envMap = pmrem.fromEquirectangular(texture).texture;
    pmrem.dispose();
    texture.dispose();
    return envMap;
  }

  toggleIBL(enabled: boolean): void {
    this.iblEnabled = enabled;
    const night = this.interiorOnlyNightPreview || this.lastState.isNight;
    this.scene.environment = enabled && !night ? this.envMap : null;
  }

  getLightingState(): { altitudeDeg: number; azimuthDeg: number; isNight: boolean; iblEnabled: boolean } {
    return { ...this.lastState, iblEnabled: this.iblEnabled };
  }

  dispose(): void {
    this.scene.environment = null;
    const maps = new Set<THREE.Texture>();
    if (this.staticEnvMap) maps.add(this.staticEnvMap);
    if (this.envMap) maps.add(this.envMap);
    for (const envMap of this.solarEnvMaps.values()) maps.add(envMap);
    for (const envMap of maps) envMap.dispose();
    this.solarEnvMaps.clear();
    this.staticEnvMap = null;
    this.envMap = null;
  }
}
