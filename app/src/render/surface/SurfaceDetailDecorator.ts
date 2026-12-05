import * as THREE from 'three';
import { calibrateBoxUvToMeters, calibrateCylinderUvToMeters, calibrateLatheUvToMeters, calibrateRoundedBoxUvToMeters, type MetricScale } from './metric-uv.js';
import { furnitureSurfaceRule } from './furniture-surfaces.js';
import { SurfaceTextureLibrary, type SurfaceProcess } from './surface-textures.js';

const WALL_NORMAL_SCALE = 0.12;

function eachMaterial(mesh: THREE.Mesh, visit: (material: THREE.MeshStandardMaterial) => void): void {
  if (Array.isArray(mesh.material)) {
    for (const material of mesh.material) {
      if (material instanceof THREE.MeshStandardMaterial) visit(material);
    }
  } else if (mesh.material instanceof THREE.MeshStandardMaterial) {
    visit(mesh.material);
  }
}

function ancestorType(object: THREE.Object3D, key: 'type' | 'furnishingType'): string | undefined {
  let current: THREE.Object3D | null = object;
  while (current) {
    const value = current.userData?.[key];
    if (typeof value === 'string') return value;
    current = current.parent;
  }
  return undefined;
}

function isBatchedOrDynamic(object: THREE.Object3D): boolean {
  let current: THREE.Object3D | null = object;
  while (current) {
    const type = current.userData?.type;
    if (type === 'door' || type === 'electrical' || type === 'hvac') return true;
    if (typeof current.name === 'string' && (current.name.startsWith('electrical:') || current.name === 'HVAC_CONFIRMED_ENTITIES')) return true;
    current = current.parent;
  }
  return false;
}

/** 建场后的一次性体验层装饰；不新建 mesh、不改颜色/几何尺寸、不参与合批。 */
export class SurfaceDetailDecorator {
  private readonly textures = new SurfaceTextureLibrary();
  private readonly decorated = new WeakSet<THREE.MeshStandardMaterial>();
  private stats = { walls: 0, furnitureParts: 0, skipped: 0 };

  decorateScene(root: THREE.Object3D): void {
    this.stats = { walls: 0, furnitureParts: 0, skipped: 0 };
    if (typeof root.updateMatrixWorld === 'function') root.updateMatrixWorld(true);
    root.traverse((object) => {
      if (object instanceof THREE.Mesh) this.decorateMesh(object);
    });
  }

  /** 材质预演 copy 后重放：新 PBR 保留，纯色/图片材质按新表面重新挂细节。 */
  refreshMesh(mesh: THREE.Mesh): void {
    this.decorateMesh(mesh, true);
  }

  get snapshot(): Readonly<{ walls: number; furnitureParts: number; skipped: number; textureCount: number; estimatedMemoryMiB: number }> {
    return {
      ...this.stats,
      textureCount: this.textures.textureCount,
      estimatedMemoryMiB: this.textures.estimatedMemoryMiB,
    };
  }

  private decorateMesh(mesh: THREE.Mesh, afterPreview = false): void {
    const data = mesh.userData ?? {};
    if (data.inspectionLayer || data.inspectionVisibleOnly || isBatchedOrDynamic(mesh)) return;
    const objectType = data.type;
    const isWall = objectType === 'wall' || objectType === 'lintel' || objectType === 'wall_run';
    const furnitureType = ancestorType(mesh, 'furnishingType');
    const rule = furnitureSurfaceRule(furnitureType, data.materialRole);
    if (!isWall && !rule) return;
    if (rule && !this.calibrate(mesh)) {
      // capsule/tube 等没有可证明的米制展开，保留原材质，避免硬套出拉伸/摩尔纹。
      this.stats.skipped++;
      return;
    }

    let rejected = false;
    eachMaterial(mesh, (material) => {
      if (material.transparent || material.opacity < 1 || material.wireframe || typeof material.normalScale?.set !== 'function') {
        rejected = true;
        return;
      }
      if (!afterPreview && this.decorated.has(material)) return;
      if (isWall) {
        // wall 的 BoxGeometry 已由 SceneBuilder 标成米 UV；lintel/wall_run 在此补标。
        if (objectType !== 'wall') this.calibrate(mesh);
        this.apply(material, 'wall', WALL_NORMAL_SCALE, afterPreview);
      } else if (rule) {
        this.apply(material, rule.process, rule.normalScale, afterPreview);
      }
      this.decorated.add(material);
    });
    if (rejected) {
      this.stats.skipped++;
    } else if (isWall) {
      this.stats.walls++;
    } else if (rule) {
      this.stats.furnitureParts++;
    }
  }

  private calibrate(mesh: THREE.Mesh): boolean {
    if (typeof mesh.updateWorldMatrix === 'function') mesh.updateWorldMatrix(true, false);
    const scale = typeof mesh.getWorldScale === 'function'
      ? mesh.getWorldScale(new THREE.Vector3())
      : new THREE.Vector3(1, 1, 1);
    const metric: MetricScale = [scale.x, scale.y, scale.z];
    const geometry = mesh.geometry;
    if (calibrateBoxUvToMeters(geometry, metric)) return true;
    if (calibrateCylinderUvToMeters(geometry, metric)) return true;
    if (calibrateLatheUvToMeters(geometry, metric)) return true;
    if (calibrateRoundedBoxUvToMeters(geometry, metric)) return true;
    return geometry.userData.surfaceMetricUv === true;
  }

  private apply(material: THREE.MeshStandardMaterial, process: SurfaceProcess, normalScale: number, afterPreview: boolean): void {
    // 换到带完整 PBR 的瓷砖/木地板时，尊重新材质自己的法线与粗糙度。
    if (material.normalMap || material.roughnessMap) {
      material.userData.surfaceDetailProcess = 'preview-pbr';
      return;
    }
    const maps = this.textures.get(process);
    material.normalMap = maps.normalMap;
    material.roughnessMap = maps.roughnessMap;
    material.normalScale.set(normalScale, normalScale);
    material.userData.surfaceDetailProcess = process;
    material.needsUpdate = true;
  }

  dispose(): void {
    this.textures.dispose();
  }
}
