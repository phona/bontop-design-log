import { describe, it, expect } from 'vitest';

describe('HouseScene', () => {
  it('should read openings from room config, not hardcoded', async () => {
    const fs = await import('node:fs');
    const source = fs.readFileSync('./src/render/HouseScene.ts', 'utf8');
    expect(source).not.toContain("r.id === 'living_dining'");
    expect(source).not.toContain("r.id === 'south_balcony'");
  });
});

describe('HouseScene scene elements', () => {
  it('renders by declared type only — no curtain boolean, no position-based classification', async () => {
    const fs = await import('node:fs');
    const houseScene = fs.readFileSync('./src/render/HouseScene.ts', 'utf8');
    const sceneBuilder = fs.readFileSync('../shared/render/SceneBuilder.ts', 'utf8');
    expect(houseScene).not.toContain('userData.curtain');
    expect(houseScene).not.toContain('curtain?:');
    expect(sceneBuilder).toContain("case 'curtain_run'");
    expect(sceneBuilder).toContain("case 'shower_screen'");
    expect(sceneBuilder).toContain("case 'wall_run'");
    expect(sceneBuilder).toContain("element.type === 'wall'");
  });

  it('house.walls is no longer consumed — sceneElements is the only wall source', async () => {
    const fs = await import('node:fs');
    const source = fs.readFileSync('./src/render/HouseScene.ts', 'utf8');
    expect(source).not.toContain('house.walls');
    expect(source).toContain('sceneElements');
  });

  it('floor topic also retextures floor_region strips (corridor follows living floor, DEC-011)', async () => {
    const fs = await import('node:fs');
    const source = fs.readFileSync('./src/render/HouseScene.ts', 'utf8');
    expect(source).toContain('applyToFloorRegions');
  });

  it('uses the shared scene builder for glass and curtain geometry', async () => {
    const fs = await import('node:fs');
    const source = fs.readFileSync('./src/render/HouseScene.ts', 'utf8');
    expect(source).toContain("@shared/render/SceneBuilder");
    expect(source).not.toContain('private buildCurtainShape');
    expect(source).not.toContain('private renderCurtain');
  });

  it('surfaces furniture placement diagnostics from the build report (issue #98 PR-3)', () => {
    // 摆位声明解析失败的家具不会进场景：页面必须显形（DXF 导出与 verify:furniture 同口径失败）。
    // 行为断言在 tests/server/gbath-vanity-layout.test.ts（SceneBuildReport.placementDiagnostics）；
    // 这里锁页面接线：HouseScene 收报告 → getPlacementDiagnostics 暴露 → App 每次重建都报。
    const fs = require('node:fs') as typeof import('node:fs');
    const houseScene = fs.readFileSync('./src/render/HouseScene.ts', 'utf8');
    const app = fs.readFileSync('./src/App.ts', 'utf8');
    expect(houseScene).toContain('result.report.placementDiagnostics');
    expect(houseScene).toContain('getPlacementDiagnostics(): string[]');
    expect(app).toContain('this.houseScene.getPlacementDiagnostics()');
    expect(app).toContain('private reportPlacementDiagnostics(): void');
  });

  it('rect rooms (PlaneGeometry branch) rescale UV to meters — wood_plank worldSize assumption holds for all rooms', async () => {
    const fs = await import('node:fs');
    const source = fs.readFileSync('./src/render/HouseScene.ts', 'utf8');
    expect(source).toContain('scalePlaneUvToMeters');
  });

  it('curtain interior offset belongs to shared geometry', async () => {
    const fs = await import('node:fs');
    const source = fs.readFileSync('../shared/render/CurtainGeometry.ts', 'utf8');
    expect(source).toContain('offsetCurtainPointsInterior');
    expect(source).toContain('0.12');
  });
});

describe('HouseScene captureFloorPlan', () => {
  it('exposes a captureFloorPlan method that returns a Promise', async () => {
    const fs = await import('node:fs');
    const source = fs.readFileSync('./src/render/HouseScene.ts', 'utf8');
    expect(source).toContain('captureFloorPlan');
    expect(source).toMatch(/async\s+captureFloorPlan\s*\(\s*options\s*:\s*CaptureOptions\s*=\s*\{\s*\}\s*\)\s*:\s*Promise\s*<\s*string\s*>/);
    // 截图渲染 scene（灯光在 scene 上），默认隐藏 viewOnlyRoot/topicGroup，
    // 保证默认画面只含 HOUSE_EXPORT 内容且不是全黑。
    expect(source).toContain("this.renderer.render(this.scene, orthoCam)");
    expect(source).toContain('options.bounds ?? this.topDownLayoutBounds');
    expect(source).toContain("options.view === 'high-perspective'");
    expect(source).toContain('await this.whenReady()');
    expect(source).toContain('includeFurniture');
    expect(source).toContain('includeViewOnly');
  });
});

