import * as THREE from 'three';
import { computeLightState, sunDirection } from '@shared/solar';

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
    this.dirLight.shadow.mapSize.set(2048, 2048);
    this.dirLight.shadow.bias = -0.001;
    const cam = this.dirLight.shadow.camera as THREE.OrthographicCamera;
    cam.left = -25;
    cam.right = 25;
    cam.top = 25;
    cam.bottom = -25;
    cam.near = 1;
    cam.far = 150;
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
