# 生成路线（spec.json）的俯视示意图（只读；via → 折线用与 gen.py 摘要相同的游标逻辑）
import json, math, yaml, sys, collections
from pathlib import Path
BASE = 'tmp/capture/wiring-20261205/'
SPEC_DIR = Path(__file__).resolve().parent
spec = json.load(open(BASE + 'spec.json'))
hand = yaml.safe_load(open(SPEC_DIR / 'hand-spec.yaml')) or {}
merged = {r['id']: r for r in spec['upsert']}
for r in hand.get('upsert', []): merged[r['id']] = r
spec['upsert'] = list(merged.values())
J = json.load(open(BASE + 'routes.json'))
PS = yaml.safe_load(open(SPEC_DIR / 'point-spec.yaml'))
GEO = yaml.safe_load(open('config/layout/model-geometry.yaml'))
V = {v['id']: (v['x'], v['z']) for v in GEO['vertices']}
P = {p['id']: dict(p) for p in J['points']}
P.update(json.load(open(BASE + 'points-resolved.json')))
HVAC = yaml.safe_load(open('config/hvac.yaml'))
for plan in HVAC.get('plans', []):
    for anchor in plan.get('diagram', {}).get('anchors', []):
        if isinstance(anchor.get('position'), dict):
            P[anchor['id']] = {'px': anchor['position']['x'], 'pz': anchor['position']['z'], 'height': anchor['position'].get('y')}
SHAFT = {'x': 10.8655, 'z': 2.01, 'y': 0.02}
# 命名轴线（config 顶层 axes 表，与解算器同义）：axis 字是该轴线的固定坐标轴，value 是其坐标；
# 沿轴跑动的是另一轴。axis_jog = 游标正交投影到轴线上（只动固定坐标），axis_run = 沿轴跑到 to（只动跑动坐标）。
AXES = {a['id']: a for a in (yaml.safe_load(open('config/mep-hvac-coordination.yaml')) or {}).get('axes', []) or []}
def move_axis(name):
    if name in ('x', 'z'): return name
    a = AXES[name]
    return 'z' if a['axis'] == 'x' else 'x'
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
        elif k == 'axis_jog':
            if AXES[st['axis']]['axis'] == 'z': z = AXES[st['axis']]['value']
            else: x = AXES[st['axis']]['value']
        elif k == 'axis_run':
            mv = move_axis(st['axis'])
            t = st['to'] if st['to'] != 'to' else (tp['px'] if mv == 'x' else tp['pz'])
            if mv == 'x': x = t
            else: z = t
        elif k == 'level': y = st['y']
        elif k == 'vertical_to': y = r['to_height']
        pts.append((x, y, z))
    return pts
COL = collections.defaultdict(str)
for r in spec['upsert']:
    if r['id'].startswith('weak'): COL[r['id']] = '#e03ccf'
    else:
        key = r['id'].split('-')[2]
        COL[r['id']] = {'kitchen': '#d62728', 'dishwasher': '#ff7f0e', 'oven': '#9467bd', 'living': '#1f77b4', 'master': '#2ca02c', 'study': '#17becf', 'rooms': '#8c564b', 'waterbar': '#7f7f7f', 'gbath': '#d62728'}.get(key, '#555')
S = 74.0; MX, MZ = 0.25, 0.25; LEG = 330
X0, X1, Z0, Z1 = -0.3, 16.8, -1.7, 10.0
WP = (X1 - X0 + 2 * MX) * S; H = (Z1 - Z0 + 2 * MZ) * S; Wd = WP + LEG
def px(x): return (x - X0 + MX) * S
def pz(z): return (z - Z0 + MZ) * S
o = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{Wd:.0f}" height="{H:.0f}" viewBox="0 0 {Wd:.0f} {H:.0f}" font-family="Noto Sans CJK SC, Source Han Sans SC, sans-serif">', f'<rect width="{Wd:.0f}" height="{H:.0f}" fill="#fbfbf7"/>',
     f'<text x="{px(X0) + 4:.0f}" y="20" font-size="16" font-weight="bold" fill="#222">整改方案 v2：gen.py 生成稿（候选 · 非放线依据）</text>']
for r in GEO['rooms']:
    o.append('<polygon points="' + ' '.join(f'{px(V[v][0]):.1f},{pz(V[v][1]):.1f}' for v in r['boundary']) + '" fill="#ffffff" stroke="#cfcfcf" stroke-width="1"/>')
for b in json.load(open(BASE + 'bays.json')):
    if b['depth'] <= 0.2: continue
    o.append('<polygon points="' + ' '.join(f'{px(x):.1f},{pz(z):.1f}' for x, z in b['outline']) + '" fill="#ffe9cf" stroke="#e8b070" stroke-width="1"/>')
for r in GEO['rooms']:
    if r['id'] == 'elevator_shaft': continue
    xs = [V[v][0] for v in r['boundary']]; zs = [V[v][1] for v in r['boundary']]
    o.append(f'<text x="{px((min(xs) + max(xs)) / 2):.1f}" y="{pz((min(zs) + max(zs)) / 2):.1f}" font-size="15" fill="#b8b8b8" text-anchor="middle">{r["name"]}</text>')
