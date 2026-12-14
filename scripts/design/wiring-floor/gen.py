# 走地路线生成器（整改方案过程物；只读 config，产出 spec.json 供 apply.py 落盘）。
# 用法：python gen.py   （cwd = 仓根；先跑 dump.ts / dump-bays.ts 导出 routes.json / bays.json）
#
# 设计口径（2026-12-05 业主放行的整改方案）：
#   - 每个回路一棵走地树：电箱落地 → 垫层（y=0.02）正交网格 → 各插座墙位竖升；支线从上游插座串联（from/to 都是点位 id）。
#   - 避让：墙体（含幕墙）禁行、卫生间/阳台/入户花园/电梯井禁行、排水管 0.14 禁交、与给水管平行 <0.30 禁走（垂直交叉可）、
#     剪力墙 0.30 内加代价；门洞两端各留 0.16m 禁行（穿点离门框 ≥0.15）。
#   - 转弯代价 0.5m：少拐弯、不出网格台阶。
#   - 弱电另算一棵树：与强电树 0.30 内加代价，弱电箱出线先沿墙面南移 0.30 再落地。
import json, math, heapq, yaml, collections
from pathlib import Path

BASE = 'tmp/capture/wiring-20261205/'
SPEC_DIR = Path(__file__).resolve().parent
J = json.load(open(BASE + 'routes.json'))
RJ = {r['id']: r for r in J['routes']}
GEO = yaml.safe_load(open('config/layout/model-geometry.yaml'))
CFG = yaml.safe_load(open('config/mep-hvac-coordination.yaml'))
TOPO = yaml.safe_load(open('config/electrical-topology.yaml'))
PSPEC = yaml.safe_load(open(SPEC_DIR / 'point-spec.yaml'))
BAYS = [b for b in json.load(open(BASE + 'bays.json')) if b['depth'] > 0.2]
V = {v['id']: (v['x'], v['z']) for v in GEO['vertices']}
WALLS = J['walls']
WBY = {w['id']: w for w in WALLS}

C = 0.05
X0, X1, Z0, Z1 = -0.3, 16.8, -1.7, 10.0
NX = int(round((X1 - X0) / C)) + 1
NZ = int(round((Z1 - Z0) / C)) + 1
def ci(x): return int(round((x - X0) / C))
def cj(z): return int(round((z - Z0) / C))
def cx(i): return round(X0 + i * C, 3)
def cz(j): return round(Z0 + j * C, 3)
blocked = bytearray(NX * NZ)
wet = bytearray(NX * NZ)
wdir = bytearray(NX * NZ)      # 1 = 附近有沿 x 的给水管（禁沿 x 走）；2 = 沿 z
pen = [0.0] * (NX * NZ)
TURN = 0.5
DEBUG = False
DOOR_MARGIN = 0.16
WATER_PARALLEL = 0.30
FLOOR_Y = 0.02
SHAFT = {'x': 10.8655, 'z': 2.01, 'y': 0.02}

def seg_dist(px, pz, ax, az, bx, bz):
    dx, dz = bx - ax, bz - az
    L2 = dx * dx + dz * dz
    t = 0 if L2 == 0 else max(0, min(1, ((px - ax) * dx + (pz - az) * dz) / L2))
    return math.hypot(px - (ax + dx * t), pz - (az + dz * t))
def paint(ax, az, bx, bz, half, fn, step=0.02):
    L = math.hypot(bx - ax, bz - az)
    n = max(1, int(L / step))
    i0, i1 = max(0, ci(min(ax, bx) - half)), min(NX - 1, ci(max(ax, bx) + half))
    j0, j1 = max(0, cj(min(az, bz) - half)), min(NZ - 1, cj(max(az, bz) + half))
    for j in range(j0, j1 + 1):
        for i in range(i0, i1 + 1):
            d = seg_dist(cx(i), cz(j), ax, az, bx, bz)
            if d <= half: fn(j * NX + i, d)
def setb(k, d): blocked[k] = 1
def clr(k, d): blocked[k] = 0
def jam(k, d): blocked[k] = 1

DOORS = []
for w in WALLS:
    a = (w['x1'], w['z1']); b = (w['x2'], w['z2'])
    L = math.dist(a, b)
    if L < 1e-6 or w.get('demolish'): continue
    paint(a[0], a[1], b[0], b[1], w['thickness'] / 2 + 0.03, setb)
    ux, uz = (b[0] - a[0]) / L, (b[1] - a[1]) / L
    for o in (w.get('openings') or []):
        if o.get('type') in ('door', 'pocket_door'):
            off = (o['x'] - a[0]) * ux + (o['z'] - a[1]) * uz          # 解算后 openings 的 x/z 是洞口中心（shared/door-swing.ts openingEnds：x ± ux·width/2）
            hw = (o.get('width') or 0) / 2
            DOORS.append(dict(wall=w['id'], a=a, ux=ux, uz=uz, L=L, s=off - hw, e=off + hw, th=w['thickness'], id=o['id']))
    if w.get('structure') == 'shear':
        def pm(k, d):
            if d < 0.30 and not blocked[k]: pen[k] += (0.30 - d) * 6
        paint(a[0], a[1], b[0], b[1], 0.30, pm)
def paint_box(x0, x1, z0, z1, fn):
    for j in range(max(0, cj(min(z0, z1))), min(NZ - 1, cj(max(z0, z1))) + 1):
        for i in range(max(0, ci(min(x0, x1))), min(NX - 1, ci(max(x0, x1))) + 1):
            fn(j * NX + i, 0)
for d in DOORS:
    # 洞口整段挖开（按中心 ± 宽/2，与 openingEnds 同式），两端各留 DOOR_MARGIN 禁行（穿点离门框 ≥0.15）
    p0 = (d['a'][0] + d['ux'] * d['s'], d['a'][1] + d['uz'] * d['s']); p1 = (d['a'][0] + d['ux'] * d['e'], d['a'][1] + d['uz'] * d['e'])
    paint(p0[0], p0[1], p1[0], p1[1], d['th'] / 2 + 0.031, clr)   # 至少把墙带（th/2+0.03）整排挖通
    for (t0, t1) in ((d['s'], d['s'] + DOOR_MARGIN), (d['e'] - DOOR_MARGIN, d['e'])):
        if t1 <= t0: continue
        q0 = (d['a'][0] + d['ux'] * t0, d['a'][1] + d['uz'] * t0); q1 = (d['a'][0] + d['ux'] * t1, d['a'][1] + d['uz'] * t1)
        h = d['th'] / 2 + 0.032
        if abs(d['ux']) < 1e-6: paint_box(d['a'][0] - h, d['a'][0] + h, q0[1], q1[1], jam)
        else: paint_box(q0[0], q1[0], d['a'][1] - h, d['a'][1] + h, jam)