describe('HouseScene room audit capture', () => {
  it('keeps explicit guest-bath audit bounds and view options in the public API', async () => {
    const fs = await import('node:fs');
    const app = fs.readFileSync('./src/App.ts', 'utf8');
    expect(app).toContain('captureRoomAudit');
    expect(app).toContain('RoomAuditCaptureOptions');
  });

  it('draws the audit image from declared layout/config geometry with scene fallback', async () => {
    const fs = await import('node:fs');
    const source = fs.readFileSync('./src/render/HouseScene.ts', 'utf8');
    expect(source).toContain('this.auditSceneElements.find');
    expect(source).toContain('this.auditFurnishings.guest_bath');
    expect(source).toContain("candidate.id === 'multi_panel_sliding_door_gbath'");
    expect(source).toContain('multiPanelSlidingDoorGeometry');
    expect(source).not.toContain("points('gbath_west_glass_door')");
    expect(source).toContain("findAuditObject('gbath.vanity')");
    expect(source).toContain("findAuditObject('gbath.toilet')");
    expect(source).toContain('this.auditPlumbing');
    expect(source).toContain('toiletBox?.minX.toFixed(3)');
    expect(source).toContain('台盆正面${facingArrow[vanityFacing]}${facingName[vanityFacing]}');
    expect(source).toContain('马桶朝西');
    expect(source).toContain('花洒朝西');
    expect(source).toContain('三联动门 ${showerDoor.open ? \'开\' : \'关\'}态 · 东叠');
    expect(source).toContain('开态净空≈${openClearance.toFixed(3)}m');
    expect(source).toContain('东端叠收栈体');
    expect(source).toContain('const clamp =');
    expect(source).toContain("ctx.fillStyle = '#000000'");
    expect(source).toContain('ctx.measureText(text)');
    expect(source).toContain('width - margin - metrics.width / 2');
    expect(source).toContain('ctx.lineWidth = 18');
    expect(source).toContain('showerDoorGeometry.panels');
    expect(source).toContain('showerDoorGeometry.frameBand.aabb');
    expect(source).toContain('showerDoorGeometry.stack');
    expect(source).not.toContain('西侧开敞入口');
    expect(source).not.toContain('无门');
    expect(source).toContain('南墙 z=');
    expect(source).not.toContain('南侧开放边');
    expect(source).toContain('洁具朝向见平面标注');
    expect(source).toContain('北 ↑');
    expect(source).toContain('东 →');
    expect(source).toContain("'#075bd5'");
    expect(source).toContain("'#d97706'");
    expect(source).toContain('setLineDash');
  });
});

describe('HouseScene ceiling zones', () => {
  it('delegates ceiling zone construction to the shared scene builder without a browser fetch path', async () => {
    const fs = await import('node:fs');
    const source = fs.readFileSync('./src/render/HouseScene.ts', 'utf8');
    expect(source).toContain('parseSceneInput');
    expect(source).not.toContain('loadCeilingZones');
    expect(source).not.toContain("'/api/annotations/ceiling'");
    expect(source).not.toContain('buildCeilingZone');
  });

  it('transparent glass layers get fixed renderOrder to stop sort-flip flicker', async () => {
    const fs = await import('node:fs');
    const source = fs.readFileSync('./src/render/HouseScene.ts', 'utf8');
    expect(source).toContain('TRANSPARENT_RENDER_ORDER');
    expect(source).toContain('applyTransparentRenderOrder');
    expect(source).toContain("curtain_run: 10");
    expect(source).toContain("sliding_door: 14");
  });

  it('ceiling zone meshes follow the mode default: orbit and first-person show, top-down hides (2026-12-26 业主裁定)', async () => {
    const fs = await import('node:fs');
    const source = fs.readFileSync('./src/render/HouseScene.ts', 'utf8');
    // 旧规则「只有第一人称才画吊顶」作废：不得再出现按 first-person 单独判定的出口。
    expect(source).not.toContain("setCeilingVisible(mode === 'first-person')");
    expect(source).not.toContain("setCeilingVisible(this._mode === 'first-person')");
    // 模式切换与分区高亮关闭两处都走同一个按状态落地的函数；场景重建只落模式默认。
    expect(source.match(/this\.applyCeilingVisibility\(\);/g)).toHaveLength(2);
    expect(source).toContain('this.setCeilingVisible(this.ceilingVisibleByMode())');
    // 相机高过屋顶面自动不画吊顶：挂在轨道相机 change 事件上，不必切模式。
    expect(source).toContain('this.syncCeilingVisibilityForCamera();');
    // 透视开关与透视类图层收尾都复钳一次「透视在轨道模式生效就不画」（模式出口 + 暖通协调层 + 机电总览）。
    expect(source.match(/if \(this\.isCeilingXrayEffective\(\)\) this\.hideCeilingsForXray\(\);/g)?.length).toBeGreaterThanOrEqual(3);
  });
});

describe('HouseScene access panels (DEC-2026-10-27-R03)', () => {
  it('toggles panels via batcher + group visibility and highlights the served unit envelope', async () => {
    const fs = await import('node:fs');
    const source = fs.readFileSync('./src/render/HouseScene.ts', 'utf8');
    expect(source).toContain('toggleAccessPanel(panelObjectId: string)');
    expect(source).toContain('this.hvacEntityIndex.terminals.get(panelObjectId)');
    expect(source).toContain('this.batcher.setUnitVisible(panel, !open)');
    expect(source).toContain('this.hvacRenderer.highlightUnit(servesUnit)');
    expect(source).toContain('accessPanelOpen');
  });

  it('opens the HVAC layer with semi-transparent ceilings and restores the prior ceiling state on close', async () => {
    const fs = await import('node:fs');
    const source = fs.readFileSync('./src/render/HouseScene.ts', 'utf8');
    expect(source).toContain('hvacCeilingState');
    expect(source).toContain('this.setCeilingVisible(true, 0.22)');
    expect(source).toContain('this.setCeilingVisible(state.visible, state.opacity)');
  });

  it('App click branch opens panels and ensures the HVAC layer is visible', async () => {
    const fs = await import('node:fs');
    const app = fs.readFileSync('./src/App.ts', 'utf8');
    expect(app).toContain("target.objectId.includes(':terminal:access_')");
    expect(app).toContain('this.houseScene.toggleAccessPanel(target.objectId)');
    expect(app).toContain('if (!this.hvacCoordinationVisible) this.setHvacCoordinationVisible(true)');
  });
});
