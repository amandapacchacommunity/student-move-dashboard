"""Generate the dashboard's synthetic student-move data.

Writes:
  data/student_moves.json   one record per neighborhood (yearly counts + details)
  data/student_points.json  one point per synthetic student move, for the heat map

Every count in student_moves.json equals the number of points generated for
that neighborhood and year, so the cards, popups and heat map always agree.

All data is synthetic. Anchors sit near real campuses and CTA stations so the
glow clusters where students plausibly live; the counts are invented.

Run from the repo root:  python3 tools/generate_data.py
"""

import json
import math
import random
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
YEARS = ["2013", "2014", "2015", "2016", "2017"]
SEED = 2017

# name: map polygon name(s), yearly counts, anchors (lat, lng, weight), details.
# Each anchor gets a Gaussian cluster; spread is in degrees (~0.005 = 450 m).
NEIGHBORHOODS = [
    {
        "neighborhood": "Hyde Park",
        "years": [208, 204, 211, 207, 214],
        "anchors": [(41.7886, -87.5987, 3), (41.7995, -87.5880, 2), (41.7948, -87.5925, 1)],
        "zip": "60637", "avg_rent": 1450, "rent_trend": "steady",
        "transit": "Metra Electric and the #6 Jackson Park Express",
        "summary": "Steady anchor of the South Side, driven by University of Chicago students living within walking distance of campus.",
    },
    {
        "neighborhood": "Little Italy, UIC",
        "years": [158, 168, 163, 176, 189],
        "anchors": [(41.8708, -87.6505, 3), (41.8690, -87.6600, 1)],
        "zip": "60607", "avg_rent": 1650, "rent_trend": "up",
        "transit": "Blue Line (UIC-Halsted, Racine) and Pink Line",
        "summary": "UIC's front door. Demand climbs as the university adds students and older two-flats convert to shared rentals.",
    },
    {
        "neighborhood": "Sheffield & DePaul",
        "years": [176, 181, 178, 172, 168],
        "anchors": [(41.9245, -87.6550, 3), (41.9253, -87.6528, 1)],
        "zip": "60614", "avg_rent": 2050, "rent_trend": "up",
        "transit": "Red, Brown and Purple Lines at Fullerton",
        "summary": "DePaul's home base. Still a top pick, but slipping slightly as rising rents push students west.",
    },
    {
        "neighborhood": "Lincoln Park",
        "years": [148, 163, 171, 169, 165],
        "anchors": [(41.9214, -87.6413, 2), (41.9290, -87.6470, 1)],
        "zip": "60614", "avg_rent": 2150, "rent_trend": "up",
        "transit": "Brown, Purple and Red Line access",
        "summary": "Popular with undergraduates for campus proximity, restaurants and walkability. Peaked mid-decade as rents rose.",
    },
    {
        "neighborhood": "Logan Square",
        "years": [58, 87, 119, 151, 183],
        "anchors": [(41.9295, -87.7085, 3), (41.9217, -87.6976, 1)],
        "zip": "60647", "avg_rent": 1825, "rent_trend": "up",
        "transit": "Blue Line and major bus routes",
        "summary": "The breakout story: tripled since 2013 as students followed the Blue Line, nightlife and lower rents.",
    },
    {
        "neighborhood": "Lake View",
        "years": [141, 146, 137, 131, 124],
        "anchors": [(41.9397, -87.6533, 2), (41.9440, -87.6450, 1)],
        "zip": "60657", "avg_rent": 2000, "rent_trend": "up",
        "transit": "Red, Brown and Purple Line access",
        "summary": "Lake access and dense housing keep it popular, though its share is easing as prices climb.",
    },
    {
        "neighborhood": "Wicker Park",
        "years": [71, 93, 109, 123, 131],
        "anchors": [(41.9099, -87.6777, 3)],
        "zip": "60622", "avg_rent": 1950, "rent_trend": "up",
        "transit": "Blue Line at Damen and Division",
        "summary": "Draws art and design students with its music venues and a quick Blue Line ride downtown.",
    },
    {
        "neighborhood": "Lower West Side",
        "years": [31, 53, 79, 104, 127],
        "anchors": [(41.8578, -87.6694, 3), (41.8540, -87.6560, 1)],
        "zip": "60608", "avg_rent": 1500, "rent_trend": "up",
        "transit": "Pink Line and east-west bus routes",
        "summary": "Pilsen in the city's boundary data. Fast-rising pick for students drawn to its murals, food and lower rents near UIC.",
    },
    {
        "neighborhood": "Rogers Park",
        "years": [119, 127, 136, 142, 151],
        "anchors": [(42.0010, -87.6612, 3), (42.0084, -87.6656, 1)],
        "zip": "60626", "avg_rent": 1350, "rent_trend": "steady",
        "transit": "Red Line (Loyola, Morse) and Metra UP-North",
        "summary": "Loyola's lakeside neighborhood, among the most affordable student areas on the North Side.",
    },
    {
        "neighborhood": "Edgewater",
        "years": [79, 85, 91, 95, 101],
        "anchors": [(41.9836, -87.6588, 2), (41.9940, -87.6600, 1)],
        "zip": "60660", "avg_rent": 1450, "rent_trend": "steady",
        "transit": "Red Line (Bryn Mawr, Granville)",
        "summary": "Overflow from Loyola plus graduate students wanting quieter, lake-adjacent blocks.",
    },
    {
        "neighborhood": "West Loop",
        "years": [38, 57, 83, 103, 117],
        "anchors": [(41.8856, -87.6521, 3)],
        "zip": "60607", "avg_rent": 2450, "rent_trend": "up",
        "transit": "Green and Pink Lines at Morgan",
        "summary": "Graduate and professional students arriving as new towers open near the medical and tech corridors.",
    },
    {
        "neighborhood": "Loop",
        "years": [89, 97, 103, 109, 113],
        "anchors": [(41.8770, -87.6260, 2), (41.8827, -87.6278, 1)],
        "zip": "60605", "avg_rent": 2380, "rent_trend": "up",
        "transit": "All major CTA rail lines meet here",
        "summary": "Columbia College, Roosevelt and DePaul's Loop campus keep a dense core of students downtown.",
    },
    {
        "neighborhood": "Printers Row",
        "years": [44, 51, 56, 58, 61],
        "anchors": [(41.8730, -87.6290, 2)],
        "zip": "60605", "avg_rent": 2100, "rent_trend": "steady",
        "transit": "Red Line (Harrison) and Metra",
        "summary": "Converted lofts near Columbia College and Roosevelt.",
    },
    {
        "neighborhood": "Near South Side",
        "years": [69, 84, 97, 111, 119],
        "anchors": [(41.8676, -87.6260, 2), (41.8580, -87.6200, 1)],
        "zip": "60616", "avg_rent": 2150, "rent_trend": "up",
        "transit": "Red, Orange and Green Lines at Roosevelt",
        "summary": "South Loop high-rises, including large student residences near Roosevelt Road.",
    },
    {
        "neighborhood": "Near North Side",
        "aliases": ["Streeterville", "River North", "Gold Coast", "Magnificent Mile", "Old Town", "Rush & Division"],
        "years": [108, 117, 125, 129, 133],
        "anchors": [(41.8960, -87.6195, 3), (41.8930, -87.6340, 1), (41.9050, -87.6290, 1)],
        "zip": "60611", "avg_rent": 2400, "rent_trend": "up",
        "transit": "Red Line and dense CTA bus service",
        "summary": "Northwestern's Chicago campus keeps law and medical students in Streeterville despite high rents.",
    },
    {
        "neighborhood": "Douglas",
        "years": [96, 93, 97, 101, 99],
        "anchors": [(41.8349, -87.6270, 3)],
        "zip": "60616", "avg_rent": 1300, "rent_trend": "steady",
        "transit": "Green Line (35th-Bronzeville-IIT) and Red Line",
        "summary": "Illinois Tech's neighborhood in Bronzeville. Steady, campus-driven demand.",
    },
    {
        "neighborhood": "Bridgeport",
        "years": [22, 35, 51, 69, 87],
        "anchors": [(41.8471, -87.6467, 2), (41.8380, -87.6510, 1)],
        "zip": "60608", "avg_rent": 1400, "rent_trend": "steady",
        "transit": "Orange Line (Halsted) and the Archer bus",
        "summary": "Quieter streets and moderate rents, rising as students spread south from UIC and Pilsen.",
    },
    {
        "neighborhood": "Uptown",
        "years": [61, 67, 73, 79, 86],
        "anchors": [(41.9689, -87.6584, 2)],
        "zip": "60640", "avg_rent": 1500, "rent_trend": "down",
        "transit": "Red Line and lakefront express buses",
        "summary": "Lower rents with solid transit, popular with students commuting to Loyola or downtown.",
    },
    {
        "neighborhood": "Avondale",
        "years": [17, 29, 47, 63, 81],
        "anchors": [(41.9387, -87.7115, 2)],
        "zip": "60618", "avg_rent": 1550, "rent_trend": "up",
        "transit": "Blue Line at Belmont and multiple bus corridors",
        "summary": "Emerging pick for students priced out of Logan Square, one Blue Line stop north.",
    },
    {
        "neighborhood": "Ukrainian Village",
        "years": [37, 47, 61, 69, 77],
        "anchors": [(41.8990, -87.6840, 2)],
        "zip": "60622", "avg_rent": 1800, "rent_trend": "up",
        "transit": "Blue Line at Chicago and Division buses",
        "summary": "Walkable blocks between Wicker Park and UIC, popular with art students.",
    },
    {
        "neighborhood": "Lincoln Square",
        "years": [41, 44, 47, 51, 53],
        "anchors": [(41.9661, -87.6884, 2)],
        "zip": "60625", "avg_rent": 1650, "rent_trend": "steady",
        "transit": "Brown Line and North Side bus routes",
        "summary": "A calmer neighborhood with local shops and a more relaxed pace.",
    },
    {
        "neighborhood": "Kenwood",
        "years": [34, 39, 45, 47, 52],
        "anchors": [(41.8090, -87.5960, 2)],
        "zip": "60615", "avg_rent": 1400, "rent_trend": "steady",
        "transit": "Metra Electric and the #4 Cottage Grove",
        "summary": "Graduate students and families just north of the University of Chicago.",
    },
    {
        "neighborhood": "Garfield Ridge",
        "years": [11, 14, 19, 22, 27],
        "anchors": [(41.7868, -87.7522, 2)],
        "zip": "60638", "avg_rent": 1350, "rent_trend": "steady",
        "transit": "Orange Line at Midway and major road connections",
        "summary": "A stand-in for the Midway area, with moderate rents and airport-area access.",
    },
]