# 挖洞不得打出墙外：把与所有洞口都不共线的墙重画一遍（口袋门洞口伸出墙端的部分因此不会打穿入户墙）
def _collinear(w, did):
    for d in DOORS:
        if d['wall'] == did or d['wall'] == w['id']: continue
    dw = WBY[did]
    return abs(dw['x1'] - w['x1']) < 1e-6 and abs(dw['x2'] - w['x2']) < 1e-6 or abs(dw['z1'] - w['z1']) < 1e-6 and abs(dw['z2'] - w['z2']) < 1e-6
for w in WALLS:
    if w.get('demolish'): continue
    if any((abs(w['x1'] - w['x2']) < 1e-6) == (abs(WBY[d['wall']]['x1'] - WBY[d['wall']]['x2']) < 1e-6) and (abs(w['x1'] - WBY[d['wall']]['x1']) < 1e-6 if abs(w['x1'] - w['x2']) < 1e-6 else abs(w['z1'] - WBY[d['wall']]['z1']) < 1e-6) for d in DOORS):
        continue   # 与某洞口共线的墙不重画
    paint(w['x1'], w['z1'], w['x2'], w['z2'], w['thickness'] / 2 + 0.03, setb)
# 收口：挖洞用圆头画，洞口两端外 0.13 的墙带会被误挖通（d_bnw 西框外 x=5.10–5.15 实测漏）→ 凡在未拆墙带内、且不落在任一洞口净区间 [s+DOOR_MARGIN, e-DOOR_MARGIN] 的格一律回填
def _in_door_span(i, j, w):
    vert = abs(w['x1'] - w['x2']) < 1e-6
    for d in DOORS:
        if (abs(d['ux']) < 1e-6) != vert: continue
        if abs((d['a'][0] if vert else d['a'][1]) - (w['x1'] if vert else w['z1'])) > 1e-6: continue
        t = (cx(i) - d['a'][0]) * d['ux'] + (cz(j) - d['a'][1]) * d['uz']
        if d['s'] + DOOR_MARGIN - 1e-9 <= t <= d['e'] - DOOR_MARGIN + 1e-9: return True
    return False
for w in WALLS:
    if w.get('demolish'): continue
    def seal(k, d, w=w):
        i, j = k % NX, k // NX
        if not _in_door_span(i, j, w): blocked[k] = 1
    paint(w['x1'], w['z1'], w['x2'], w['z2'], w['thickness'] / 2 + 0.03, seal)

RB = {}
for r in GEO['rooms']:
    pts = [V[x] for x in r['boundary'] if x in V]
    xs = [p[0] for p in pts]; zs = [p[1] for p in pts]
    RB[r['id']] = (min(xs), max(xs), min(zs), max(zs))
for rid in ('master_bath', 'guest_bath', 'balcony', 'entry_garden', 'elevator_shaft'):
    x0, x1, z0, z1 = RB[rid]
    for j in range(cj(z0), cj(z1) + 1):
        for i in range(ci(x0), ci(x1) + 1): wet[j * NX + i] = 1
for r in RJ.values():
    if r['layer'] != 'drainage': continue
    for a, b in zip(r['points'], r['points'][1:]):
        if max(a.get('y', 0), b.get('y', 0)) <= 0.12:
            paint(a['x'], a['z'], b['x'], b['z'], 0.14, setb)
def crosses_wall(x0, z0, x1, z1):
    """两点连线是否穿过某道（未拆）墙线——隔墙的水管与电线管不在同一垫层/墙槽里，不按平行让距处理。"""
    for w in WALLS:
        if w.get('demolish'): continue
        ax, az, bx, bz = w['x1'], w['z1'], w['x2'], w['z2']
        Lw = math.dist((ax, az), (bx, bz))
        if Lw < 1e-6: continue
        den = (bx - ax) * (z1 - z0) - (bz - az) * (x1 - x0)
        if abs(den) < 1e-12: continue
        t = ((x0 - ax) * (z1 - z0) - (z0 - az) * (x1 - x0)) / den
        u = ((x0 - ax) * (bz - az) - (z0 - az) * (bx - ax)) / den
        if 1e-6 < u < 1 - 1e-6 and 0 < t < Lw: return True
    return False
