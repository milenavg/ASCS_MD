"""Downloads railways, major roads and the Danube from OpenStreetMap (Overpass)
and computes the real route of every segment in web/data.js.

Run (from the project root):
    python3 tools/osm_routes.py            # uses the cache in data/osm_raw if present
    python3 tools/osm_routes.py --refresh  # downloads again

Output: web/routes.js  ->  window.ROUTES = { "<segment id>": [[lat, lon], ...], ... }
Python standard library only, no external packages.
"""
import heapq
import json
import math
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "osm_raw"
OUT = ROOT / "web" / "routes.js"
DATA_JS = ROOT / "web" / "data.js"
OVERPASS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
]
BBOX = "45.0,26.9,48.6,30.9"  # S, W, N, E: Moldova + Iași, Galați, Reni, Odesa, Sulina

QUERIES = {
    "rail": f'[out:json][timeout:180];way["railway"="rail"]({BBOX});out geom;',
    # major roads everywhere; secondary roads only around Sculeni/Ungheni and Palanca
    "road": (
        f'[out:json][timeout:180];('
        f'way["highway"~"^(motorway|trunk|primary)(_link)?$"]({BBOX});'
        f'way["highway"~"^secondary$"](46.9,27.3,47.5,28.3);'
        f'way["highway"~"^secondary$"](46.3,29.8,46.7,30.8);'
        f');out geom;'
    ),
    "water": '[out:json][timeout:180];way["waterway"="river"](44.9,27.85,45.6,29.8);out geom;',
}
SNAP_KM = {"rail": 6.0, "road": 4.0, "water": 8.0}


def fetch(kind, refresh):
    RAW.mkdir(parents=True, exist_ok=True)
    f = RAW / f"{kind}.json"
    if f.exists() and not refresh:
        return json.loads(f.read_text())
    body = urllib.parse.urlencode({"data": QUERIES[kind]}).encode()
    last = None
    for url in OVERPASS:
        print(f"  downloading {kind} from {urllib.parse.urlparse(url).netloc}…", flush=True)
        try:
            req = urllib.request.Request(url, data=body, headers={"User-Agent": "ecartament-hackathon/0.1"})
            with urllib.request.urlopen(req, timeout=240) as r:
                raw = r.read()
            data = json.loads(raw)
            f.write_bytes(raw)
            return data
        except Exception as e:  # server busy -> try the next one
            print(f"    failed: {e}", flush=True)
            last = e
    raise SystemExit(f"No Overpass server responded: {last}")


def hav(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371.0 * 2 * math.asin(math.sqrt(h))


def build_graph(osm):
    g = {}
    for el in osm.get("elements", []):
        geom = el.get("geometry")
        if el.get("type") != "way" or not geom:
            continue
        pts = [(round(p["lat"], 7), round(p["lon"], 7)) for p in geom]
        for a, b in zip(pts, pts[1:]):
            d = hav(a, b)
            g.setdefault(a, {})[b] = d
            g.setdefault(b, {})[a] = d
    return g


def nearest(g, p):
    best, bd = None, 1e9
    for v in g:
        if abs(v[0] - p[0]) > 0.15 or abs(v[1] - p[1]) > 0.2:
            continue
        d = hav(v, p)
        if d < bd:
            best, bd = v, d
    return best, bd


def dijkstra(g, s, t):
    dist, prev, pq = {s: 0.0}, {}, [(0.0, s)]
    while pq:
        d, u = heapq.heappop(pq)
        if u == t:
            break
        if d > dist.get(u, 1e18):
            continue
        for v, w in g[u].items():
            nd = d + w
            if nd < dist.get(v, 1e18):
                dist[v], prev[v] = nd, u
                heapq.heappush(pq, (nd, v))
    if t not in dist:
        return None, None
    path, u = [t], t
    while u != s:
        u = prev[u]
        path.append(u)
    return path[::-1], dist[t]


def simplify(pts, tol=0.0015):
    """Douglas–Peucker in degrees (~150 m)."""
    if len(pts) < 3:
        return pts
    a, b = pts[0], pts[-1]
    dx, dy = b[0] - a[0], b[1] - a[1]
    n = math.hypot(dx, dy) or 1e-12
    i, dmax = 0, 0.0
    for k in range(1, len(pts) - 1):
        p = pts[k]
        d = abs(dy * (p[0] - a[0]) - dx * (p[1] - a[1])) / n
        if d > dmax:
            i, dmax = k, d
    if dmax <= tol:
        return [a, b]
    return simplify(pts[: i + 1], tol)[:-1] + simplify(pts[i:], tol)


def read_network():
    """Extract nodes and segments (endpoints + mode) from web/data.js."""
    js = DATA_JS.read_text()
    nodes = {k: (float(la), float(lo)) for k, la, lo in re.findall(r"(\w+): \{ n: '[^']*', ll: \[([\d.]+), ([\d.]+)\]", js)}
    edges = {}
    for eid, mode, path in re.findall(r"(\w+):\s+\{ name: '[^']*', mode: '(\w+)'.*?path: \[(.*?)\] \}", js):
        keys = re.findall(r"'(\w+)'", path)
        edges[eid] = (mode, keys[0], keys[-1])
    return nodes, edges


def main():
    refresh = "--refresh" in sys.argv
    nodes, edges = read_network()
    print(f"{len(nodes)} nodes, {len(edges)} segments from data.js")
    graphs = {}
    for kind in ("rail", "road", "water"):
        osm = fetch(kind, refresh)
        graphs[kind] = build_graph(osm)
        print(f"  {kind}: {len(graphs[kind])} vertices")

    routes, report = {}, []
    for eid, (mode, a, b) in edges.items():
        g = graphs["water" if mode == "water" else mode]
        sa, da = nearest(g, nodes[a])
        sb, db = nearest(g, nodes[b])
        lim = SNAP_KM["water" if mode == "water" else mode]
        if sa is None or sb is None or da > lim or db > lim:
            report.append(f"  {eid:4} {a}->{b}: node too far from the network ({da:.1f} / {db:.1f} km) — kept schematic")
            continue
        path, km = dijkstra(g, sa, sb)
        if not path:
            report.append(f"  {eid:4} {a}->{b}: no connected route in OSM — kept schematic")
            continue
        straight = hav(nodes[a], nodes[b])
        flag = "  ⚠ large detour" if km > 2.2 * straight + 10 else ""
        pts = [list(nodes[a])] + [list(p) for p in simplify(path)] + [list(nodes[b])]
        routes[eid] = [[round(x, 5), round(y, 5)] for x, y in pts]
        report.append(f"  {eid:4} {a}->{b}: {km:6.1f} km on network (straight line {straight:5.1f} km), {len(pts)} points{flag}")

    OUT.write_text(
        "// Generated by tools/osm_routes.py from OpenStreetMap (© OpenStreetMap contributors, ODbL). Do not edit by hand.\n"
        "window.ROUTES = " + json.dumps(routes, separators=(",", ":")) + ";\n"
    )
    print("\n".join(report))
    print(f"Wrote {OUT.relative_to(ROOT)}: {len(routes)}/{len(edges)} segments with real routes")


if __name__ == "__main__":
    main()
