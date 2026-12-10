import * as THREE from 'three';
import type { PipeBoxElement } from './PipeBoxNicheGeometry.js';
import { setSceneObjectMetadata } from '../three-scene-geometry.js';
import type { PipeBoxNicheGeometry, PipeBoxWallGeometry } from './PipeBoxNicheGeometry.js';

const PIPE_BOX_TILE = 0xd8d0c4;
const NICHE_INNER = 0xcfc7bb;

function tagPipeBoxObject(object: THREE.Object3D, box: PipeBoxElement, objectId: string, part?: string): void {
  setSceneObjectMetadata(object, 'pipe_box', objectId);
  object.userData = {
    ...object.userData,
    roomId: box.room,
    sourceObjectId: box.id,
    hostObjectId: box.id,
    ...(part ? { part } : {}),
  };
}

/**
 * 正常视图包管/壁龛：位置与尺寸只消费 PipeBoxNicheGeometry 的解算结果。
 * 壁龛不画封口面——host 墙作背板，只画底/顶/两侧零厚度内表面和已声明厚度的隔板。
 */
export function buildPipeBoxNicheNormal(
  box: PipeBoxElement,
  wall: PipeBoxWallGeometry,
  niche?: PipeBoxNicheGeometry,
): THREE.Group {
  if (box.niche && !niche) throw new Error(`包管 ${box.id}: 声明 niche 但缺共享几何 pre-pass，拒绝渲染`);
  const root = new THREE.Group();
  root.name = `pipe_box:${box.id}`;
  tagPipeBoxObject(root, box, `pipe_box:${box.id}`);

  const body = new THREE.Mesh(
    new THREE.BoxGeometry(wall.width, wall.top - wall.bottom, wall.depth),
    new THREE.MeshStandardMaterial({ color: PIPE_BOX_TILE, roughness: 0.82 }),
  );
  body.name = `pipe_box:${box.id}:body`;
  tagPipeBoxObject(body, box, `pipe_box:${box.id}`, 'pipe-box-body');
  body.name = `pipe_box:${box.id}:body`;
  body.position.set(wall.center.x, (wall.bottom + wall.top) / 2, wall.center.z);
  body.rotation.y = wall.rotationY;
  body.castShadow = true;
  body.receiveShadow = true;
  root.add(body);

  if (niche) {
    const nicheRoot = new THREE.Group();
    nicheRoot.name = `pipe_box:${box.id}:niche`;
    tagPipeBoxObject(nicheRoot, box, `pipe_box:${box.id}:niche`);
    nicheRoot.position.set(niche.center.x, (niche.bottom + niche.top) / 2, niche.center.z);
    nicheRoot.rotation.y = niche.rotationY;
    root.add(nicheRoot);
    addNicheSurface(nicheRoot, box, niche);
  }
  return root;
}

function addNicheSurface(root: THREE.Group, box: PipeBoxElement, niche: PipeBoxNicheGeometry): void {
  const objectId = `pipe_box:${box.id}:niche`;
  const material = new THREE.MeshStandardMaterial({
    color: NICHE_INNER,
    roughness: 0.86,
    side: THREE.DoubleSide,
  });
  const addPlane = (part: string, geometry: THREE.PlaneGeometry, position: [number, number, number], rotation: [number, number, number]) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `${objectId}:${part}`;
    tagPipeBoxObject(mesh, box, objectId, part);
    mesh.name = `${objectId}:${part}`;
    mesh.position.set(...position);
    mesh.rotation.x = rotation[0];
    mesh.rotation.y = rotation[1];
    mesh.rotation.z = rotation[2];
    mesh.receiveShadow = true;
    root.add(mesh);
  };
  addPlane('niche-bottom', new THREE.PlaneGeometry(niche.width, niche.depth), [0, -niche.height / 2, 0], [-Math.PI / 2, 0, 0]);
  addPlane('niche-top', new THREE.PlaneGeometry(niche.width, niche.depth), [0, niche.height / 2, 0], [-Math.PI / 2, 0, 0]);
  addPlane('niche-north-side', new THREE.PlaneGeometry(niche.depth, niche.height), [-niche.width / 2, 0, 0], [0, Math.PI / 2, 0]);
  addPlane('niche-south-side', new THREE.PlaneGeometry(niche.depth, niche.height), [niche.width / 2, 0, 0], [0, Math.PI / 2, 0]);

  if (niche.shelfThickness !== null) {
    const shelf = new THREE.Mesh(
      new THREE.BoxGeometry(niche.width, niche.shelfThickness, niche.depth),
      new THREE.MeshStandardMaterial({ color: PIPE_BOX_TILE, roughness: 0.82 }),
    );
    shelf.name = `${objectId}:shelf`;
    tagPipeBoxObject(shelf, box, objectId, 'niche-shelf');
    shelf.name = `${objectId}:shelf`;
    shelf.position.y = -niche.height / 2 + niche.layerHeights[0] + niche.shelfThickness / 2;
    shelf.castShadow = true;
    shelf.receiveShadow = true;
    root.add(shelf);
  }
}