def setw(k, d, m, ax=0, az=0, bx=0, bz=0):
    x, z = cx(k % NX), cz(k // NX)
    dx, dz = bx - ax, bz - az; L2 = dx * dx + dz * dz
    t = 0 if L2 == 0 else max(0, min(1, ((x - ax) * dx + (z - az) * dz) / L2))
    if crosses_wall(x, z, ax + dx * t, az + dz * t): return      # 最近管点被墙隔开 → 不同垫层，不按平行让距
    wdir[k] |= m
for r in RJ.values():
    if r['layer'] != 'water_supply': continue
    for a, b in zip(r['points'], r['points'][1:]):
        if max(a.get('y', 0), b.get('y', 0)) > 0.25: continue   # 柜内/墙内高位水管不参与垫层平行让距
        m = 1 if abs(a['x'] - b['x']) >= abs(a['z'] - b['z']) else 2
        paint_box(min(a['x'], b['x']), max(a['x'], b['x']), min(a['z'], b['z']) - WATER_PARALLEL, max(a['z'], b['z']) + WATER_PARALLEL, lambda k, d: setw(k, d, m, a['x'], a['z'], b['x'], b['z'])) if m == 1 else \
        paint_box(min(a['x'], b['x']) - WATER_PARALLEL, max(a['x'], b['x']) + WATER_PARALLEL, min(a['z'], b['z']), max(a['z'], b['z']), lambda k, d: setw(k, d, m, a['x'], a['z'], b['x'], b['z']))   # 矩形带（管端外不外延）
def pip(pt, poly):
    x, z = pt; ins = False
    for i in range(len(poly)):
        (x1, z1), (x2, z2) = poly[i], poly[(i + 1) % len(poly)]
        if (z1 > z) != (z2 > z) and x < (x2 - x1) * (z - z1) / ((z2 - z1) or 1e-12) + x1: ins = not ins
    return ins
BAY_PEN = 0.2      # 飘窗台面投影内每步软罚（4/m）：只为绕开长距离穿投影，不诱导贴边小台阶
for b in BAYS:
    xs = [q[0] for q in b['outline']]; zs = [q[1] for q in b['outline']]
    for j in range(cj(min(zs)), cj(max(zs)) + 1):
        for i in range(ci(min(xs)), ci(max(xs)) + 1):
            if pip((cx(i), cz(j)), b['outline']): pen[j * NX + i] += BAY_PEN
def free(i, j):
    if i < 0 or j < 0 or i >= NX or j >= NZ: return False
    k = j * NX + i
    return not blocked[k] and not wet[k]
def nudge(i, j):
    if free(i, j): return i, j
    for r in range(1, 18):
        best = None
        for dj in range(-r, r + 1):
            for di in range(-r, r + 1):
                if free(i + di, j + dj):
                    d = di * di + dj * dj
                    if best is None or d < best[0]: best = (d, i + di, j + dj)
        if best: return best[1], best[2]
    return None

# ---------- 点位（含 point-spec 覆盖） ----------
P = {p['id']: dict(p) for p in J['points']}
def wall_point(wid, side, along, face_offset):
    w = WBY[wid]
    a = (w['x1'], w['z1']); b = (w['x2'], w['z2']); L = math.dist(a, b)
    ux, uz = (b[0] - a[0]) / L, (b[1] - a[1]) / L
    px_, pz_ = a[0] + ux * along, a[1] + uz * along
    th = w['thickness'] / 2 + face_offset
    if abs(ux) < 1e-6: px_ += th if side == 'east' else -th
    else: pz_ += th if side == 'south' else -th
    return round(px_, 4), round(pz_, 4)
for o in PSPEC['overrides']:
    p = P[o['id']]
    st = dict(o.get('set') or {})   # 2026-12-06：set 可省（只追加注记 / 只改 blocker 的条目，位置不变）
    if 'wall_side' in st: st['wallSide'] = st.pop('wall_side')
    p.update(st)
    if p.get('kind') == 'wall' or 'along' in st:
        p['px'], p['pz'] = wall_point(p['wall'], p['wallSide'], p['along'], p.get('face_offset', 0.04))
    p['height'] = float(p['height'])
for n in PSPEC['new_points']:
    s = n['spec']
    px_, pz_ = wall_point(s['wall'], s['wall_side'], s['along'], s['face_offset'])
    P[n['id']] = dict(id=n['id'], room=s['room'], type=s['type'], wall=s['wall'], wallSide=s['wall_side'], kind='wall',
                      along=s['along'], face_offset=s['face_offset'], height=float(s['height']), status=s['status'], px=px_, pz=pz_)
P['weak_master_spare'] = dict(id='weak_master_spare', room='master_bedroom', type='socket', kind='absolute', height=0.3, status='inferred', px=4.1, pz=5.9)

def exact_cell(pid):
    return ci(P[pid]['px']), cj(P[pid]['pz'])
def cell_of(pid):
    p = P[pid]
    x, z = p['px'], p['pz']
    if p.get('kind') == 'wall' and p.get('wallSide'):
        off = 0.06
        if p['wallSide'] == 'east': x += off
        elif p['wallSide'] == 'west': x -= off
        elif p['wallSide'] == 'south': z += off
        else: z -= off
        c = (ci(x), cj(z))
        return c if free(*c) else nudge(*c)
    return nudge(*exact_cell(pid))

# ---------- 回路与目标 ----------
STRONG_GROUPS = [
    ('ordinary_power_kitchen', 'strong-floor-kitchen', '厨房插座'),
    ('dedicated_kitchen_dishwasher', 'strong-floor-dishwasher', '洗碗机专线'),
    ('dedicated_kitchen_oven', 'strong-floor-oven', '微蒸烤专线'),
    ('ordinary_power_living', 'strong-floor-living', '客餐厅电源'),
    ('ordinary_power_master', 'strong-floor-master', '主卧电源'),
    ('ordinary_power_study', 'strong-floor-study', '书房电脑电源'),
    ('ordinary_power_parent_child', 'strong-floor-rooms', '客房/书房/儿童房电源'),
    ('dedicated_waterbar_s1', 'strong-floor-waterbar-s1', 'S1 饮水机专线'),
]
# h≥1.5 一律留顶；sock_kitchen_appliance_cabinet（h=1.25）与 sock_kitchen_counter_east 的竖升均穿矮柜，复跑 lint 仍报家具碰撞，故亦留顶。
# 2026-12-14 注：sock_master_projector（2026-12-11 全屋不装地插）与 sock_living_tv_high（2026-12-11 西墙高位插座删除）两 id 已退役；
# 常量保留不改行为，仅为历史脚本可重跑。
CEILING_KEEP = {'sock_master_projector', 'sock_living_curtain', 'sock_living_drying', 'sock_living_tv_led', 'sock_living_tv_high', 'sock_weakbox',
                'sock_master_curtain', 'sock_study_curtain', 'sock_parent_curtain', 'sock_balcony_waterheater',
                'sock_kitchen_appliance_cabinet', 'sock_kitchen_counter_east'}
ROOM_SKIP = {'master_bath', 'guest_bath', 'balcony', 'entry_garden'}
CIRC = {c['id']: c for c in TOPO['circuits']}
def floor_targets(cid):
    if cid == 'dedicated_waterbar_s1': return ['sock_waterbar_s1']
    out = []
    for pid in CIRC[cid]['member_point_ids']:
        if pid in CEILING_KEEP: continue
        p = P.get(pid)
        if p is None:
            print(f'  ! {cid}: 成员 {pid} 不在解算点位里（已删或未建）→ 跳过'); continue
        if p.get('room') in ROOM_SKIP: continue
        if float(p.get('height', 0)) >= 1.5: continue   # B2：高位点留顶，保留既有走顶路线
        out.append(pid)
    return out
WEAK_TARGETS = ['net_living', 'net_gateway', 'net_parent', 'net_study', 'net_child', 'weak_master_spare']

# ---------- 带方向状态的 Dijkstra（转弯代价） ----------
DIRS = ((1, 0), (-1, 0), (0, 1), (0, -1))
def can_move(i, j, di, dj):
    ni, nj = i + di, j + dj
    if not free(ni, nj): return False
    for k in (j * NX + i, nj * NX + ni):
        m = wdir[k]
        if (di and (m & 1)) or (dj and (m & 2)): return False
    return True
def grow(tree, targets, extra_pen, turn=TURN):
    dist = {}; prev = {}; pq = []
    for (i, j) in tree:
        for k in range(4):
            dist[(i, j, k)] = 0.0; heapq.heappush(pq, (0.0, i, j, k))
    hit = None
    while pq:
        d, i, j, k = heapq.heappop(pq)
        if d > dist.get((i, j, k), 1e18) + 1e-12: continue
        if (i, j) in targets and (i, j) not in tree:
            hit = (i, j, k); break
        di, dj = DIRS[k]
        if can_move(i, j, di, dj):
            ni, nj = i + di, j + dj; nd = d + C + pen[nj * NX + ni] + extra_pen(ni, nj, k)
            if nd < dist.get((ni, nj, k), 1e18):
                dist[(ni, nj, k)] = nd; prev[(ni, nj, k)] = (i, j, k); heapq.heappush(pq, (nd, ni, nj, k))
        for kk in range(4):
            if kk == k: continue
            nd = d + turn
            if nd < dist.get((i, j, kk), 1e18):
                dist[(i, j, kk)] = nd; prev[(i, j, kk)] = (i, j, k); heapq.heappush(pq, (nd, i, j, kk))
    if hit is None: return None
    cells = []; st = hit
    while st is not None:
        if not cells or cells[-1] != (st[0], st[1]): cells.append((st[0], st[1]))
        st = prev.get(st)
    cells.reverse()
    return cells

def simplify(pts):
    """去重点、去掉共线中间点（只留拐点）。"""
    out = [pts[0]]
    for k in range(1, len(pts)):
        q = pts[k]
        if math.hypot(q[0] - out[-1][0], q[1] - out[-1][1]) < 1e-9: continue
        out.append(q)
        while len(out) >= 3:
            a, b, c = out[-3], out[-2], out[-1]
            if (abs(a[0] - b[0]) < 1e-9 and abs(b[0] - c[0]) < 1e-9) or (abs(a[1] - b[1]) < 1e-9 and abs(b[1] - c[1]) < 1e-9): del out[-2]
            else: break
    return out

def runs(via, pts):
    for a, b in zip(pts, pts[1:]):
        if abs(a[0] - b[0]) > 1e-9 and abs(a[1] - b[1]) > 1e-9: raise SystemExit(f'斜段 {a}->{b}')
        if abs(a[0] - b[0]) > 1e-9: via.append({'kind': 'axis_run', 'axis': 'x', 'to': round(b[0], 3)})
        elif abs(a[1] - b[1]) > 1e-9: via.append({'kind': 'axis_run', 'axis': 'z', 'to': round(b[1], 3)})

def perp_axis_of(p):
    return 'x' if p.get('wallSide') in ('east', 'west') else 'z'
def fit_end(pts, pid):
    """末段贴合点位（输入为只剩拐点的折线）：墙插末段垂直进墙——拐点挪到点位沿墙坐标，或整段平移 ≤0.035；其余点位行/列平移或补直角拐点。"""
    p = P[pid]; tp = (p['px'], p['pz']); pts = list(pts)
    a, b = pts[-2], pts[-1]
    if math.hypot(tp[0] - b[0], tp[1] - b[1]) < 1e-9: return pts
    ax = 'x' if abs(a[1] - b[1]) < 1e-9 else 'z'
    wall = p.get('kind') == 'wall' and p.get('wallSide')
    if wall:
        perp = perp_axis_of(p)
        if ax != perp:
            pts[-1] = (b[0], tp[1]) if perp == 'x' else (tp[0], b[1])
            pts.append(tp)
        else:
            pts[-2] = (a[0], tp[1]) if perp == 'x' else (tp[0], a[1]); pts[-1] = tp
        return pts
    dx, dz = tp[0] - b[0], tp[1] - b[1]
    if ax == 'x':
        if abs(dz) <= 0.035: pts[-2] = (a[0], tp[1]); pts[-1] = tp
        else:
            pts.append((b[0], tp[1]))
            if abs(dx) > 1e-9: pts.append(tp)
    else:
        if abs(dx) <= 0.035: pts[-2] = (tp[0], a[1]); pts[-1] = tp
        else:
            pts.append((tp[0], b[1]))
            if abs(dz) > 1e-9: pts.append(tp)
    return pts
def snap_junction(pts, ups):
    """支线首点落到上游折线上：取首段所在直线与各上游折线的最近交点（共线重叠时取上游段内离首点最近的点）。"""
    h, q = pts[0], pts[1]
    if math.hypot(q[0] - h[0], q[1] - h[1]) < 1e-9: return pts
    vert = abs(h[0] - q[0]) < 1e-9
    best = None
    for up in ups:
        for a, b in zip(up, up[1:]):
            if abs(a[0] - b[0]) < 1e-9 and abs(a[1] - b[1]) < 1e-9: continue
            uvert = abs(a[0] - b[0]) < 1e-9
            if uvert == vert:
                c = h[0] if vert else h[1]; lo, hi = sorted((a[0] if vert else a[1], b[0] if vert else b[1]))
                base = a[1] if vert else a[0]
                if abs((a[0] if vert else a[1]) - c) > 1e-9: continue
                cand = (c, min(max(h[1] if vert else h[0], lo), hi)) if vert else (min(max(h[0], lo), hi), c)
            else:
                if vert:
                    lo, hi = sorted((a[0], b[0]))
                    if not (lo - 1e-9 <= h[0] <= hi + 1e-9): continue
                    cand = (h[0], a[1])
                else:
                    lo, hi = sorted((a[1], b[1]))
                    if not (lo - 1e-9 <= h[1] <= hi + 1e-9): continue
                    cand = (a[0], h[1])
            d = math.hypot(cand[0] - h[0], cand[1] - h[1])
            if best is None or d < best[0]: best = (d, cand)
    def on_up(q):
        return any(math.hypot(q[0] - a[0], q[1] - a[1]) < 1e-6 or math.hypot(q[0] - b[0], q[1] - b[1]) < 1e-6 or
                   (seg_dist(q[0], q[1], a[0], a[1], b[0], b[1]) < 1e-6 and
                    min(a[0], b[0]) - 1e-9 <= q[0] <= max(a[0], b[0]) + 1e-9 and min(a[1], b[1]) - 1e-9 <= q[1] <= max(a[1], b[1]) + 1e-9)
                   for up in ups for a, b in zip(up, up[1:]))
    if math.hypot(q[0] - h[0], q[1] - h[1]) < 0.06 and on_up(q): return pts[1:]
    if best is None or best[0] > 0.12: return pts
    out = [best[1]] + pts[1:]
    if math.hypot(out[0][0] - out[1][0], out[0][1] - out[1][1]) < 1e-9: del out[1]
    return simplify(out) if len(out) >= 3 else out
def fit_start(pts, h):
    """首段贴合起点：首段与第二段同轴时合并；首段行/列平移 ≤0.035 到起点坐标，不出碎段。"""
    pts = list(pts); c = pts[1]
    dx, dz = c[0] - h[0], c[1] - h[1]
    if abs(dx) < 1e-9 and abs(dz) < 1e-9: return pts
    if abs(dx) >= abs(dz):
        if len(pts) > 2 and abs(pts[2][1] - c[1]) < 1e-9: del pts[1]; c = pts[1]
        pts[1] = (c[0], h[1])
    else:
        if len(pts) > 2 and abs(pts[2][0] - c[0]) < 1e-9: del pts[1]; c = pts[1]
        pts[1] = (h[0], c[1])
    return pts

# ---------- 穿墙 / 飘窗判定 ----------
def crossings(pts):
    out = []
    for w in WALLS:
        if w.get('suppressed'): continue
        ax, az, bx, bz = w['x1'], w['z1'], w['x2'], w['z2']
        L = math.dist((ax, az), (bx, bz))
        if L < 1e-6: continue
        ux, uz = (bx - ax) / L, (bz - az) / L
        for (x0, z0), (x1, z1) in zip(pts, pts[1:]):
            rx, rz = x1 - x0, z1 - z0
            den = ux * rz - uz * rx
            if abs(den) < 1e-12: continue
            t = ((x0 - ax) * rz - (z0 - az) * rx) / den
            s_ = ((x0 - ax) * uz - (z0 - az) * ux) / den
            if 1e-6 < s_ < 1 - 1e-6 and 0 < t < L:
                px_, pz_ = ax + ux * t, az + uz * t
                door = next((d for d in DOORS if (abs(d['ux']) < 1e-6) == (abs(ux) < 1e-6)
                             and ((abs(d['ux']) < 1e-6 and abs(d['a'][0] - px_) < 1e-6) or (abs(d['ux']) >= 1e-6 and abs(d['a'][1] - pz_) < 1e-6))
                             and d['s'] - 1e-6 <= (px_ - d['a'][0]) * d['ux'] + (pz_ - d['a'][1]) * d['uz'] <= d['e'] + 1e-6), None)
                out.append(dict(wall=w['id'], at=(round(ax + ux * t, 3), round(az + uz * t, 3)), shear=w.get('structure') == 'shear',
                                demolish=bool(w.get('demolish')), door=door['id'] if door else None, new_partition=w.get('structure') == 'new_partition'))
    return out
def bays_of(pts):
    hit = []
    for (x0, z0), (x1, z1) in zip(pts, pts[1:]):
        n = max(1, int(math.hypot(x1 - x0, z1 - z0) / 0.05))
        for k in range(n + 1):
            t = k / n; p = (x0 + (x1 - x0) * t, z0 + (z1 - z0) * t)
            for b in BAYS:
                if b['id'] not in hit and pip(p, b['outline']): hit.append(b['id'])
    return hit

# ---------- 出线 ----------
def zone_cells(pid, r=0.30):
    x, z = P[pid]['px'], P[pid]['pz']
    out = set()
    for j in range(cj(z - r), cj(z + r) + 1):
        for i in range(ci(x - r), ci(x + r) + 1):
            if math.hypot(cx(i) - x, cz(j) - z) <= r + 0.036: out.add((i, j))
    return out
def build_group(cid, prefix, layer, purpose, targets, start, extra_pen, turn=TURN):
    cells = {}
    for pid in targets: cells.setdefault(cell_of(pid), pid)
    tree = {start}; left = set(cells); legs = []
    while left:
        zone = set()
        for c in left: zone |= zone_cells(cells[c])
        grow_pen = (lambda i, j, k: 0.0 if (i, j) in zone else extra_pen(i, j, k))
        path = grow(tree, left, grow_pen, turn)
        if path is None:
            raise SystemExit(f'{cid}: 不可达 {[cells[c] for c in left]}，拒绝生成不完整 spec.json')
        legs.append(path); tree.update(path); left.discard(path[-1])
    routes = []; done = []
    for n, path in enumerate(legs):
        pid = cells[path[-1]]; p = P[pid]
        if n == 0:
            if layer == 'strong_power':
                via = [{'kind': 'from_face_jog', 'shaft': 'shaft_entry'}, {'kind': 'from_drop', 'shaft': 'shaft_entry'}]
                frm, frm_h = 'panel_strong_entry_left', 1.65
            else:
                via = [{'kind': 'axis_run', 'axis': 'z', 'to': 2.31}, {'kind': 'axis_run', 'axis': 'x', 'to': 10.8655}, {'kind': 'level', 'y': FLOOR_Y}]
                frm, frm_h = 'panel_weak_entry_left', 0.5
            head = [(SHAFT['x'], SHAFT['z'] if layer == 'strong_power' else 2.31)]
        else:
            # 支线：从树上的分支点（垫层内汇流点）出发；分支点若落在某点位 0.05 内则改绑该点位 id
            root = path[0]
            near = next((q for q in P if abs(P[q]['px'] - cx(root[0])) < 0.05 and abs(P[q]['pz'] - cz(root[1])) < 0.05 and q not in ('panel_strong_entry_left', 'panel_weak_entry_left') and P[q].get('kind') == 'absolute'), None)
            via = []
            if near:
                frm, frm_h = near, float(P[near]['height'])
                head = [(P[near]['px'], P[near]['pz'])]
            else:
                frm = {'x': cx(root[0]), 'z': cz(root[1]), 'y': FLOOR_Y}; frm_h = FLOOR_Y
                head = [(cx(root[0]), cz(root[1]))]
        cells_pts = [(cx(i), cz(j)) for i, j in path]
        pts_all = fit_start([head[0]] + (simplify(cells_pts) if p.get('kind') == 'mount' else fit_end(simplify(cells_pts), pid)), head[0])
        if n > 0: pts_all = snap_junction(pts_all, [d[2] for d in done])
        tp = (p['px'], p['pz'])
        if DEBUG: print('   leg', n, pid, 'head', head, 'cells', [(cx(i), cz(j)) for i, j in (reversed(up) if n > 0 else [])], 'path', [(cx(i), cz(j)) for i, j in path], 'pts_all', pts_all)
        if p.get('kind') == 'mount':
            # 柜侧挂载点：垫层内一直走到落点格再竖升；落点格与点位差 <12mm 时末段整条平移到点位坐标，否则竖升后在插座高度补一小段到点位
            cell = pts_all[-1]
            dx, dz = tp[0] - cell[0], tp[1] - cell[1]
            if abs(dx) < 0.012 and abs(dz) < 0.012:
                a2 = pts_all[-2]
                pts_all[-1] = tp
                pts_all[-2] = (a2[0], tp[1]) if abs(a2[1] - cell[1]) < 1e-9 else (tp[0], a2[1])
                runs(via, pts_all[:-1]); runs(via, pts_all[-2:])
                via.append({'kind': 'vertical_to', 'height': 'to'})
            else:
                # 末段方向上 <12mm 的舍入差直接并入末段（不产生亚厘米级台阶）
                a2 = pts_all[-2]
                horiz = abs(a2[1] - cell[1]) < 1e-9
                if horiz and abs(dx) < 0.012: pts_all[-1] = (tp[0], cell[1])
                if (not horiz) and abs(dz) < 0.012: pts_all[-1] = (cell[0], tp[1])
                cell = pts_all[-1]; dx, dz = tp[0] - cell[0], tp[1] - cell[1]
                runs(via, pts_all[:-1]); runs(via, pts_all[-2:])
                via.append({'kind': 'vertical_to', 'height': 'to'})
                stub = [cell]
                if abs(dx) >= 0.012 and abs(dz) >= 0.012: stub.append((tp[0], cell[1]))
                stub.append(tp)
                n0 = len(via); runs(via, stub)
                if via[-1]['kind'] == 'axis_run' and via[-1]['to'] == (tp[0] if via[-1]['axis'] == 'x' else tp[1]): via[-1]['to'] = 'to'
        else:
            runs(via, pts_all[:-1])
            runs(via, pts_all[-2:])
            last = via[-1]
            if last['kind'] == 'axis_run' and abs(last['to'] - (tp[0] if last['axis'] == 'x' else tp[1])) < 2e-3: last['to'] = 'to'
            if float(p['height']) > 0.03: via.append({'kind': 'vertical_to', 'height': 'to'})
        to = pid if pid != 'weak_master_spare' else {'x': 4.1, 'z': 5.9, 'y': 0.3}
        r = dict(id=f"{prefix}-{pid.replace('sock_', '').replace('net_', '').replace('weak_master_spare', 'master-spare').replace('_', '-')}",
                 layer=layer, status='inferred', source_status='proposed', construction_status='pending',
                 method='floor_branch_candidate', diameter=0.02,
                 from_height=frm_h, to_height=float(p['height']), **{'from': frm}, via=via, to=to)
        cr = crossings(pts_all)
        if cr:
            r['penetration'] = [dict(wall=c['wall'], height=FLOOR_Y,
                                     note=('门洞地面过线（套管预埋在门洞下，不钻墙体）' if c['door'] else
                                           '新砌隔墙下垫层预埋，不钻墙' if c['new_partition'] else
                                           '待拆隔墙拆除后本声明失效（未拆前墙脚垫层内穿套管）' if c['demolish'] else
                                           '墙脚垫层内穿墙套管，离门框≥0.15')) for c in cr]
        bs = bays_of(pts_all)
        if bs: r['sill_crossings'] = bs
        fam = '强电' if layer == 'strong_power' else '弱电'
        r['label'] = f'{fam}走地·{purpose}→{pid}'
        r['reason'] = (f'2026-12-05 走地整改（业主转述电工意见「能走地就走地」并放行）：{fam}在电箱落地后走垫层 y={FLOOR_Y}，'
                       '门洞地面过线，到插座墙位竖升；支线自上游插座串联。平面路径由 gen.py 生成（避排水、与给水管平行≥0.30、离剪力墙≥0.30），非放线依据。')
        routes.append(r); done.append((pid, path, [q[:2] for q in pts_all]))
    return routes, legs, tree, done

STRONG = []; strong_cells = set(); tree_by = {}; LEGS_BY = {}
USED = collections.defaultdict(set)      # 格 → 已占用它的回路 id（同层）：重合格每步 +0.01，仅作平局取舍
def used_pen(cid):
    def f(i, j, k):
        u = USED.get((i, j))
        return 0.01 if (u and (u - {cid})) else 0.0
    return f
for cid, prefix, purpose in STRONG_GROUPS:
    rs, legs, tree, _done = build_group(cid, prefix, 'strong_power', purpose, floor_targets(cid), nudge(ci(SHAFT['x']), cj(SHAFT['z'])), used_pen(cid))
    for (i, j) in tree: USED[(i, j)].add(cid)
    STRONG += rs; strong_cells |= tree; tree_by[cid] = tree; LEGS_BY[cid] = _done
R = 6
strong_dir = collections.defaultdict(int)      # 强电格 → 经过它的走向位（1 沿 x，2 沿 z）
for cid, prefix, purpose in STRONG_GROUPS:
    for _leg in LEGS_BY[cid]:
        apath = _leg[1]
        for (i1, j1), (i2, j2) in zip(apath, apath[1:]):
            m = 1 if i1 != i2 else 2
            strong_dir[(i1, j1)] |= m; strong_dir[(i2, j2)] |= m
def weak_pen(i, j, k):
    """弱电让强电只针对『平行』：同向强电格在垂直方向 <0.10 禁走、0.10–0.30 内越近越贵；垂直交叉不计。"""
    m = 1 if DIRS[k][0] else 2
    best = 0.0
    for dj in range(-R, R + 1):
        for di in range(-R, R + 1):
            sd = strong_dir.get((i + di, j + dj))
            if not sd or not (sd & m): continue
            along, perp = (abs(di), abs(dj)) if m == 1 else (abs(dj), abs(di))
            if along > 2: continue
            if perp <= 2: return 1e9
            best = max(best, (R - perp) / R * 1.2)
    return best
WEAK, _, wtree, _ = build_group('weak', 'weak-floor', 'weak_power', '网口', WEAK_TARGETS, nudge(ci(10.8655), cj(2.31)), weak_pen, turn=1.5)
for r in WEAK: r['reason'] += ' 弱电箱出线先沿墙面南移 0.30 再落地，与强电落地管错开。'

# B3 强弱电交叉过桥：弱电在 y=0.02 与强电/水管真实相交或近距时，交叉两侧各外扩 0.10m。
# 桥高取 max(0.065, 障碍半径 + 弱电半径 + 0.020m 安全余量)，φ75 排水也不会因固定 45mm 高差再次相撞。
# 只处理垫层内实际相交；高位管段（如吊顶）不抬。共线重叠按同一区间合并，避免反复升降。
BRIDGE_Y = 0.065
BRIDGE_MARGIN = 0.10
BRIDGE_COUNT = 0
def resolved_points(r):
    if 'points' in r: return [(p['x'], p.get('y', 0), p['z']) for p in r['points']]
    frm = r['from']
    if isinstance(frm, str): x, y, z = P[frm]['px'], r['from_height'], P[frm]['pz']
    else: x, y, z = frm['x'], frm.get('y', r['from_height']), frm['z']
    tp = P[r['to']] if isinstance(r['to'], str) else {'px': r['to']['x'], 'pz': r['to']['z']}
    out = [(x, y, z)]
    for st in r['via']:
        if st['kind'] == 'axis_run':
            t = st['to'] if st['to'] != 'to' else (tp['px'] if st['axis'] == 'x' else tp['pz'])
            if st['axis'] == 'x': x = t
            else: z = t
        elif st['kind'] == 'level': y = st['y']
        elif st['kind'] == 'vertical_to': y = r['to_height']
        elif st['kind'] == 'from_drop': y = SHAFT['y']
        elif st['kind'] == 'from_face_jog': x, z = SHAFT['x'], SHAFT['z']
        out.append((x, y, z))
    return out
def route_radius(r):
    if r.get('diameter') is not None: return float(r['diameter']) / 2
    if r.get('width') is not None and r.get('depth') is not None: return max(float(r['width']), float(r['depth'])) / 2
    return 0.01
CFG_BY_ID = {r['id']: r for r in CFG['routes']}
OBSTACLES = []
for r in list(STRONG) + [r for r in RJ.values() if r['layer'] != 'weak_power']:
    radius = route_radius(r if 'diameter' in r else CFG_BY_ID.get(r['id'], {}))
    for a, b in zip(resolved_points(r), resolved_points(r)[1:]):
        if min(a[1], b[1]) <= FLOOR_Y + 0.025 and max(a[1], b[1]) >= FLOOR_Y - 0.025: OBSTACLES.append((a, b, radius))
def bridge_route(r):
    global BRIDGE_COUNT
    pts = resolved_points(r)
    spans = []; offset = 0.0; bridge_y = BRIDGE_Y
    # 先在全路线弧长上收集冲突区间，再合并；逐段落回会在拐角提前降到 y=0.02。
    for a, b in zip(pts, pts[1:]):
        dx, dz = b[0] - a[0], b[2] - a[2]
        L = math.hypot(dx, dz)
        if L >= 1e-9 and a[1] <= 0.035 and b[1] <= 0.035:
            ax = 0 if abs(dx) >= abs(dz) else 2
            ux, uz = (dx / L, dz / L) if ax == 0 else (0.0, 1.0 if dz >= 0 else -1.0)
            for c, d, radius in OBSTACLES:
                if min(c[1], d[1]) > FLOOR_Y + 0.025 or max(c[1], d[1]) < FLOOR_Y - 0.025: continue
                if abs(d[0] - c[0]) < 1e-9 and abs(d[2] - c[2]) < 1e-9: continue
                ts = [((q[0] - a[0]) * ux + (q[2] - a[2]) * uz) for q in (c, d)]
                # 垂直相交必须同时满足：沿弱电轴的投影重叠，且弱电坐标落在障碍段范围内。
                weak_horiz = abs(dx) > abs(dz)
                obstacle_horiz = abs(d[0] - c[0]) > abs(d[2] - c[2])
                if weak_horiz != obstacle_horiz:
                    other = 2 if weak_horiz else 0
                    intersects = (max(0.0, min(ts)) <= min(L, max(ts))
                                  and min(c[other], d[other]) - 1e-9 <= a[other] <= max(c[other], d[other]) + 1e-9)
                    perp = 0.0 if intersects else min(
                        seg_dist(a[0], a[2], c[0], c[2], d[0], d[2]), seg_dist(b[0], b[2], c[0], c[2], d[0], d[2]))
                else:
                    perp = abs((c[0] - a[0]) * uz - (c[2] - a[2]) * ux)
                t0, t1 = max(0.0, min(ts) - BRIDGE_MARGIN), min(L, max(ts) + BRIDGE_MARGIN)
                if perp < max(0.03, radius + route_radius(r) + 0.005) and t1 > t0:
                    spans.append((offset + t0, offset + t1))
                    spans.append((offset + t0, offset + t1))
                    bridge_y = max(bridge_y, radius + route_radius(r) + 0.020)
        offset += math.hypot(dx, b[1] - a[1], dz)
    merged = []
    for t0, t1 in sorted(spans):
        if merged and t0 <= merged[-1][1] + 1e-9: merged[-1] = (merged[-1][0], max(t1, merged[-1][1]))
        else: merged.append((t0, t1))
    def raised(s):
        return any(t0 - 1e-9 <= s <= t1 + 1e-9 for t0, t1 in merged)
    out = [pts[0]]; offset = 0.0
    for a, b in zip(pts, pts[1:]):
        dx, dz = b[0] - a[0], b[2] - a[2]
        L = math.hypot(dx, dz)
        low = L >= 1e-9 and a[1] <= 0.035 and b[1] <= 0.035
        if low:
            cuts = sorted({t for t0, t1 in merged for t in (t0 - offset, t1 - offset) if 1e-9 < t < L - 1e-9})
            bounds = [0.0] + cuts + [L]
            first_y = bridge_y if raised(offset + (bounds[0] + bounds[1]) / 2) else FLOOR_Y
            # 桥区从首点就开始时，直接把前一段终点抬到桥高，避免「先落 0.02 再升 0.065」的同点折返。
            if abs(first_y - a[1]) > 1e-9 and math.hypot(out[-1][0] - a[0], out[-1][2] - a[2]) < 1e-9:
                out[-1] = (a[0], first_y, a[2])
            for s0, s1 in zip(bounds, bounds[1:]):
                y = bridge_y if raised(offset + (s0 + s1) / 2) else FLOOR_Y
                out.append((a[0] + dx * s0 / L, y, a[2] + dz * s0 / L))
                out.append((a[0] + dx * s1 / L, y, a[2] + dz * s1 / L))
        else:
            out.append(b)
        offset += math.hypot(dx, b[1] - a[1], dz)
    compact = [out[0]]
    for q in out[1:]:
        if math.dist(q, compact[-1]) > 1e-9: compact.append(q)
    out = compact
    via = []
    for a, b in zip(out, out[1:]):
        if abs(a[1] - b[1]) > 1e-9: via.append({'kind': 'level', 'y': round(b[1], 3)})
        if abs(a[0] - b[0]) > 1e-9: via.append({'kind': 'axis_run', 'axis': 'x', 'to': round(b[0], 3)})
        elif abs(a[2] - b[2]) > 1e-9: via.append({'kind': 'axis_run', 'axis': 'z', 'to': round(b[2], 3)})
    if via and via[-1]['kind'] == 'axis_run': via[-1]['to'] = 'to'
    if abs(r['to_height'] - out[-1][1]) > 1e-9: via.append({'kind': 'vertical_to', 'height': 'to'})
    r['via'] = via
    BRIDGE_COUNT += len(merged)
    if merged:
        r['reason'] += f' 与强电/水管交叉处在垫层内过桥：交叉两侧各外扩 {BRIDGE_MARGIN:.2f}m，按管径与 0.02m 安全余量抬到 y={bridge_y} 后落回 y={FLOOR_Y}。'
for r in WEAK: bridge_route(r)

# 过桥会改变上游高程，支线必须重新吸附到上游的真实三维折线；仅 x/z 吸附会留下 3–45mm 断口。
def via_from_points(r, pts):
    via = []
    for a, b in zip(pts, pts[1:]):
        if abs(a[1] - b[1]) > 1e-9: via.append({'kind': 'level', 'y': round(b[1], 3)})
        if abs(a[0] - b[0]) > 1e-9: via.append({'kind': 'axis_run', 'axis': 'x', 'to': round(b[0], 3)})
        elif abs(a[2] - b[2]) > 1e-9: via.append({'kind': 'axis_run', 'axis': 'z', 'to': round(b[2], 3)})
    if via and via[-1]['kind'] == 'axis_run': via[-1]['to'] = 'to'
    if abs(r['to_height'] - pts[-1][1]) > 1e-9: via.append({'kind': 'vertical_to', 'height': 'to'})
    return via
def nearest_on_segment(p, a, b):
    vx, vy, vz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
    L2 = vx * vx + vy * vy + vz * vz
    t = 0.0 if L2 < 1e-12 else max(0.0, min(1.0, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy + (p[2] - a[2]) * vz) / L2))
    return (a[0] + t * vx, a[1] + t * vy, a[2] + t * vz)
