"""Get freely reusable thumbnails with author and license data for TerraInstinct."""
import json
import pathlib
import time
import urllib.parse as url
import urllib.request as http

out = pathlib.Path("atlas")
out.mkdir(exist_ok=True)
places = json.loads(pathlib.Path("terra/data/places.json").read_text())[1]
names = [row[0] for row in places if row[4] == 1]
titles = {
    "Great Wall at Mutianyu": "Mutianyu",
    "Christ the Redeemer": "Christ the Redeemer (statue)",
    "St. Basil’s Cathedral": "Saint Basil's Cathedral",
    "Petra": "Petra",
    "Sanchi Stupa": "Sanchi",
    "Fushimi Inari Shrine": "Fushimi Inari-taisha",
    "Grand Palace of Bangkok": "Grand Palace",
    "Karnak Temple": "Karnak",
    "The Little Mermaid": "The Little Mermaid (statue)",
    "Gyeongbokgung Palace": "Gyeongbokgung",
    "St. Mark’s Basilica": "St Mark's Basilica",
    "Lalibela Churches": "Rock-Hewn Churches, Lalibela",
    "Baiterek Tower": "Baiterek (monument)",
    "Registan Square": "Registan",
    "Maritime Museum of Ushuaia": "Ushuaia Prison",
    "Hungarian Parliament": "Hungarian Parliament Building",
    "Tiger’s Nest Monastery": "Paro Taktsang",
    "Bayon Temple": "Bayon",
    "Wawel Castle": "Wawel Royal Castle",
}
agent = "TerraInstinct/1.0 (https://github.com/p-prakhar/p-prakhar.github.io; educational geography game)"
def get(address):
    req = http.Request(address, headers={"User-Agent": agent})
    with http.urlopen(req, timeout=15) as r:
        return r.read(3500000)

def query(domain, **params):
    time.sleep(1)
    params.update(action="query", format="json", formatversion=2)
    obj = json.loads(get("https://" + domain + "/w/api.php?" + url.urlencode(params)))
    if "error" in obj:
        raise ValueError(obj["error"])
    return obj["query"]

def chunks(items, n=35):
    for j in range(0,len(items),n):
        yield items[j:j+n]

def collect():
    files = {}
    for group in chunks(names):
        data = query("en.wikipedia.org", prop="pageimages", piprop="name", pilicense="free",
                     redirects=1, pilimit=50, titles="|".join(titles.get(n,n) for n in group))
        redirects = {row["from"]:row["to"] for row in data.get("normalized",[])+data.get("redirects",[])}
        index = {row["title"]:row.get("pageimage") for row in data["pages"]}
        for n in group:
            t = titles.get(n,n)
            for _ in range(4):
                t = redirects.get(t,t)
            if index.get(t):
                files[n] = "File:" + index[t].replace("_"," ")
    photos = {}
    for group in chunks(list(files)):
        data = query("commons.wikimedia.org", prop="imageinfo", iiprop="url|extmetadata|mime",
                     iiurlwidth=500, iiextmetadatafilter="LicenseShortName|Attribution|LicenseUrl|Credit|Artist|Restrictions",
                     titles="|".join(files[k] for k in group))
        index = {p["title"]:p["imageinfo"][0] for p in data["pages"] if p.get("imageinfo")}
        for n in group:
            if files[n] in index:
                photos[n] = index[files[n]]
    return photos

photos = collect()
(out / "photos.json").write_text(json.dumps(photos,ensure_ascii=False))
print("Available",len(photos))
for i,name in enumerate(names):
    f = photos.get(name,{})
    lic = f.get("extmetadata",{}).get("LicenseShortName",{}).get("value","")
    addr = f.get("thumburl","")
    if not lic.startswith(("CC BY","CC0","Public domain")) or not addr.startswith("https://upload.wikimedia.org/wikipedia/commons/") or f["mime"] not in ("image/jpeg","image/png","image/webp"):
        print("Skip",i,name,lic)
        continue
    try:
        time.sleep(1.1)
        b = get(addr)
        (out / ("%02d.img" % i)).write_bytes(b)
        print(i,name,lic,len(b))
    except Exception as e:
        print("Thumbnail failed",i,str(e))
        if getattr(e,"code",0) in (403,429):
            break
