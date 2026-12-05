import { parseOverlayFiles } from '../../server/overlay-merge.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseOverlay } from '../../server/overlay-merge.js';

function refs(element: { wall?: string; walls?: string[] }): string[] {
  return element.walls ?? (element.wall ? [element.wall] : []);
}

describe('curtain overlay coverage', () => {
  it('keeps required rooms and locks corrected wall ownership', () => {
    const overlay = parseOverlayFiles();
    const curtains = overlay.elements.filter((element) => element.type === 'curtain');
    const rooms = new Set(curtains.map((element) => element.room));
    for (const room of ['living_dining', 'master_bedroom', 'study', 'bedroom_se', 'bedroom_nw']) {
      assert.ok(rooms.has(room), `${room} must have a curtain`);
    }
    assert.ok(!rooms.has('kitchen'), 'kitchen must remain without curtains');

    const byId = new Map(curtains.map((element) => [element.id, element]));
    // curtain_master_west 只保留 w_west_upper 墙引用
    assert.deepEqual(refs(byId.get('curtain_master_west')!), ['w_west_upper']);
    // 2026-12-03 业主裁定删除洗漱区全套帘（布帘/百叶/磨砂层，写死 x=0 重标后悬在玻璃外）。
    assert.equal(byId.has('curtain_master_strip_fabric'), false, '洗漱区布帘已删');
    assert.equal(byId.has('curtain_mb_washbasin_blinds'), false, '洗漱区百叶已删');
    assert.equal(overlay.elements.some((element) => element.type === 'frosted_privacy'), false, '磨砂隐私层已删');
    assert.equal(byId.has('curtain_nw_west'), false);
    assert.deepEqual(refs(byId.get('curtain_nw_north')!), ['w_nw_north']);
    assert.deepEqual(refs(byId.get('curtain_mbath_corner')!), ['w_west_lower', 'w_west_ap', 'w_bath_north']);
  });
});