ALL = STRONG + WEAK
for r in ALL:
    if isinstance(r['from'], str): continue
    start = (r['from']['x'], r['from'].get('y', r['from_height']), r['from']['z'])
    best = None
    for up in ALL:
        if up is r or up['layer'] != r['layer']: continue
        for a, b in zip(resolved_points(up), resolved_points(up)[1:]):
            q = nearest_on_segment(start, a, b); d = math.dist(start, q)
            if best is None or d < best[0]: best = (d, q)
    assert best is not None and best[0] <= 0.060, f'支线 {r["id"]} 找不到三维上游：距离 {best[0] if best else None}'
    q = tuple(round(v, 3) for v in best[1])
    pts = resolved_points(r); pts[0] = q
    # 首段保持原轴向，只把起点吸附到上游；避免坐标补齐产生斜段。
    if len(pts) >= 2:
        if abs(pts[1][0] - start[0]) >= abs(pts[1][2] - start[2]): pts[1] = (pts[1][0], pts[1][1], q[2])
        else: pts[1] = (q[0], pts[1][1], pts[1][2])
    r['from'] = {'x': q[0], 'y': q[1], 'z': q[2]}; r['from_height'] = q[1]
    r['via'] = via_from_points(r, pts)
    r['reason'] += ' 支线起点已吸附到上游三维折线（含过桥高程），确保垫层内连通。'
