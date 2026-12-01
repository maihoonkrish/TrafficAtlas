"""Rebuild the bundled traffic observations and offline map using pinned public inputs."""

import csv
import io
import json
import re
from datetime import datetime, timedelta
from pathlib import Path
from urllib.request import urlopen

HERE = Path(__file__).resolve().parent
COMMITS = {
    "lehaifeng/T-GCN": "e256572736291433f8fe5c5d432b0100184805d5",
    "liyaguang/DCRNN": "602afd9d767d3aa1c9b3eac51710d6aeee12c227",
    "TravelMapping/HighwayData": "728683055842dd220503c8656160248e0db93837",
    "codeforgermany/click_that_hood": "48ba05ad4c6969e3b3c25735492169227ae411f1",
    "streetsforall/hsla_data_analysis": "f9feaea2aff97603931febc961ce99420fcdd0b9",
    "wykhuh/after-inaturalist-r": "bb0fe617064bf7e65e1c577531b85c68220df86d",
}
STATIONS = {
    "717804": ("I-405 · Sepulveda Pass", "i405"),
    "769388": ("US-101 · Hollywood", "us101"),
    "716960": ("I-5 · Atwater Village", "i005"),
    "767541": ("SR-2 · Glassell Park", "ca002"),
    "764424": ("SR-170 · North Hollywood", "ca170"),
    "773869": ("SR-134 · Burbank", "ca134"),
    "773012": ("SR-110 · Arroyo Seco", "ca110"),
    "769953": ("I-210 · La Cañada Flintridge", "i210"),
}
ROUTES = {
    "usai": ["i005", "i405", "i210", "i010", "i110"],
    "usaus": ["us101"],
    "usaca": ["ca002", "ca170", "ca134", "ca110", "ca118", "ca060", "ca027"],
}
BOUNDS = [-118.60, 33.98, -118.11, 34.29]
DETAIL_BOUNDS = [-118.56, 34.02, -118.14, 34.26]


def fetch(repository, path):
    url = f"https://raw.githubusercontent.com/{repository}/{COMMITS[repository]}/{path}"
    with urlopen(url, timeout=90) as response:
        return response.read().decode("utf-8-sig")


def dump(path, obj):
    temp = HERE / (path + ".tmp")
    temp.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    temp.replace(HERE / path)


def build_traffic():
    location_csv = fetch("liyaguang/DCRNN", "data/sensor_graph/graph_sensor_locations.csv")
    roads = []
    for row in csv.DictReader(io.StringIO(location_csv)):
        station = row["sensor_id"]
        if station in STATIONS:
            name, route = STATIONS[station]
            roads.append(dict(id=station, name=name, route=route,
                              lat=float(row["latitude"]), lon=float(row["longitude"])))
    speed_csv = fetch("lehaifeng/T-GCN", "data/los_speed.csv")
    readings = list(csv.DictReader(io.StringIO(speed_csv)))
    if len(roads) != len(STATIONS) or len(readings) != 7 * 24 * 12:
        raise ValueError("The input differs from the documented Los-loop extract.")
    network = dict(city="Los Angeles", unit="mph", metric="Speed", minutes=5,
                   timezone="America/Los_Angeles", source="Los-loop (T-GCN), derived from METR-LA",
                   sourceUrl="https://github.com/lehaifeng/T-GCN/blob/master/data/los_speed.csv",
                   quality="The source fills missing sensor readings by linear interpolation. "
                           "The published file does not identify those timestamps.", roads=roads)
    start = datetime(2012, 3, 1)
    temp = HERE / "observations.csv.tmp"
    with temp.open("w", newline="", encoding="utf-8") as out:
        writer = csv.writer(out, lineterminator="\n")
        writer.writerow(["time", "road", "value"])
        for index, row in enumerate(readings):
            time = (start + timedelta(minutes=5 * index)).isoformat()
            for road in roads:
                writer.writerow([time, road["id"], row[road["id"]]])
    temp.replace(HERE / "observations.csv")
    dump("network.json", network)


def inside(point, bounds):
    x, y = point[:2]
    west, south, east, north = bounds
    return west <= x <= east and south <= y <= north


def simplify(points, tolerance):
    """Douglas-Peucker simplification with geographic-degree tolerance at LA's latitude."""
    first, last = points[0], points[-1]
    dx, dy = last[0] - first[0], last[1] - first[1]
    norm = dx ** 2 + dy ** 2
    largest, index = 0, 0
    for i, p in enumerate(points[1:-1], 1):
        x, y = p[0] - first[0], p[1] - first[1]
        t = min(1, max(0, (x * dx + y * dy) / norm)) if norm else 0
        distance = (x - t * dx) ** 2 + (y - t * dy) ** 2
        if distance > largest:
            largest, index = distance, i
    if largest <= tolerance ** 2:
        return [[round(v, 5) for v in pt[:2]] for pt in (first, last)]
    return simplify(points[:index + 1], tolerance)[:-1] + simplify(points[index:], tolerance)


def build_map():
    lines = []
    for system, route_ids in ROUTES.items():
        for route in route_ids:
            wpt = fetch("TravelMapping/HighwayData", f"hwy_data/CA/{system}/ca.{route}.wpt")
            points = [[float(lon), float(lat)] for lat, lon in
                      re.findall(r"lat=(-?[\d.]+)&lon=(-?[\d.]+)", wpt)]
            keep = [inside(p, BOUNDS) for p in points]
            part = []
            for i, point in enumerate(points):
                if any(keep[max(0, i - 1):i + 2]):
                    part.append(point)
                elif part:
                    lines.append(dict(route=route, points=part))
                    part = []
            if part:
                lines.append(dict(route=route, points=part))

    def geometries(repo, path, bounds, tolerance):
        for feature in json.loads(fetch(repo, path))["features"]:
            geometry = feature["geometry"]
            kind = geometry["type"]
            # For area fills at this scale keep the exterior ring of each polygon.
            shapes = geometry["coordinates"] if kind.startswith("Multi") else [geometry["coordinates"]]
            for shape in shapes:
                path = shape[0] if "Polygon" in kind else shape
                if any(inside(p, bounds) for p in path):
                    yield feature["properties"], simplify(path, tolerance)

    areas = [dict(name=props["name"], points=points) for props, points in
             geometries("codeforgermany/click_that_hood", "public/data/los-angeles.geojson",
                        BOUNDS, .00085) if len(points) > 3]
    minor = [points for _, points in geometries("streetsforall/hsla_data_analysis",
             "hsla_mobility_plan/Transit_Enhanced_Network.geojson", DETAIL_BOUNDS, .00025)]
    rivers = [points for _, points in geometries("wykhuh/after-inaturalist-r",
              "data/cleaned/los_angeles_river.geojson", DETAIL_BOUNDS, .00025)]
    source = ("Travel Mapping highway waypoints; Click That 'Hood Los Angeles neighborhood "
              "boundaries (LA Times). Major streets from the Los Angeles Transit Enhanced Network "
              "via Streets For All. LA River footprint from Census hydrography via after-inaturalist-r.")
    dump("basemap.json", dict(lines=lines, areas=areas, bounds=BOUNDS,
                              source=source, minor=minor, rivers=rivers))


if __name__ == "__main__":
    build_traffic()
    build_map()
