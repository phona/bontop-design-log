import * as THREE from 'three';

const GLASS_COLOR = 0x88ccff;
const GLASS_OPACITY = 0.6;

interface GlassTransmissionSpec {
  transmission: number;
  ior: number;
  thickness: number;
  attenuationDistance: number;
}

/** Browser-only material factory for presentation-specific procedural materials. */
export class BrowserSceneMaterials {
  private flutedGlassTexture: THREE.CanvasTexture | null = null;
  private flutedGlassColorTexture: THREE.CanvasTexture | null = null;
  private blindSlatTexture: THREE.CanvasTexture | null = null;
  // transmission>0 会让 three.js 每帧把整帧不透明场景先渲进 transmission render target
  // （全场景画两遍，draw call 翻倍），默认走 opacity 快路径，高保真仅在导出/取证时开启。
  private glassHighFidelity = false;
  private glassRegistry = new Map<THREE.MeshPhysicalMaterial, GlassTransmissionSpec>();

  get glassHighFidelityEnabled(): boolean {
    return this.glassHighFidelity;
  }

  setGlassHighFidelity(enabled: boolean): void {
    this.glassHighFidelity = enabled;
    for (const [material, spec] of this.glassRegistry) {
      this.applyGlassMode(material, spec);
    }
  }

  // 场景重建时旧玻璃材质随 mesh 一起销毁，注册表同步清空防泄漏。
  clearGlassRegistry(): void {
    this.glassRegistry.clear();
  }

  private registerGlass(material: THREE.MeshPhysicalMaterial, spec: GlassTransmissionSpec): THREE.MeshPhysicalMaterial {
    this.glassRegistry.set(material, spec);
    this.applyGlassMode(material, spec);
    return material;
  }

  private applyGlassMode(material: THREE.MeshPhysicalMaterial, spec: GlassTransmissionSpec): void {
    if (this.glassHighFidelity) {
      material.transmission = spec.transmission;
      material.ior = spec.ior;
      material.thickness = spec.thickness;
      material.attenuationDistance = spec.attenuationDistance;
    } else {
      material.transmission = 0;
    }
    material.needsUpdate = true;
  }

