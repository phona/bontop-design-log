import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { AnalysisTools } from './AnalysisTools.js';

function furniture(material: THREE.Material, x: number, z: number): THREE.Group {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), material));
  return group;
}

function tools(): AnalysisTools {
  return new AnalysisTools(new THREE.Scene(), new THREE.PerspectiveCamera(), document.createElement('div'));
}

// 2026-12-06 玄关柜底灯带验收发现：房间内家具的 emissive 曾被一律 setHex(0x000000)，
// 家具自带的发光件（柜底 3500K 灯带）在浏览器里被静默清零，而 Node 侧配方测试仍是亮的。
describe('AnalysisTools furniture collision check keeps foreign emissive', () => {
  it('does not zero the emissive a furniture part brings itself', () => {
    const led = new THREE.MeshStandardMaterial({ color: '#ffd7a0', emissive: '#ffd7a0', emissiveIntensity: 2 });
    const subject = tools();
    subject.setRooms([{ x: 10, z: 3, width: 4, depth: 4 }]);
    subject.setFurnitureMeshes([furniture(led, 11.36, 3.38)]);
    subject.checkFurnitureCollisions();
    expect(led.emissive.getHexString()).toBe('ffd7a0');
    expect(led.emissiveIntensity).toBe(2);
    expect(subject.isPulsing()).toBe(false);
  });

  it('highlights furniture outside every room and restores its own emissive afterwards', () => {
    const led = new THREE.MeshStandardMaterial({ color: '#ffd7a0', emissive: '#ffd7a0', emissiveIntensity: 2 });
    const plain = new THREE.MeshStandardMaterial({ color: '#f2ede2' });
    const plainBaseIntensity = plain.emissiveIntensity;
    const ledGroup = furniture(led, 11.36, 3.38);
    const strayGroup = furniture(plain, 20, 20);
    const subject = tools();
    subject.setRooms([{ x: 10, z: 3, width: 4, depth: 4 }]);
    subject.setFurnitureMeshes([ledGroup, strayGroup]);
    subject.checkFurnitureCollisions();
    expect(plain.emissive.getHexString()).toBe('ff0000');
    expect(plain.emissiveIntensity).toBe(0.3);
    expect(led.emissive.getHexString()).toBe('ffd7a0');
    expect(subject.isPulsing()).toBe(true);

    strayGroup.position.set(10.5, 0, 3);
    subject.checkFurnitureCollisions();
    expect(plain.emissive.getHexString()).toBe('000000');
    expect(plain.emissiveIntensity).toBe(plainBaseIntensity);
    expect(led.emissive.getHexString()).toBe('ffd7a0');
    expect(led.emissiveIntensity).toBe(2);
    expect(subject.isPulsing()).toBe(false);
  });
});
