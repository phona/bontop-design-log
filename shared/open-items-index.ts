/**
 * config/open-items.yaml 的机器可读索引（门禁用）。
 *
 * 为什么需要它：AGENTS.md 决策铁律第 1 条把「无属主对象的未决项」放进
 * config/open-items.yaml（owner=业主、trigger=业主决定）。门禁要能区分两种情况：
 *
 *   ① **已登记的待决缺陷**（如客房窗帘装不上、儿童房家具挂玻璃幕墙）——由业主定位置，
 *      门禁只报 warning 并把 open-item id 指出来，不阻塞；
 *   ② **新冒出来的同类缺陷**——没有属主、没有 owner、没有触发条件，按铁律就是
 *      「等于没写」，必须当 error 拦下，逼那次决定显式发生。
 *
 * 口径：`object_ids` 是本文件的结构化字段（条目自带的机器可读对象清单），
 * 与 `carrier`（人读的落点路径）并存：门禁只认 object_ids，不做散文匹配。
 * 条目没写 object_ids → 该条目对本门禁不构成登记（保守：宁可当新缺陷报出来）。
 */

import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';

export interface OpenItemEntry {
  id: string;
  subject: string;
  owner: string | string[];
  trigger: string;
  current_state?: string;
  needs?: string;
  reversal: string;
  carrier?: string;
  legacy_ref?: string;
  /** 机器可读：本条覆盖的对象 id（构件 id / 家具 id / 电气点 id / 吊顶分区 id）。 */
  object_ids?: string[];
}

export const OPEN_ITEMS_PATH = 'config/open-items.yaml';

/** 文件头声明的必带四样（subject / owner / trigger / reversal），缺一条即抛错。 */
export const REQUIRED_OPEN_ITEM_FIELDS = ['subject', 'owner', 'trigger', 'reversal'] as const;

/**
 * 读全部未决项；文件缺失或解析失败一律抛错（不许静默当成「没有未决项」）。
 * 逐条校验必带四样——AGENTS.md 决策铁律第 1 条：没有 owner 与触发条件的未决项等于没写。
 */
export function loadOpenItems(path: string = OPEN_ITEMS_PATH): OpenItemEntry[] {
  const parsed = load(readFileSync(path, 'utf8')) as { items?: OpenItemEntry[] };
  const items = parsed.items ?? [];
  for (const item of items) {
    const missing = REQUIRED_OPEN_ITEM_FIELDS.filter((field) => {
      const value = item[field];
      return value === undefined || value === null || value === '';
    });
    if (missing.length > 0) {
      throw new Error(`未决项 ${item.id} 缺必带字段：${missing.join('、')}（无 owner 与触发条件的未决项等于没写，见 AGENTS.md 决策铁律第 1 条）`);
    }
  }
  return items;
}

/**
 * 对象 id → 承载它的未决项。一个对象可被多条未决项覆盖（取第一条），
 * 但登记口径是「有没有」，不是「哪一条」——门禁只需要知道它已在案。
 */
export function openItemByObjectId(items: OpenItemEntry[]): Map<string, OpenItemEntry> {
  const index = new Map<string, OpenItemEntry>();
  for (const item of items) {
    for (const id of item.object_ids ?? []) {
      if (!index.has(id)) index.set(id, item);
    }
  }
  return index;
}

/** 一行说明，给门禁输出用（owner/trigger 是铁律要求带齐的两样）。 */
export function describeOpenItem(item: OpenItemEntry): string {
  const owner = Array.isArray(item.owner) ? item.owner.join('、') : item.owner;
  return `open-items ${item.id}（owner=${owner}；trigger=${item.trigger}）`;
}
