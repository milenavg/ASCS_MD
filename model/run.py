"""Ecartament — resilience model for Moldova's freight corridors.

1. Multi-commodity minimum-cost flow (OR-Tools, GLOP): each origin→destination demand is a
   separate commodity; segments share one capacity in both directions; unmet demand is penalised,
   weighted by commodity priority (inputs.json → priority).
   Attacker and defender are scored on total tonnes delivered (the judging criterion).
2. Attacker: for k = 1..3, tries EVERY combination of k attackable segments and finds the one
   that leaves the fewest tonnes delivered (exact enumeration).
3. Defender: chooses the set of segments to harden (they can no longer be removed) that, within
   the budget, maximises tonnes delivered in the worst case (exact min-max, by enumeration).

Run:     .venv/bin/python model/run.py
Output:  web/results.js (read by the web app) and model/results.json
"""
import itertools
import json
import math
import re
import time
from pathlib import Path

from ortools.linear_solver.python import pywraplp

ROOT = Path(__file__).resolve().parent.parent
INP = json.loads((ROOT / "model" / "inputs.json").read_text())


# ---------- geometry: real lengths from OSM routes ----------
def hav(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371.0 * 2 * math.asin(math.sqrt(h))


def load_lengths():
    js = (ROOT / "web" / "data.js").read_text()
    nodes = {k: (float(la), float(lo)) for k, la, lo in re.findall(r"(\w+): \{ n: '[^']*', ll: \[([\d.]+), ([\d.]+)\]", js)}
    routes = {}
    rjs = ROOT / "web" / "routes.js"
    if rjs.exists():
        s = rjs.read_text()
        routes = json.loads(s[s.index("{"): s.rindex("}") + 1])
    km = {}
    for eid, e in INP["edges"].items():
        pts = routes.get(eid)
        if pts:
            km[eid] = sum(hav(p, q) for p, q in zip(pts, pts[1:]))
        else:
            km[eid] = 1.25 * hav(nodes[e["a"]], nodes[e["b"]])
    return km


# ---------- flow model ----------
class FlowModel:
    def __init__(self):
        self.edges = {k: v for k, v in INP["edges"].items() if v["cap"] > 0 and not v.get("uncertain")}
        self.dem = INP["demands"]
        self.km = load_lengths()
        s = pywraplp.Solver.CreateSolver("GLOP")
        self.s = s
        nodes = sorted({e["a"] for e in self.edges.values()} | {e["b"] for e in self.edges.values()})
        self.f = {}  # (c, eid, dir) -> var ; dir +1 = a->b, -1 = b->a
        self.u = {}
        for c, d in enumerate(self.dem):
            self.u[c] = s.NumVar(0, d["t"], f"u{c}")
            for eid in self.edges:
                for dr in (1, -1):
                    self.f[c, eid, dr] = s.NumVar(0, s.infinity(), f"f{c}_{eid}_{dr}")
        # flow conservation
        for c, d in enumerate(self.dem):
            for n in nodes:
                expr = []
                for eid, e in self.edges.items():
                    if e["a"] == n:
                        expr += [self.f[c, eid, 1], -self.f[c, eid, -1]]
                    elif e["b"] == n:
                        expr += [self.f[c, eid, -1], -self.f[c, eid, 1]]
                supply = 0
                if n == d["o"]:
                    supply = d["t"] - self.u[c]
                elif n == d["d"]:
                    supply = -(d["t"] - self.u[c])
                s.Add(sum(expr) == supply)
        # one shared capacity for both directions
        self.cap = {}
        for eid, e in self.edges.items():
            self.cap[eid] = s.Add(sum(self.f[c, eid, dr] for c in range(len(self.dem)) for dr in (1, -1)) <= e["cap"])
        # objective: penalty for unmet demand + transport cost
        obj = s.Objective()
        for c in range(len(self.dem)):
            # priority: undelivered fuel "costs" more than undelivered containers
            obj.SetCoefficient(self.u[c], INP["unmet_penalty"] * INP.get("priority", {}).get(self.dem[c]["p"], 1))
            for eid, e in self.edges.items():
                cost = self.km[eid] * INP["cost_per_tkm"][e["mode"]] + (INP["transshipment_cost_per_t"] if e.get("gauge_break") else 0)
                for dr in (1, -1):
                    obj.SetCoefficient(self.f[c, eid, dr], cost)
        obj.SetMinimization()
        self.solves = 0

    def solve(self, removed=(), detail=False):
        for eid in removed:
            self.cap[eid].SetUb(0)
        st = self.s.Solve()
        self.solves += 1
        assert st == pywraplp.Solver.OPTIMAL, f"LP not optimal for {removed}: {st}"
        delivered = [d["t"] - self.u[c].solution_value() for c, d in enumerate(self.dem)]
        out = {"t": sum(delivered)}
        if detail:
            prod = {p: 0.0 for p in INP["products"]}
            for c, d in enumerate(self.dem):
                prod[d["p"]] += delivered[c]
            out["c"] = prod
            out["od"] = delivered
            out["flows"] = {eid: sum(self.f[c, eid, dr].solution_value() for c in range(len(self.dem)) for dr in (1, -1)) for eid in self.edges}
        for eid in removed:
            self.cap[eid].SetUb(self.edges[eid]["cap"])
        return out


def main():
    t0 = time.time()
    m = FlowModel()
    base = m.solve(detail=True)
    demand_total = sum(d["t"] for d in INP["demands"])
    print(f"Baseline: {base['t']:.0f} of {demand_total} t/day delivered")

    attackable = [e for e, v in m.edges.items() if not v.get("external")]
    idx = {e: i for i, e in enumerate(attackable)}
    kmax = max(INP["k_values"])

    # 1) value of every attack combination (full enumeration)
    val = {}
    for k in range(1, kmax + 1):
        for S in itertools.combinations(attackable, k):
            val[S] = m.solve(S)["t"]
        print(f"  k={k}: {sum(1 for S in val if len(S) == k)} combinations evaluated")

    def mask(S):
        return sum(1 << idx[e] for e in S)

    ranked = {k: sorted(((v, mask(S), S) for S, v in val.items() if len(S) == k)) for k in range(1, kmax + 1)}

    def worst(k, hmask):
        for v, sm, S in ranked[k]:
            if sm & hmask == 0:
                return v, S
        return base["t"], ()

    # 2) defender: every hardening set within budget
    hardenable = [e for e in attackable if "harden_meur" in m.edges[e]]
    cost = {e: m.edges[e]["harden_meur"] for e in hardenable}
    budget = INP["budget_meur"]
    sets = [((), 0.0)]

    def grow(start, cur, c):
        for i in range(start, len(hardenable)):
            e = hardenable[i]
            if c + cost[e] <= budget + 1e-9:
                sets.append((cur + (e,), c + cost[e]))
                grow(i + 1, cur + (e,), c + cost[e])

    grow(0, (), 0.0)
    print(f"  {len(sets)} hardening sets within the €{budget}M budget")

    def seq_losses(S):
        """Split the total loss across segments, in the order in which each one hurts most."""
        left, cur, prev, out = list(S), [], base["t"], []
        while left:
            best = min(left, key=lambda e: val[tuple(sorted(cur + [e], key=attackable.index))])
            cur.append(best)
            left.remove(best)
            now = val[tuple(sorted(cur, key=attackable.index))]
            out.append([best, round(prev - now)])
            prev = now
        return out

    def pack(sol):
        return {
            "t": round(sol["t"]),
            "c": [round(sol["c"][p]) for p in INP["products"]],
            "flows": {e: round(v) for e, v in sol["flows"].items()},
        }

    scen, hard = {}, {}
    for k in INP["k_values"]:
        v0, S0 = worst(k, 0)
        best = None
        for H, c in sets:
            hm = mask(H)
            v, S = worst(k, hm)
            key = (round(v, 3), -c, -len(H))
            if best is None or key > best[0]:
                best = (key, H, c, v, S)
        _, H, c, v1, S1 = best
        scen[f"{k}-0"] = {**pack(m.solve(S0, detail=True)), "cut": seq_losses(S0)}
        scen[f"{k}-1"] = {**pack(m.solve(S1, detail=True)), "cut": seq_losses(S1)}
        hard[str(k)] = {
            "set": [{"id": e, "what": m.edges[e]["harden_what"], "cost": cost[e]} for e in H],
            "cost": round(c, 1),
        }
        print(f"k={k}: worst attack {S0} -> {v0:.0f} t/day | harden {H} (€{c:.1f}M) -> {v1:.0f} t/day, attack {S1}")

    prod_dem = {p: 0 for p in INP["products"]}
    for d in INP["demands"]:
        prod_dem[d["p"]] += d["t"]

    res = {
        "generated": time.strftime("%Y-%m-%d %H:%M"),
        "solver": "OR-Tools GLOP (pywraplp)",
        "lps": m.solves,
        "seconds": round(time.time() - t0, 1),
        "budget": budget,
        "counts": {
            "nodes": len({e["a"] for e in m.edges.values()} | {e["b"] for e in m.edges.values()}),
            "edges": len(m.edges),
            "attackable": len(attackable),
            "hardenable": len(hardenable),
            "od_pairs": len(INP["demands"]),
            "attack_sets": {str(k): len(ranked[k]) for k in ranked},
            "defense_sets": len(sets),
        },
        "note": INP.get("_note", ""),
        "demand": demand_total,
        "products": [{"id": p, "name": v["name"], "dir": v["dir"], "dem": prod_dem[p], "priority": INP.get("priority", {}).get(p, 1)} for p, v in INP["products"].items()],
        "baseline": {**pack(base), "od": [round(x) for x in base["od"]]},
        "edges": {e: {"cap": v["cap"], "km": round(m.km[e]), "harden_meur": v.get("harden_meur"), "external": bool(v.get("external"))} for e, v in m.edges.items()},
        "scen": scen,
        "hard": hard,
    }
    (ROOT / "model" / "results.json").write_text(json.dumps(res, ensure_ascii=False, indent=1))
    (ROOT / "web" / "results.js").write_text(
        "// Generated by model/run.py (OR-Tools). Do not edit by hand.\nwindow.RESULTS = " + json.dumps(res, ensure_ascii=False) + ";\n"
    )
    print(f"Done: {m.solves} LPs solved in {res['seconds']} s -> web/results.js")


if __name__ == "__main__":
    main()