def point_in_ring(lng, lat, ring):
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > lat) != (yj > lat) and lng < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def polygons_of(geometry):
    if geometry["type"] == "Polygon":
        return [geometry["coordinates"]]
    return geometry["coordinates"]


def contains(polys, lat, lng):
    for poly in polys:
        if point_in_ring(lng, lat, poly[0]) and not any(
            point_in_ring(lng, lat, hole) for hole in poly[1:]
        ):
            return True
    return False


def bbox(polys):
    xs = [p[0] for poly in polys for p in poly[0]]
    ys = [p[1] for poly in polys for p in poly[0]]
    return min(ys), max(ys), min(xs), max(xs)


def main():
    rng = random.Random(SEED)
    geo = json.loads((ROOT / "data/neighborhoods.geojson").read_text())
    shapes = {}
    for f in geo["features"]:
        shapes.setdefault(f["properties"]["pri_neigh"], []).extend(polygons_of(f["geometry"]))

    records, points = [], []
    for n_idx, n in enumerate(NEIGHBORHOODS):
        names = n.get("aliases", [n["neighborhood"]])
        missing = [name for name in names if name not in shapes]
        if missing:
            raise SystemExit(f"No polygon named {missing} for {n['neighborhood']}")
        polys = [p for name in names for p in shapes[name]]
        lat0, lat1, lng0, lng1 = bbox(polys)
        total_w = sum(a[2] for a in n["anchors"])

        def sample():
            # Mostly Gaussian around anchors; a share spread across the area.
            for _ in range(400):
                if rng.random() < 0.18:
                    lat, lng = rng.uniform(lat0, lat1), rng.uniform(lng0, lng1)
                else:
                    pick = rng.uniform(0, total_w)
                    for a_lat, a_lng, w in n["anchors"]:
                        pick -= w
                        if pick <= 0:
                            break
                    spread = rng.choice([0.0035, 0.006, 0.009])
                    lat = rng.gauss(a_lat, spread * 0.75)
                    lng = rng.gauss(a_lng, spread)
                if contains(polys, lat, lng):
                    return round(lat, 5), round(lng, 5)
            raise SystemExit(f"Could not place a point in {n['neighborhood']}")

        for y_idx, count in enumerate(n["years"]):
            for _ in range(count):
                lat, lng = sample()
                points.append([lat, lng, y_idx, n_idx])

        record = {
            "neighborhood": n["neighborhood"],
            "zip": n["zip"],
            "years": dict(zip(YEARS, n["years"])),
            "avg_rent": n["avg_rent"],
            "rent_trend": n["rent_trend"],
            "summary": n["summary"],
            "transit": n["transit"],
        }
        if "aliases" in n:
            record["map_areas"] = n["aliases"]
        records.append(record)

    rng.shuffle(points)
    (ROOT / "data/student_moves.json").write_text(json.dumps(records, indent=2) + "\n")
    (ROOT / "data/student_points.json").write_text(
        json.dumps(
            {
                "note": "Synthetic. One point per simulated student move.",
                "fields": ["lat", "lng", "year_index", "neighborhood_index"],
                "years": YEARS,
                "neighborhoods": [n["neighborhood"] for n in NEIGHBORHOODS],
                "points": points,
            },
            separators=(",", ":"),
        )
        + "\n"
    )
    print(f"{len(records)} neighborhoods, {len(points)} points")
    for y_idx, year in enumerate(YEARS):
        top = sorted(NEIGHBORHOODS, key=lambda n: -n["years"][y_idx])[:3]
        print(year, sum(n["years"][y_idx] for n in NEIGHBORHOODS), [t["neighborhood"] for t in top])


if __name__ == "__main__":
    main()
