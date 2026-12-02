import assert from 'node:assert';
import { describe, it } from 'node:test';
import { ProjectCatalog } from '../../server/project-catalog.js';

describe('model-geometry layout matches floor plan', () => {
  it('has expected rooms with approximate floor-plan dimensions', () => {
    const catalog = ProjectCatalog.load('.');
    const rooms = catalog.getRooms();
    const byId = new Map(rooms.map(r => [r.id, r]));

    assert(byId.has('master_bedroom'));
    const master = byId.get('master_bedroom')!;
    assert(master.width >= 4.0 && master.width <= 4.4, 'master width ~4.2m');
    assert(master.depth >= 7.3 && master.depth <= 7.9, 'master depth ~7.61m (2026-08-25 台盆外移，含套间条带；2026-11-30 阶段 2 重标：南墙 z 2.86→2.6025、北墙 9.80→9.61，深 6.94→7.0075；2026-12-02 设计移墙：主卫南墙 z 2.6025→2.0025 北移 600mm，深 7.0075→7.6075)');

    assert(byId.has('living_dining'));
    const living = byId.get('living_dining')!;
    assert(living.width >= 5.8 && living.width <= 6.6, 'living width ~6.2m');

    assert(living.depth >= 7.6 && living.depth <= 8.4, 'living depth ~8.2m (DEC-021 餐厅带扩至 z:[2.40,9.80]；2026-11-30 阶段 2 重标：厨房北带算厨房、客餐厅南界北移至 z=2.155，深 7.44→8.2325)');

    assert(byId.has('kitchen'));
    const kitchen = byId.get('kitchen')!;
    assert(kitchen.width >= 3.4 && kitchen.width <= 3.8, 'kitchen width ~3.6m');
    assert(kitchen.depth >= 2.4 && kitchen.depth <= 3.0, 'kitchen depth ~2.76m (DEC-021 南界 z=2.4；2026-11-30 阶段 2 重标：厨房北带算厨房、北墙柜线北移 1.165m，深 2.55→2.7625)');

    assert(byId.has('balcony'));
    const balcony = byId.get('balcony')!;
    assert(balcony.depth >= 1.5 && balcony.depth <= 1.75, 'balcony (生活阳台) depth ~1.60m（2026-11-30 阶段 2 重标：边界 x[5.8005,7.4005] z[−0.16,1.4475]，深 1.4475−(−0.16)=1.6075）');

    assert(byId.has('entry_garden'));
    const entry = byId.get('entry_garden')!;
    assert(entry.width >= 3.8 && entry.width <= 4.3, 'entry garden width ~4.05m (x:[11.6054,15.6504]；2026-11-30 阶段 2 重标：入户西墙 w_ent_west 中线 11.11→10.9855，宽 15.6504−11.6054=4.045)');
  });
});