# fail-closed：所有内联支线起点必须落在同层另一条路线的三维线段上。
for r in ALL:
    if isinstance(r['from'], str): continue
    start = (r['from']['x'], r['from']['y'], r['from']['z'])
    distances = [math.dist(start, nearest_on_segment(start, a, b))
                 for up in ALL if up is not r and up['layer'] == r['layer']
                 for a, b in zip(resolved_points(up), resolved_points(up)[1:])]
    assert distances and min(distances) < 1e-6, f'支线 {r["id"]} 三维仍断开：{min(distances) if distances else None}'

floor_ids = {r['to'] for r in STRONG + WEAK if isinstance(r['to'], str)}
REMOVE = []
for r in CFG['routes']:
    to = r['to'] if isinstance(r['to'], str) else None
    if r['layer'] == 'strong_power' and to in floor_ids: REMOVE.append(r['id'])
    if r['layer'] == 'weak_power' and (to in floor_ids or r['id'] == 'weak-master'): REMOVE.append(r['id'])
json.dump(dict(remove=REMOVE, upsert=STRONG + WEAK), open(BASE + 'spec.json', 'w'), ensure_ascii=False, indent=1)
json.dump({k: dict(px=v['px'], pz=v['pz'], height=v.get('height')) for k, v in P.items() if 'px' in v}, open(BASE + 'points-resolved.json', 'w'), ensure_ascii=False)

