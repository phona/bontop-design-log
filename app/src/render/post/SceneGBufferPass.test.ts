import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { SceneGBufferPass } from './SceneGBufferPass.js';

function makeRenderer() {
  const renders: Array<{
    cameraLayer: number;
    overrideType: string;
    overrideSide: number;
    exportVisible: boolean;
    platformVisible: boolean;
    overlayVisible: boolean;
    lineVisible: boolean;
    spriteVisible: boolean;
    glassLayer: number;
  }> = [];
  let target: THREE.WebGLRenderTarget | null = null;
  const renderer = {
    autoClear: true,
    getRenderTarget: () => target,
    setRenderTarget: vi.fn((next: THREE.WebGLRenderTarget | null) => { target = next; }),
    getClearAlpha: () => 1,
    getClearColor: (color: THREE.Color) => color.set(0x112233),
    setClearColor: vi.fn(),
    clear: vi.fn(),
    render: vi.fn((scene: THREE.Scene, camera: THREE.Camera) => {
      renders.push({
        cameraLayer: camera.layers.mask,
        overrideType: scene.overrideMaterial?.type ?? '',
        overrideSide: scene.overrideMaterial?.side ?? -1,
        exportVisible: exportMesh.visible,
        platformVisible: platform.visible,
        overlayVisible: overlay.visible,
        lineVisible: line.visible,
        spriteVisible: sprite.visible,
        glassLayer: glass.layers.mask,
      });
    }),
  } as unknown as THREE.WebGLRenderer;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const exportRoot = new THREE.Group();
  const exportMesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  const glass = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ transparent: true }));
  exportRoot.add(exportMesh, glass);
  const viewOnly = new THREE.Group();
  const platform = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  platform.userData.type = 'platform';
  const overlay = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  const line = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial());
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial());
  viewOnly.add(platform, overlay, line, sprite);
  scene.add(exportRoot, viewOnly);

  const pass = new SceneGBufferPass(scene, camera, 32, 16, [exportRoot], ['platform'], () => [glass]);
  return { pass, renderer, scene, camera, renders, exportMesh, platform, overlay, line, sprite, glass };
}

describe('SceneGBufferPass', () => {
  it('法线/深度目标启用 4× MSAA，保留 nearest 并解析深度', () => {
    const { pass } = makeRenderer();
    expect(pass.normalRenderTarget.samples).toBe(4);
    expect(pass.normalRenderTarget.resolveDepthBuffer).toBe(true);
    expect(pass.normalRenderTarget.texture.minFilter).toBe(THREE.NearestFilter);
    expect(pass.normalRenderTarget.texture.magFilter).toBe(THREE.NearestFilter);
    expect(pass.depthTexture.minFilter).toBe(THREE.NearestFilter);
    expect(pass.depthTexture.magFilter).toBe(THREE.NearestFilter);
    expect(pass.depthTexture.format).toBe(THREE.DepthFormat);
    expect(pass.depthTexture.type).toBe(THREE.UnsignedIntType);
  });

  it('只收录 exportRoot 与 platform；玻璃走独立 mask，不进法线/深度', () => {
    const fixture = makeRenderer();
    fixture.pass.render(fixture.renderer);
    expect(fixture.renders).toHaveLength(2);
    expect(fixture.renders[0]).toMatchObject({
      cameraLayer: 1,
      overrideType: 'MeshNormalMaterial',
      exportVisible: true,
      platformVisible: true,
      overlayVisible: false,
      lineVisible: false,
      spriteVisible: false,
      glassLayer: 4,
    });
    expect(fixture.renders[1]).toMatchObject({
      cameraLayer: 4,
      overrideType: 'MeshBasicMaterial',
      glassLayer: 4,
    });
  });

  it('渲染后恢复可见性、玻璃图层、相机图层与 renderer 状态', () => {
    const fixture = makeRenderer();
    const previousOverride = new THREE.MeshBasicMaterial();
    const previousBackground = new THREE.Color('#123456');
    fixture.scene.overrideMaterial = previousOverride;
    fixture.scene.background = previousBackground;
    fixture.pass.render(fixture.renderer);
    expect(fixture.exportMesh.visible).toBe(true);
    expect(fixture.platform.visible).toBe(true);
    expect(fixture.overlay.visible).toBe(true);
    expect(fixture.line.visible).toBe(true);
    expect(fixture.sprite.visible).toBe(true);
    expect(fixture.glass.layers.mask).toBe(1);
    expect(fixture.camera.layers.mask).toBe(1);
    expect(fixture.scene.overrideMaterial).toBe(previousOverride);
    expect(fixture.scene.background).toBe(previousBackground);
    expect(fixture.renderer.autoClear).toBe(true);
    expect(fixture.renderer.getRenderTarget()).toBeNull();
  });

  it('法线/深度预通道按双面渲染：法线朝上的单片吊顶板面从室内（背面）也写深度', () => {
    // 2026-12-26 业主：第一人称空调内机底下「全是空的」——slab 背面被 FrontSide 预通道剔除，
    // 腔内构件边线从吊顶底透出来。预通道的剔除必须与颜色通道（板面材质 DoubleSide）一致。
    const fixture = makeRenderer();
    fixture.pass.render(fixture.renderer);
    expect(fixture.renders[0].overrideSide).toBe(THREE.DoubleSide);
    expect(fixture.renders[1].overrideSide).toBe(THREE.DoubleSide);
  });

  it('原本隐藏的纳入对象不会在 G-buffer 中复活', () => {
    const fixture = makeRenderer();
    fixture.exportMesh.visible = false;
    fixture.pass.render(fixture.renderer);
    expect(fixture.renders[0].exportVisible).toBe(false);
    expect(fixture.exportMesh.visible).toBe(false);
  });
});
