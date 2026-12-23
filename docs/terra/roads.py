"""Build the static world road network. Run with Python 3, no GIS package needed."""
import collections
import hashlib
import json
from pathlib import Path
import struct
import sys
import urllib.request

SOURCE = ("https://raw.githubusercontent.com/nvkelso/natural-earth-vector/"
          "ca96624a56bd078437bca8184e78163e5039ad19/geojson/ne_10m_roads.geojson")
OUTPUT = Path("terra/data/roads.bin")

# Retain endpoints at junctions. At max phone zoom one pixel spans ~0.006°.
def simplify(points):
    if len(points) <= 2:
        return points
    x, y = points[0]
    dx, dy = points[-1][0] - x, points[-1][1] - y
    length2 = dx*dx + dy*dy
    best2 = 0.004**2
    pivot = None
    for i in range(1, len(points)-1):
        a, b = points[i][0]-x, points[i][1]-y
        t = max(0, min(1, (dx*a + dy*b) / length2)) if length2 else 0
        error2 = (a-t*dx)**2 + (b-t*dy)**2
        if error2 > best2:
            best2, pivot = error2, i
    if pivot is None:
        return [points[0], points[-1]]
    return simplify(points[:pivot+1])[:-1] + simplify(points[pivot:])

def encode(features):
    buckets = collections.defaultdict(list)
    for f in features:
        p, g = f["properties"], f["geometry"]
        if p["featurecla"] != "Road" or p["type"].startswith("Ferry"):
            continue
        rank = p["scalerank"]
        tier = 0 if rank <= 4 else 1 if rank <= 6 else 2
        coords = g["coordinates"]
        for line in [coords] if g["type"] == "LineString" else coords:
            points = []
            for x,y in simplify(line):
                pt = round((180+x)*180), round((90-y)*360)
                if not points or points[-1]!=pt:
                    points.append(pt)
            if len(points) < 2:
                continue
            x,y = points[len(points)//2]
            buckets[tier,x//900,y//1800].append(points)

    # Each bucket is a single Path2D at runtime. A long jump uses an absolute
    # coordinate pair. All other points use two signed one-byte deltas.
    buf = bytearray(struct.pack("<H",len(buckets)))
    counts = collections.Counter()
    for (tier,_,_), paths in sorted(buckets.items()):
        buf += struct.pack("<BH",tier,len(paths))
        counts[tier] += len(paths)
        for points in paths:
            a,b = points[0]
            buf += struct.pack("<HHH",len(points),a,b)
            for x,y in points[1:]:
                if abs(x-a)<128 and abs(y-b)<128:
                    buf += struct.pack("<bb",x-a,y-b)
                else:
                    buf += struct.pack("<bHH",-128,x,y)
                a,b = x,y
    print("Road sections by zoom group", dict(counts), "Bytes", len(buf))
    return buf

if __name__ == "__main__":
    raw = (Path(sys.argv[1]).read_bytes() if len(sys.argv)>1 else
           urllib.request.urlopen(SOURCE,timeout=90).read())
    if hashlib.sha256(raw).hexdigest() != "66a0c7b438e92fd124822cc5921cfa11042f48c294ade5e0f03f2c6640fd0248":
        raise ValueError("Unexpected Natural Earth version")
    OUTPUT.parent.mkdir(parents=True,exist_ok=True)
    OUTPUT.write_bytes(encode(json.loads(raw)["features"]))
