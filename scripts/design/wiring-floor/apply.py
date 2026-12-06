#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""走地整改落盘器（设计阶段沙盒用；开工时在新基线上重跑）。

输入：
  tmp/capture/wiring-20261205/spec.json  gen.py 产物 {remove: [...], upsert: [...]}
  scripts/design/wiring-floor/hand-spec.yaml  手写路线（与 spec.json 同形，可缺省）
  scripts/design/wiring-floor/point-spec.yaml 点位改动
  scripts/design/wiring-floor/topo-spec.yaml  回路改动与头注替换规格
输出：对 config/mep-hvac-coordination.yaml / config/electrical.yaml / config/electrical-topology.yaml
做文本级增删改（保留既有注释与排版），每个文件改完 safe_load 回读并与 spec 对账。

用法：python -I apply.py [--check] [routes|points|topology|all]
  --check 只打印将改什么，不写文件。
"""
import json, re, sys, copy
from pathlib import Path
import yaml

BASE = 'tmp/capture/wiring-20261205/'
SPEC_DIR = Path(__file__).resolve().parent
ROUTE_F = 'config/mep-hvac-coordination.yaml'
POINT_F = 'config/electrical.yaml'
TOPO_F = 'config/electrical-topology.yaml'
CHECK = '--check' in sys.argv
WHAT = [a for a in sys.argv[1:] if not a.startswith('--')] or ['all']
DATE_TAG = '2026-12-05 走地整改'


def q(s):
    """YAML 单引号标量。"""
    return "'" + str(s).replace("'", "''") + "'"


def yaml_scalar(v):
    """点位字段的值 → YAML 片段：字符串单引号、列表逐项单引号、布尔小写、其余 str。"""
    if isinstance(v, str): return q(v)
    if isinstance(v, list): return '[' + ', '.join(q(x) for x in v) + ']'
    if isinstance(v, bool): return 'true' if v else 'false'
    return str(v)


def flow(obj):
    """路线对象 → 单行 flow YAML（键序保持；不折行）。"""
    class D(yaml.SafeDumper):
        pass

    def str_presenter(dumper, data):
        if re.fullmatch(r'[A-Za-z0-9_.\-]+', data) and data not in ('y', 'Y', 'yes', 'Yes', 'YES', 'n', 'N', 'no', 'No', 'NO',
                                                                      'true', 'True', 'TRUE', 'false', 'False', 'FALSE',
                                                                      'on', 'On', 'ON', 'off', 'Off', 'OFF', 'null', 'Null', 'NULL') \
                and not re.fullmatch(r'[-+.0-9eE]+', data):
            return dumper.represent_scalar('tag:yaml.org,2002:str', data, style='')
        # 含 ': ' / ' #' / 首尾空白 / 中文标点的字符串一律单引号
        if '\n' not in data and not data.startswith("'") :
            return dumper.represent_scalar('tag:yaml.org,2002:str', data, style="'")
        return dumper.represent_scalar('tag:yaml.org,2002:str', data, style='"')

    D.add_representer(str, str_presenter)
    D.add_representer(float, lambda d, v: d.represent_float(round(v, 4)))
    return yaml.dump(obj, Dumper=D, default_flow_style=True, width=1000000, allow_unicode=True, sort_keys=False).strip()


# ---------------- 路线 ----------------
RID = re.compile(r"^\s*-\s*\{\s*[\"']?id[\"']?\s*:\s*[\"']?([A-Za-z0-9_.\-]+)[\"']?")


def route_id_of(line):
    if not re.match(r'^\s*-\s*\{', line):
        return None
    m = RID.match(line)
    return m.group(1) if m else None


def apply_routes():
    spec = json.load(open(BASE + 'spec.json'))
    remove = list(spec['remove']); upsert = list(spec['upsert'])
    try:
        hs = yaml.safe_load(open(SPEC_DIR / 'hand-spec.yaml')) or {}
        remove += hs.get('remove', []); upsert += hs.get('upsert', [])
    except FileNotFoundError:
        pass
    up_by_id = {r['id']: r for r in upsert}
    assert len(up_by_id) == len(upsert), 'upsert 内 id 重复'
    # hand-spec 允许同一 id 先 remove 再 upsert（原位改写）；纯 remove id 仍须消失。
    removed_ids = set(remove) - set(up_by_id)
    L = open(ROUTE_F).read().split('\n')
    ri = next(i for i, l in enumerate(L) if l.startswith('routes:'))
    out = []; existing = set(); last_strong = None; last_weak = None; replaced = 0; removed = 0; missing_remove = set(remove)
    weak_hdr = next((i for i in range(ri, len(L)) if L[i].lstrip().startswith('#') and '弱电' in L[i] and L[i].lstrip().startswith('# ====')), None)
    wet_hdr = next((i for i in range(ri, len(L)) if L[i].lstrip().startswith('#') and '给水' in L[i] and L[i].lstrip().startswith('# ====')), None)
    for i, l in enumerate(L):
        rid = route_id_of(l) if i > ri else None
        if rid:
            existing.add(rid)
            if rid in up_by_id:
                l = '  - ' + flow(up_by_id[rid]); replaced += 1; missing_remove.discard(rid)
            elif rid in removed_ids:
                removed += 1; missing_remove.discard(rid); continue
        out.append(l)
        if rid:
            if weak_hdr is not None and i < weak_hdr: last_strong = len(out) - 1
            elif wet_hdr is not None and i < wet_hdr: last_weak = len(out) - 1
    if missing_remove:
        raise SystemExit(f'路线：待删 id 在文件里找不到 {sorted(missing_remove)}（基线已变，拒绝继续）')
    new_strong = [r for r in upsert if r['id'] not in existing and r['layer'] == 'strong_power']
    new_weak = [r for r in upsert if r['id'] not in existing and r['layer'] == 'weak_power']
    new_other = [r for r in upsert if r['id'] not in existing and r['layer'] not in ('strong_power', 'weak_power')]
    assert not new_other, f'新增路线只认强/弱电层: {[r["id"] for r in new_other]}'
    if new_weak and last_weak is not None:
        out[last_weak + 1:last_weak + 1] = ['  - ' + flow(r) for r in new_weak]
    if new_strong and last_strong is not None:
        out[last_strong + 1:last_strong + 1] = ['  - ' + flow(r) for r in new_strong]
    text = '\n'.join(out)
    after = yaml.safe_load(text)
    ids = [r['id'] for r in after['routes']]
    assert len(ids) == len(set(ids)), '路线 id 重复'
    assert not (removed_ids & set(ids)), f'删后仍在: {removed_ids & set(ids)}'
    assert all(r['id'] in ids for r in upsert), 'upsert 有 id 未落'
    assert not ((new_strong or new_weak) and (last_strong is None or last_weak is None)), '找不到强/弱电分区标题，拒绝插入不完整路线'
    print(f'  路线：删 {removed} / 原位改写 {replaced} / 新增 强 {len(new_strong)} 弱 {len(new_weak)} → 共 {len(ids)} 条')
    if not CHECK:
        open(ROUTE_F, 'w').write(text)
    return ids


# ---------------- 点位 ----------------
def point_blocks(L):
    """顶层 `- id:` 块切片 → {id: (start, end_exclusive)}；块尾的注释/空行归下一块的前言。"""
    starts = [i for i, l in enumerate(L) if re.match(r'^- id: \S+', l)]
    res = {}
    for n, i in enumerate(starts):
        pid = re.match(r'^- id: (\S+)', L[i]).group(1)
        end = starts[n + 1] if n + 1 < len(starts) else len(L)
        e = end
        while e - 1 > i and (L[e - 1].strip() == '' or L[e - 1].startswith('#')): e -= 1
        res[pid] = (i, e)
    return res


def set_field(lines, key, value):
    """块内把 `  key: old` 改为 `  key: new`（保留行尾注释）；不存在则返回 False。"""
    for k, l in enumerate(lines):
        m = re.match(r'^  ' + re.escape(key) + r':.*?(\s+#.*)?$', l)
        if m and not l.startswith('    '):
            lines[k] = f'  {key}: {value}' + (m.group(1) or '')
            return True
    return False


def append_note(lines, sentence):
    """块内 note: "…" 末尾追加一句（写进引号内）。"""
    for k, l in enumerate(lines):
        m = re.match(r'^  note: "(.*)"\s*$', l)
        if m:
            body = m.group(1).rstrip()
            if DATE_TAG in body: return
            lines[k] = f'  note: "{body}；{sentence}"'
            return
        m = re.match(r"^  note: '(.*)'\s*$", l)
        if m:
            lines[k] = f"  note: '{m.group(1).rstrip()}；{sentence}'"
            return
        m = re.match(r'^  note: (.*)$', l)
        if m and not l.startswith('    '):
            lines[k] = f'  note: "{m.group(1).strip().strip(chr(34))}；{sentence}"'
            return
    raise SystemExit('note 行找不到')


def apply_points():
    ps = yaml.safe_load(open(SPEC_DIR / 'point-spec.yaml'))
    L = open(POINT_F).read().split('\n')
    before = {p['id']: p for p in yaml.safe_load('\n'.join(L))}
    n_set = 0; n_kind = 0; n_new = 0
    blocks = point_blocks(L)
    edits = []   # (start, end, new_lines)
    for o in ps.get('overrides', []):
        pid = o['id']
        if pid not in blocks: raise SystemExit(f'点位 {pid} 不在 electrical.yaml（基线已变，拒绝继续）')
        s, e = blocks[pid]; blk = L[s:e]
        cur = before[pid]
        st = o['set']
        kind_change = ('kind' in st) or ('wall' in st and cur.get('absolute'))
        if kind_change:
            new = ['- id: ' + pid]
            i = 1
            while i < len(blk) and blk[i].strip().startswith('#'): new.append(blk[i]); i += 1   # 保留块首注释
            for l in blk[i:]:
                if re.match(r'^  (absolute|x|z|host_intent):', l): continue
                new.append(l)
            b = new
            set_field(b, 'type', st.get('type', cur['type']))
            # wall / wall_side / along / face_offset 插在 room 行后
            ins = next((k for k, l in enumerate(b) if l.startswith('  room:')), 1) + 1
            b[ins:ins] = [f'  wall: {st["wall"]}', f'  wall_side: {st["wall_side"]}', f'  along: {st["along"]}', f'  face_offset: {st.get("face_offset", 0.04)}']
            set_field(b, 'host_intent', q(o.get('host_intent', cur.get('host_intent', ''))))
            append_note(b, o['why'])
            for k, v in st.items():
                if k in ('kind', 'wall', 'wall_side', 'type'): continue
                assert set_field(b, k, v), f'{pid}: 字段 {k} 不存在'
            edits.append((s, e, b)); n_kind += 1
        else:
            b = list(blk)
            for k, v in st.items():
                assert set_field(b, k, v), f'{pid}: 字段 {k} 不存在'
            # blocker_set（2026-12-06）：改点位自己 blocker 的子字段，值整体替换；行找不到或不唯一即拒绝。
            for k, v in o.get('blocker_set', {}).items():
                pat = re.compile(r'^    ' + re.escape(k) + r':.*$')
                hit = [i for i, l in enumerate(b) if pat.match(l)]
                assert len(hit) == 1, f'{pid}: blocker.{k} 行找不到或不唯一'
                b[hit[0]] = f'    {k}: {yaml_scalar(v)}'
            append_note(b, o['why'])
            edits.append((s, e, b)); n_set += 1
    # 新点位：插在 anchor 点位块之后
    for np_ in ps.get('new_points', []):
        pid = np_['id']
        if pid in blocks: raise SystemExit(f'点位 {pid} 已存在（不是干净基线，拒绝跳过新增）')
        anchor = np_.get('anchor_after')
        s, e = blocks[anchor]
        sp = np_['spec']
        b = ['', f'- id: {pid}', f'  status: {sp["status"]}', f'  room: {sp["room"]}', f'  wall: {sp["wall"]}', f'  wall_side: {sp["wall_side"]}',
             f'  along: {sp["along"]}', f'  face_offset: {sp["face_offset"]}', f'  type: {sp["type"]}', f'  height: {sp["height"]}', f'  count: {sp["count"]}',
             f'  note: "{sp["note"]}"']
        # extra（标量/列表字段，如 wireless）与 blocker（嵌套块）：2026-12-06 主卫浴霸无线面板起支持。
        assert '"' not in sp['note'], f'{pid}: note 含双引号，落盘会破引号'
        for k, v in sp.get('extra', {}).items():
            b.append(f'  {k}: {yaml_scalar(v)}')
        if 'blocker' in sp:
            b.append('  blocker:')
            for k, v in sp['blocker'].items():
                b.append(f'    {k}: {yaml_scalar(v)}')
        edits.append((e, e, b)); n_new += 1
    for s, e, b in sorted(edits, key=lambda t: -t[0]):
        L[s:e] = b
    text = '\n'.join(L)
    after = {p['id']: p for p in yaml.safe_load(text)}
    for o in ps.get('overrides', []):
        if o['id'] not in before: continue
        for k, v in o['set'].items():
            kk = k
            if kk == 'kind': continue
            if kk == 'wall_side': kk = 'wallSide'
            got = after[o['id']].get(k if k != 'wall_side' else 'wall_side')
            assert str(got) == str(v), f'{o["id"]}.{k}: 落盘值 {got!r} ≠ {v!r}'
    for np_ in ps.get('new_points', []):
        assert np_['id'] in after, f'新点位 {np_["id"]} 未落'
        for k, v in np_['spec'].get('extra', {}).items():
            assert after[np_['id']].get(k) == v, f'新点位 {np_["id"]}.{k} 未落'
        if 'blocker' in np_['spec']:
            got = after[np_['id']].get('blocker') or {}
            for k, v in np_['spec']['blocker'].items():
                assert got.get(k) == v, f'新点位 {np_["id"]}.blocker.{k} 未落'
    for o in ps.get('overrides', []):
        for k, v in o.get('blocker_set', {}).items():
            if o['id'] not in before: continue
            assert (after[o['id']].get('blocker') or {}).get(k) == v, f'{o["id"]}.blocker.{k} 未落'
    print(f'  点位：改值 {n_set} / 改定位方式 {n_kind} / 新增 {n_new} → 共 {len(after)} 个点位')
    if not CHECK:
        open(POINT_F, 'w').write(text)


# ---------------- 回路 / 控制 ----------------
def apply_topology():
    ts = yaml.safe_load(open(SPEC_DIR / 'topo-spec.yaml')) or {}
    L = open(TOPO_F).read().split('\n')
    before = yaml.safe_load('\n'.join(L))
    # 顶层分区
    sec = {l.split(':')[0]: i for i, l in enumerate(L) if re.match(r'^[a-z_]+:\s*$', l)}
    def item_range(start_idx, item_id):
        """在 start_idx 起的 `  - id: xxx` 条目里找 id，返回 [s, e)。"""
        s = next((i for i in range(start_idx, len(L)) if L[i] == f'  - id: {item_id}'), None)
        if s is None: return None
        e = s + 1
        while e < len(L) and not re.match(r'^  - id: ', L[e]) and not re.match(r'^[a-z_]+:\s*$', L[e]): e += 1
        while e - 1 > s and (L[e - 1].strip() == '' or L[e - 1].startswith('  #') or L[e - 1].startswith('#')): e -= 1
        return s, e
    edits = []
    n_new = n_patch = 0
    for c in ts.get('circuits', []) + ts.get('controls', []):
        is_c = 'circuits' in ts and c in ts['circuits']
        sec_key = 'circuits' if is_c else 'controls'
        base = sec[sec_key]
        end = min([i for k, i in sec.items() if i > base] + [len(L)])
        rng = item_range(base, c['id']) if base < end else None
        if rng is None:
            if 'anchor_after' not in c:
                raise SystemExit(f'回路/控制 {c["id"]} 不在 topology（基线已变，拒绝继续）')
            a = item_range(base, c['anchor_after'])
            blk = [f'  - id: {c["id"]}'] + [f'    {k}: {v if isinstance(v, str) and re.fullmatch(r"[A-Za-z0-9_.\-]+", v) else json.dumps(v, ensure_ascii=False) if not isinstance(v, list) else "[" + ", ".join(v) + "]"}' for k, v in c['block'].items()]
            edits.append((a[1], a[1], blk)); n_new += 1
            continue
        s, e = rng; blk = L[s:e]
        for k, v in c.get('set', {}).items():
            if isinstance(v, list):
                blk = [f'    {k}: [' + ', '.join(v) + ']' if re.match(r'^    ' + re.escape(k) + r':', l) else l for l in blk]
            else:
                blk = [f'    {k}: "{v}"' if re.match(r'^    ' + re.escape(k) + r':', l) else l for l in blk]
        if c.get('note_append'):
            for k, l in enumerate(blk):
                m = re.match(r'^    note: "(.*)"\s*$', l)
                if m:
                    blk[k] = f'    note: "{m.group(1).rstrip()}；{c["note_append"]}"'; break
                m = re.match(r"^    note: '(.*)'\s*$", l)
                if m:
                    blk[k] = f"    note: '{m.group(1).rstrip()}；{c['note_append']}'"; break
                m = re.match(r'^    note: (.*)$', l)
                if m:
                    blk[k] = f'    note: "{m.group(1).strip().strip(chr(34))}；{c["note_append"]}"'; break
        edits.append((s, e, blk)); n_patch += 1
    for s, e, b in sorted(edits, key=lambda t: -t[0]):
        L[s:e] = b
    text = '\n'.join(L)
    after = yaml.safe_load(text)
    for c in ts.get('circuits', []):
        got = next((x for x in after['circuits'] if x['id'] == c['id']), None)
        if got is None: continue
        for k, v in c.get('set', {}).items(): assert got.get(k) == v, f'{c["id"]}.{k}: {got.get(k)!r} ≠ {v!r}'
    print(f'  回路/控制：原位改 {n_patch} / 新增 {n_new} → 回路 {len(after["circuits"])} 条、控制 {len(after["controls"])} 组')
    if not CHECK:
        open(TOPO_F, 'w').write(text)


# ---------------- 头注（规格驱动，按落盘后的机器条目数渲染） ----------------
def apply_header_replacements():
    ts = yaml.safe_load(open(SPEC_DIR / 'topo-spec.yaml')) or {}
    rules = ts.get('header_replacements', {})
    if not rules: return
    values = {
        'route_count': len(yaml.safe_load(open(ROUTE_F))['routes']),
        'point_count': len(yaml.safe_load(open(POINT_F))),
        'circuit_count': len(yaml.safe_load(open(TOPO_F))['circuits']),
    }
    for path, items in rules.items():
        text = open(path).read()
        for rule in items:
            if 'pattern' in rule:
                replacement = rule['replacement'].format(**values)
                text, n = re.subn(rule['pattern'], replacement, text)
                assert n == rule.get('expect_matches', 1), f'{path}: 头注规则 {rule["pattern"]!r} 命中 {n} 次，期望 {rule.get("expect_matches", 1)}'
            elif 'anchor' in rule:
                if rule['once'] not in text:
                    assert rule['anchor'] in text, f'{path}: 头注锚点不存在 {rule["anchor"]!r}'
                    text = text.replace(rule['anchor'], rule['anchor'] + rule['append'].format(**values), 1)
        if not CHECK:
            open(path, 'w').write(text)


if 'routes' in WHAT or 'all' in WHAT: apply_routes()
if 'points' in WHAT or 'all' in WHAT: apply_points()
if 'topology' in WHAT or 'all' in WHAT: apply_topology()
apply_header_replacements()
print('  （--check：未写文件）' if CHECK else '  已写文件')