  makeFrostedPrivacyMaterial(): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
      color: 0xe8edf0,
      transparent: true,
      opacity: 0.62,
      roughness: 0.95,
      metalness: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
  }

  makeLowEGlassMaterial(): THREE.MeshPhysicalMaterial {
    return this.registerGlass(new THREE.MeshPhysicalMaterial({
      color: GLASS_COLOR,
      transparent: true,
      opacity: GLASS_OPACITY,
      roughness: 0.12,
      metalness: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    }), { transmission: 0.92, ior: 1.5, thickness: 0.02, attenuationDistance: 0.5 });
  }

  makeWindowGlassMaterial(): THREE.MeshPhysicalMaterial {
    // 窗户玻璃只走注册表的 opacity 快路径；即使开启高保真也不启用 transmission。
    return this.registerGlass(new THREE.MeshPhysicalMaterial({
      color: GLASS_COLOR,
      transparent: true,
      opacity: GLASS_OPACITY,
      roughness: 0.12,
      metalness: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    }), { transmission: 0, ior: 1.5, thickness: 0.018, attenuationDistance: 0.5 });
  }

  makeShowerScreenMaterial(): THREE.MeshPhysicalMaterial {
    return this.registerGlass(new THREE.MeshPhysicalMaterial({
      color: 0xdff4ff,
      transparent: true,
      opacity: 0.24,
      roughness: 0.08,
      metalness: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    }), { transmission: 0.96, ior: 1.5, thickness: 0.012, attenuationDistance: 1 });
  }

  // tint/opacity 缺省为淡蓝 GLASS_COLOR / 0.6（家具屏风与玄关长虹镜）；口袋门玻璃另传 opacity 0.35，
  // 与 shared 默认 glassMaterial（0.32）对齐、半透，色相不动（不改玻璃颜色）。
  makeFlutedGlassMaterial(paneWidth: number, tint: number = GLASS_COLOR, opacity: number = GLASS_OPACITY): THREE.MeshPhysicalMaterial {
    if (!this.flutedGlassTexture) {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 4;
      const context = canvas.getContext('2d');
      if (!context) {
        return this.registerGlass(new THREE.MeshPhysicalMaterial({
          color: tint,
          transparent: true,
          opacity,
          roughness: 0.05,
          metalness: 0,
          side: THREE.DoubleSide,
        }), { transmission: 0.92, ior: 1.5, thickness: 0.02, attenuationDistance: 0.5 });
      }
      const period = 32;
      for (let x = 0; x < canvas.width; x++) {
        const t = (x % period) / period;
        const value = Math.round(128 + 110 * Math.sin(t * Math.PI * 2));
        context.fillStyle = `rgb(${value},${value},${value})`;
        context.fillRect(x, 0, 1, canvas.height);
      }
      this.flutedGlassTexture = new THREE.CanvasTexture(canvas);
      this.flutedGlassTexture.wrapS = THREE.RepeatWrapping;
      // 2026-12-11 竖纹可读性：roughnessMap/bumpMap 在本仓扁平光照下几乎不显形，
      // 截图里竖纹看不见（只剩半透）。另建一幅同相位浅色带 map（亮度约 0.82–1.0，
      // 只调明暗、不改色相），让竖纹在色块渲染里直接读出来；仍是程序化色块，不做写实。
      const colorCanvas = document.createElement('canvas');
      colorCanvas.width = 256;
      colorCanvas.height = 4;
      const colorContext = colorCanvas.getContext('2d');
      if (colorContext) {
        for (let x = 0; x < colorCanvas.width; x++) {
          const t = (x % period) / period;
          const value = Math.round(232 + 23 * Math.sin(t * Math.PI * 2));
          colorContext.fillStyle = `rgb(${value},${value},${value})`;
          colorContext.fillRect(x, 0, 1, colorCanvas.height);
        }
        this.flutedGlassColorTexture = new THREE.CanvasTexture(colorCanvas);
        this.flutedGlassColorTexture.wrapS = THREE.RepeatWrapping;
        this.flutedGlassColorTexture.colorSpace = THREE.SRGBColorSpace;
      }
    }

    const stripes = this.flutedGlassTexture.clone();
    stripes.needsUpdate = true;
    stripes.repeat.x = Math.max(1, Math.round(paneWidth / 0.012));
    const material = this.registerGlass(new THREE.MeshPhysicalMaterial({
      color: tint,
      transparent: true,
      opacity,
      roughness: 0.05,
      metalness: 0,
      side: THREE.DoubleSide,
    }), { transmission: 0.92, ior: 1.5, thickness: 0.02, attenuationDistance: 0.5 });
    material.roughness = 0.5;
    material.roughnessMap = stripes;
    material.bumpMap = stripes;
    material.bumpScale = 0.3;
    if (this.flutedGlassColorTexture) {
      const colorStripes = this.flutedGlassColorTexture.clone();
      colorStripes.needsUpdate = true;
      colorStripes.repeat.x = stripes.repeat.x;
      material.map = colorStripes;
    }
    return material;
  }

  makeSheerMaterial(): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
      color: 0xf5f2ea,
      transparent: true,
      opacity: 0.35,
      roughness: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
  }

  makeBlackoutMaterial(): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
      color: 0xcfc8ba,
      roughness: 0.95,
      side: THREE.DoubleSide,
    });
  }

  makeBlindMaterial(elementHeight = 2.8): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({
      color: 0xdfe3e6,
      transparent: true,
      opacity: 0.75,
      roughness: 0.6,
      metalness: 0.2,
      side: THREE.DoubleSide,
    });
    if (!this.blindSlatTexture) {
      const canvas = document.createElement('canvas');
      canvas.width = 8;
      canvas.height = 64;
      const context = canvas.getContext('2d');
      if (context) {
        // 单片叶片周期：上部叶面带轻微纵向渐变（拟叶片微弧），底部深色缝隙线
        const gradient = context.createLinearGradient(0, 0, 0, 54);
        gradient.addColorStop(0, '#f2f4f6');
        gradient.addColorStop(0.7, '#d4d8dc');
        gradient.addColorStop(1, '#b8bdc3');
        context.fillStyle = gradient;
        context.fillRect(0, 0, 8, 54);
        context.fillStyle = '#7d838a';
        context.fillRect(0, 54, 8, 10);
        this.blindSlatTexture = new THREE.CanvasTexture(canvas);
        this.blindSlatTexture.wrapT = THREE.RepeatWrapping;
        this.blindSlatTexture.colorSpace = THREE.SRGBColorSpace;
      }
    }
    if (this.blindSlatTexture) {
      // 挤出几何侧面 v 以米为单位：按 ~5cm 视觉叶距重复（deployed 与 gathered 共用，收拢带叶片压缩属合理表现）
      const stripes = this.blindSlatTexture.clone();
      stripes.needsUpdate = true;
      stripes.repeat.y = Math.max(1, Math.round(elementHeight / 0.05));
      material.map = stripes;
      material.bumpMap = stripes;
      material.bumpScale = 0.15;
    }
    return material;
  }

  dispose(): void {
    this.flutedGlassTexture?.dispose();
    this.flutedGlassTexture = null;
    this.flutedGlassColorTexture?.dispose();
    this.flutedGlassColorTexture = null;
    this.blindSlatTexture?.dispose();
    this.blindSlatTexture = null;
    this.glassRegistry.clear();
  }
}