for w in J['walls']:
    a = (w['x1'], w['z1']); b = (w['x2'], w['z2'])
    if math.dist(a, b) < 1e-6 or w.get('suppressed'): continue
    sw = max(2, w['thickness'] * S)
    if w.get('demolish'):
        o.append(f'<line x1="{px(a[0]):.1f}" y1="{pz(a[1]):.1f}" x2="{px(b[0]):.1f}" y2="{pz(b[1]):.1f}" stroke="#c2185b" stroke-width="2" stroke-dasharray="8 5"/>'); continue
    o.append(f'<line x1="{px(a[0]):.1f}" y1="{pz(a[1]):.1f}" x2="{px(b[0]):.1f}" y2="{pz(b[1]):.1f}" stroke="{"#3f3f3f" if w.get("structure") == "shear" else "#9a9a9a"}" stroke-width="{sw:.1f}"/>')
    for op in (w.get('openings') or []):
        if op.get('type') not in ('door', 'pocket_door'): continue
        u = ((b[0] - a[0]), (b[1] - a[1])); L = math.hypot(*u); ux, uz = u[0] / L, u[1] / L
        off = (op['x'] - a[0]) * ux + (op['z'] - a[1]) * uz; wd = op.get('width') or 0
        s0, s1 = max(0, off - wd / 2), min(L, off + wd / 2)
        o.append(f'<line x1="{px(a[0] + ux * s0):.1f}" y1="{pz(a[1] + uz * s0):.1f}" x2="{px(a[0] + ux * s1):.1f}" y2="{pz(a[1] + uz * s1):.1f}" stroke="#ffffff" stroke-width="{sw:.1f}"/>')
# 落盘后的解算折线优先（apply.py 之后 routes.json 里就有本批全部路线）：图上画的必须是 lint 检查过的同一份几何；
# 路线还不在 routes.json 里（只跑了 gen.py、还没落盘）才退回 poly() 的游标推算。
REMOVED = set(hand.get('remove') or [])
RESOLVED = {r['id']: r['points'] for r in J['routes'] if r['id'] not in REMOVED}
def route_pts(r):
    if r['id'] in RESOLVED and len(RESOLVED[r['id']]) >= 2:
        return [(float(p['x']), float(p['y']) if p.get('y') is not None else 0.0, float(p['z'])) for p in RESOLVED[r['id']]]
    return poly(r)
for r in spec['upsert']:
    if r['id'] in REMOVED: continue
    pts = route_pts(r); col = COL[r['id']]
    d = ' '.join(f'{px(p[0]):.1f},{pz(p[2]):.1f}' for p in pts)
    dash = ' stroke-dasharray="7 4"' if r['layer'] == 'weak_power' else ''
    o.append(f'<polyline points="{d}" fill="none" stroke="#fff" stroke-width="5.5" opacity="0.7" stroke-linejoin="round"/>')
    o.append(f'<polyline points="{d}" fill="none" stroke="{col}" stroke-width="3.4" opacity="0.92" stroke-linejoin="round" stroke-linecap="round"{dash}/>')
    for st in r.get('penetration', []):
        pass
for r in spec['upsert']:
    if r['id'] in REMOVED: continue
    tp = P[r['to']] if isinstance(r['to'], str) else {'px': r['to']['x'], 'pz': r['to']['z']}; col = COL[r['id']]
    o.append(f'<circle cx="{px(tp["px"]):.1f}" cy="{pz(tp["pz"]):.1f}" r="4" fill="{col}" stroke="#fff" stroke-width="1.2"/>')
    nm = (r['to'] if isinstance(r['to'], str) else r['id'].split('-')[-1]).replace('sock_', '').replace('net_', '网口-')
    west = tp['px'] < 7.4 and r['id'].find('child') < 0
    o.append(f'<text x="{px(tp["px"]) + (-7 if west else 7):.1f}" y="{pz(tp["pz"]) - 5:.1f}" font-size="9.5" fill="#222" text-anchor="{"end" if west else "start"}">{nm}</text>')
o.append(f'<rect x="{px(10.8655) - 7:.1f}" y="{pz(2.01) - 7:.1f}" width="14" height="14" fill="#111"/>')
o.append(f'<text x="{px(10.8655) - 10:.1f}" y="{pz(2.01) + 20:.1f}" font-size="12" font-weight="bold" fill="#111" text-anchor="end">配电箱</text>')
lx = WP + 14; ly = 70
fam = collections.OrderedDict([('厨房插座', '#d62728'), ('洗碗机专线', '#ff7f0e'), ('微蒸烤专线', '#9467bd'), ('客餐厅电源', '#1f77b4'), ('主卧电源', '#2ca02c'), ('书房电脑', '#17becf'), ('三房电源', '#8c564b'), ('S1 专线', '#7f7f7f'), ('弱电网口', '#e03ccf')])
o.append(f'<rect x="{lx - 10}" y="{ly - 36}" width="{LEG - 6}" height="{22 * len(fam) + 110}" fill="#ffffff" fill-opacity="0.97" stroke="#999"/>')
o.append(f'<text x="{lx}" y="{ly - 13}" font-size="13" font-weight="bold" fill="#222">按回路（实线强电 / 虚线弱电）</text>')
for k, (nm, col) in enumerate(fam.items()):
    dash = ' stroke-dasharray="7 4"' if nm == '弱电网口' else ''
    o.append(f'<line x1="{lx}" y1="{ly + 22 * k + 8}" x2="{lx + 34}" y2="{ly + 22 * k + 8}" stroke="{col}" stroke-width="4"{dash}/>')
    o.append(f'<text x="{lx + 42}" y="{ly + 22 * k + 12}" font-size="12" fill="#222">{nm}</text>')
yy = ly + 22 * len(fam) + 14
for k, t in enumerate(['粗线=垫层内走地；圆点=插座位置；橙色=飘窗台面投影', '强/弱电平行段间隔 ≥0.30；门洞地面过线离门框 ≥0.15', '与给水管平行 ≥0.30（垂直交叉可）；排水管不交叉', '深灰墙=剪力墙  玫红虚线=待拆墙']):
    o.append(f'<text x="{lx}" y="{yy + 18 * k}" font-size="10.5" fill="#444">{t}</text>')
o.append('</svg>')
open(BASE + 'spec-plan.svg', 'w').write('\n'.join(o))
print('ok')
