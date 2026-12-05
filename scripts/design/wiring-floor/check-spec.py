# 生成稿自检（只读）：按 via 重算折线，逐段采样检查是否落在禁行格（墙带/湿区/排水带）、是否与给水管平行 <0.30、强弱电平行 <0.30。
import json, math, collections, sys
from pathlib import Path
src = Path(__file__).resolve().with_name('gen.py').read_text().split("# ---------- 回路与目标 ----------")[0]
g = {'__file__': str(Path(__file__).resolve().with_name('gen.py'))}; exec(src, g)
POINT_META, WBY = g['P'], g['WBY']
ci, cj, cx, cz, NX, free, wdir, wet, blocked = g['ci'], g['cj'], g['cx'], g['cz'], g['NX'], g['free'], g['wdir'], g['wet'], g['blocked']
spec = json.load(open('tmp/capture/wiring-20261205/spec.json'))
P = json.load(open('tmp/capture/wiring-20261205/points-resolved.json'))
SHAFT = {'x': 10.8655, 'z': 2.01, 'y': 0.02}
def poly(r):
    frm = r['from']
    if isinstance(frm, str): x, z, y = P[frm]['px'], P[frm]['pz'], r['from_height']
    else: x, z, y = frm['x'], frm['z'], frm['y']
    pts = [(x, y, z)]
    tp = P[r['to']] if isinstance(r['to'], str) else {'px': r['to']['x'], 'pz': r['to']['z']}
    for st in r['via']:
        k = st['kind']
        if k == 'from_face_jog': x = SHAFT['x']
        elif k == 'from_drop': y = SHAFT['y']
        elif k == 'axis_run':
            t = st['to'] if st['to'] != 'to' else (tp['px'] if st['axis'] == 'x' else tp['pz'])
            if st['axis'] == 'x': x = t
            else: z = t
        elif k == 'level': y = st['y']
        elif k == 'vertical_to': y = r['to_height']
        pts.append((x, y, z))
    return pts
def terminal_wall_range(r, a, b, idx, last):
    """只裁掉最终垂直入墙段位于墙带内的部分；入墙前的禁行格仍统计，首段不再无条件豁免。"""
    if not last or not isinstance(r['to'], str): return 0.0, 1.0
    p = POINT_META.get(r['to']); w = WBY.get(p.get('wallId') or p.get('wall')) if p else None
    if not p or p.get('kind') != 'wall' or not w: return 0.0, 1.0
    vertical = abs(w['x1'] - w['x2']) < 1e-9
    if vertical and abs(b[2] - a[2]) > 1e-9: return 0.0, 1.0
    if not vertical and abs(b[0] - a[0]) > 1e-9: return 0.0, 1.0
    den = b[0] - a[0] if vertical else b[2] - a[2]
    if abs(den) < 1e-9: return 0.0, 1.0
    wall_coord = w['x1'] if vertical else w['z1']
    end_coord = b[0] if vertical else b[2]
    band = w['thickness'] / 2 + 0.03 + 0.025   # 再加一格采样容差，避免墙带外 1–2cm 的量化点误计
    if abs(end_coord - wall_coord) > band + 1e-9: return 0.0, 1.0
    # 点位可停在墙带内而不跨墙中线；从靠近点位的墙带边界开始豁免。
    boundary = wall_coord + math.copysign(band, end_coord - wall_coord)
    t_enter = (boundary - (a[0] if vertical else a[2])) / den
    return 0.0, max(0.0, min(1.0, t_enter))
