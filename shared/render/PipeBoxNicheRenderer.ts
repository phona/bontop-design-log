import * as THREE from 'three';
import type { PipeBoxElement } from './PipeBoxNicheGeometry.js';
import { setSceneObjectMetadata } from '../three-scene-geometry.js';
import type { PipeBoxNicheGeometry, PipeBoxWallGeometry } from './PipeBoxNicheGeometry.js';

const PIPE_BOX_TILE = 0xd8d0c4;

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
 * 正常视图包管/砌体柱：位置与尺寸只消费 PipeBoxNicheGeometry 的解算结果。
 * 无 niche = 一整块盒体；有 niche = 柱体拆成 4 块围合柱内空腔（空腔贯穿柱深，
 * 背面由宿主墙作背板，不画封板）。内壁/底板是柱体自身面，不再另铺零厚度面，
 * 避免与柱面共面 z-fighting；隔板是成品框构件，单独保留。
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

  const material = new THREE.MeshStandardMaterial({ color: PIPE_BOX_TILE, roughness: 0.82 });
  const centerAlong = (wall.alongStart + wall.alongEnd) / 2;

  const addBodyPiece = (alongFrom: number, alongTo: number, yBottom: number, yTop: number, part: string) => {
    const alongLength = alongTo - alongFrom;
    const height = yTop - yBottom;
    if (alongLength <= 1e-9 || height <= 1e-9) {
      throw new Error(`包管 ${box.id}: 柱体分块 ${part} 尺寸非正（along ${alongLength}, height ${height}）`);
    }
    const piece = new THREE.Mesh(new THREE.BoxGeometry(alongLength, height, wall.depth), material);
    const alongCenter = (alongFrom + alongTo) / 2;
    const face = {
      x: wall.frontCenter.x + wall.tangent.x * (alongCenter - centerAlong),
      z: wall.frontCenter.z + wall.tangent.z * (alongCenter - centerAlong),
    };
    piece.position.set(
      face.x + wall.normal.x * wall.depth / 2,
      (yBottom + yTop) / 2,
      face.z + wall.normal.z * wall.depth / 2,
    );
    piece.rotation.y = wall.rotationY;
    piece.castShadow = true;
    piece.receiveShadow = true;
    tagPipeBoxObject(piece, box, `pipe_box:${box.id}:body`, `body-${part}`);
    // setSceneObjectMetadata 会把 name 写成 objectId；分块名必须在 tag 之后再钉一次。
    piece.name = `pipe_box:${box.id}:body:${part}`;
    root.add(piece);
    return piece;
  };

  if (!niche) {
    addBodyPiece(wall.alongStart, wall.alongEnd, wall.bottom, wall.top, 'full');
  } else {
    addBodyPiece(wall.alongStart, niche.alongNorth, wall.bottom, wall.top, 'north');
    addBodyPiece(niche.alongSouth, wall.alongEnd, wall.bottom, wall.top, 'south');
    addBodyPiece(niche.alongNorth, niche.alongSouth, wall.bottom, niche.bottom, 'below');
    addBodyPiece(niche.alongNorth, niche.alongSouth, niche.top, wall.top, 'above');

    const nicheRoot = new THREE.Group();
    nicheRoot.name = `pipe_box:${box.id}:niche`;
    tagPipeBoxObject(nicheRoot, box, `pipe_box:${box.id}:niche`);
    nicheRoot.position.set(niche.center.x, (niche.bottom + niche.top) / 2, niche.center.z);
    nicheRoot.rotation.y = niche.rotationY;
    root.add(nicheRoot);

    if (niche.shelfThickness !== null) {
      const shelf = new THREE.Mesh(
        new THREE.BoxGeometry(niche.width, niche.shelfThickness, niche.depth),
        material,
      );
      shelf.name = `pipe_box:${box.id}:niche:shelf`;
      tagPipeBoxObject(shelf, box, `pipe_box:${box.id}:niche`, 'niche-shelf');
      shelf.name = `pipe_box:${box.id}:niche:shelf`;
      shelf.position.y = -niche.height / 2 + niche.layerHeights[0] + niche.shelfThickness / 2;
      shelf.castShadow = true;
      shelf.receiveShadow = true;
      nicheRoot.add(shelf);
    }
  }
  return root;
}