# ---------- 摘要（长度按 via 近似） ----------
def approx_len(r):
    frm = r['from']
    if isinstance(frm, str): x, z, y = P[frm]['px'], P[frm]['pz'], r['from_height']
    else: x, z, y = frm['x'], frm['z'], r['from_height']
    L = 0.0
    tp = P[r['to']] if isinstance(r['to'], str) else {'px': r['to']['x'], 'pz': r['to']['z']}
    for st in r['via']:
        k = st['kind']
        if k == 'from_face_jog': x = SHAFT['x']
        elif k == 'from_drop': L += abs(SHAFT['y'] - y); y = SHAFT['y']
        elif k == 'axis_run':
            t = st['to'] if st['to'] != 'to' else (tp['px'] if st['axis'] == 'x' else tp['pz'])
            if st['axis'] == 'x': L += abs(t - x); x = t
            else: L += abs(t - z); z = t
        elif k == 'level': L += abs(st['y'] - y); y = st['y']
        elif k == 'vertical_to': L += abs(r['to_height'] - y); y = r['to_height']
    return L, (x, z)
tot = collections.defaultdict(float)
for r in STRONG + WEAK:
    L, end = approx_len(r)
    tot[r['layer']] += L
    nb = sum(1 for a, b in zip(r['via'], r['via'][1:]) if a['kind'] == 'axis_run' and b['kind'] == 'axis_run' and a['axis'] != b['axis'])
    print(f"{r['id']:<42} {L:5.2f}m 弯{nb} from={r['from'] if isinstance(r['from'], str) else 'inline'} 穿墙{[p['wall'] + ('(门洞)' if '门洞' in p['note'] else '') for p in r.get('penetration', [])]} 飘窗{r.get('sill_crossings', [])}")
print('合计', {k: round(v, 1) for k, v in tot.items()}, '路线数', len(STRONG), len(WEAK))
print('删除旧路线', len(REMOVE), REMOVE)
for k in ('sock_child_desk', 'net_child', 'sock_waterbar_s1', 'sock_parent_bed_r'): print(k, P[k]['px'], P[k]['pz'], P[k]['height'])