bad = 0
forbidden = 0
diagonal = 0
bridges = 0
for r in spec['upsert']:
    bridges += sum(1 for st in r['via'] if st['kind'] == 'level' and 0.035 < st['y'] < 0.35 and abs(st['y'] - r['to_height']) > 1e-9)
    pts = poly(r)
    terminal_idx = len(pts) - 2
    if terminal_idx > 0 and math.hypot(pts[-1][0] - pts[-2][0], pts[-1][2] - pts[-2][2]) < 1e-9: terminal_idx -= 1
    for idx, (a, b) in enumerate(zip(pts, pts[1:])):
        if a[1] > 0.35 or b[1] > 0.35: continue          # 竖升/高位段不查
        if abs(a[1] - b[1]) > 1e-9 and math.hypot(a[0] - b[0], a[2] - b[2]) > 1e-9:
            if '--json' not in sys.argv: print('斜段', r['id'], a, b)
            diagonal += 1
        L = math.hypot(b[0] - a[0], b[2] - a[2])
        if L < 1e-9: continue
        t0, t1 = terminal_wall_range(r, a, b, idx, idx == terminal_idx)
        if t1 - t0 < 1e-9: continue
        n = max(1, int(L / 0.025)); first = None
        for k in range(n + 1):
            t = t0 + (t1 - t0) * k / n; x = a[0] + (b[0] - a[0]) * t; z = a[2] + (b[2] - a[2]) * t
            i, j = ci(x), cj(z)
            if not free(i, j):
                if first is None: first = (round(x, 2), round(z, 2), 'wet' if wet[j * NX + i] else 'wall/drain')
        if first:
            if '--json' not in sys.argv: print(f"禁行格: {r['id']:<44} 段{idx} ({a[0]:.2f},{a[2]:.2f})->({b[0]:.2f},{b[2]:.2f}) 首个禁行点 {first}")
            forbidden += 1
bad = forbidden + diagonal
if '--json' not in sys.argv:
    print('禁行/斜段问题数', bad)
# 强弱电平行间距（按采样点最近距离，只看同向段）
def segs(r): return [(a, b) for a, b in zip(poly(r), poly(r)[1:]) if a[1] <= 0.35 and b[1] <= 0.35 and math.hypot(b[0] - a[0], b[2] - a[2]) > 0.3]
S = [s for r in spec['upsert'] if r['layer'] == 'strong_power' for s in segs(r)]
Wk = [s for r in spec['upsert'] if r['layer'] == 'weak_power' for s in segs(r)]
def axis(a, b): return 'x' if abs(a[2] - b[2]) < 1e-9 else 'z'
def pt_seg(px, pz, a, b):
    dx, dz = b[0] - a[0], b[2] - a[2]; L2 = dx * dx + dz * dz
    t = 0 if L2 == 0 else max(0, min(1, ((px - a[0]) * dx + (pz - a[2]) * dz) / L2))
    return math.hypot(px - (a[0] + dx * t), pz - (a[2] + dz * t)), t
close = []
for (wa, wb) in Wk:
    ax = axis(wa, wb); L = math.hypot(wb[0] - wa[0], wb[2] - wa[2]); n = int(L / 0.05); run = 0; worst = 9
    for k in range(n + 1):
        t = k / n; x = wa[0] + (wb[0] - wa[0]) * t; z = wa[2] + (wb[2] - wa[2]) * t
        d = min((pt_seg(x, z, a, b)[0] for (a, b) in S if axis(a, b) == ax), default=9)
        if d < 0.30: run += 0.05; worst = min(worst, d)
        else:
            if run >= 0.3: close.append((round(wa[0], 2), round(wa[2], 2), round(wb[0], 2), round(wb[2], 2), round(run, 2), round(worst, 2)))
            run = 0
    if run >= 0.3: close.append((round(wa[0], 2), round(wa[2], 2), round(wb[0], 2), round(wb[2], 2), round(run, 2), round(worst, 2)))
if '--json' in sys.argv:
    pass
else:
    print('强弱电同向平行 <0.30 的连续段（弱电段起止, 长度, 最小间距）:')
    for c in close: print('  ', c)
# --poly：打印全部折线（平面）与碎段（<0.15m 的段）
if '--poly' in sys.argv:
    print('---- 折线 ----')
    for r in spec['upsert']:
        pts = poly(r); pl = [(p[0], p[2]) for p in pts]
        out = [pl[0]]
        for q in pl[1:]:
            if abs(q[0] - out[-1][0]) < 1e-9 and abs(q[1] - out[-1][1]) < 1e-9: continue
            out.append(q)
        tiny = [(round(a[0], 2), round(a[1], 2), round(b[0], 2), round(b[1], 2)) for a, b in zip(out, out[1:]) if 1e-9 < math.hypot(b[0] - a[0], b[1] - a[1]) < 0.15]
        print(f"{r['id']:<44}", ' '.join(f'({a[0]:.2f},{a[1]:.2f})' for a in out), ('  碎段' + str(tiny)) if tiny else '')
if '--json' in sys.argv:
    print(json.dumps({'forbidden': forbidden, 'diagonal': diagonal, 'parallel_lt_030': close, 'bridges': bridges}, ensure_ascii=False, separators=(',', ':')))
