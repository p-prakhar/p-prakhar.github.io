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
    return obj.get("query",{})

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


def approved(f):
    m = f.get("extmetadata", {})
    license = m.get("LicenseShortName", {}).get("value","")
    u = url.urlsplit(f.get("thumburl",""))
    return (license.startswith(("CC BY","CC0","Public domain"))
            and u.scheme=="https" and u.hostname in {"thumb.wikimedia.org", "upload.wikimedia.org"}
            and u.path.startswith("/wikipedia/commons/")
            and f["mime"] in ("image/jpeg","image/png","image/webp"))

alternate = {"CN Tower":"CN Tower Toronto", "Petronas Towers":"Petronas Twin Towers Kuala Lumpur",
             "Taipei 101":"Taipei 101 building", "The Little Mermaid":"Langelinie Copenhagen harbor",
             "Baiterek Tower":"Baiterek Astana", "Karnak Temple":"Karnak Temple Hypostyle Hall",
             "Maritime Museum of Ushuaia":"Presidio Ushuaia", "Gyeongbokgung Palace":"Gyeongbokgung Seoul",
             "Mysore Palace":"Mysore Palace India", "Gateway of India":"Gateway of India Mumbai",
             "Hassan II Mosque":"Hassan II Mosque Casablanca", "African Renaissance Monument":"African Renaissance Monument Dakar",
             "Sultan Qaboos Grand Mosque":"Sultan Qaboos Grand Mosque Muscat"}
photos = collect()
options = {}
for i,name in enumerate(names):
    if name in alternate or not approved(photos.get(name,{})):
        query_text = alternate.get(name,name)
        try:
            group = query("en.wikipedia.org",prop="images",imlimit=100,redirects=1,titles=titles.get(name,name))
            filenames = [im["title"] for p in group["pages"] for im in p.get("images",[])
                         if im["title"].lower().endswith((".jpg",".jpeg")) and "logo" not in im["title"].lower()]
            def score(filename):
                return sum(len(t) for t in query_text.lower().split() if t in filename.lower())
            filenames = sorted(filenames,key=score,reverse=True)[:15]
            if not filenames:
                print("Missing",name)
                continue
            result = query("commons.wikimedia.org",titles="|".join(filenames), prop="imageinfo", iiprop="url|extmetadata|mime",
                           iiurlwidth=500, iiextmetadatafilter="LicenseShortName|Attribution|LicenseUrl|Credit|Artist|Restrictions")
            for page in result.get("pages",[]):
                page["index"] = -score(page["title"])
        except Exception as e:
            print("Skipped",name,str(e))
            continue
        candidates = [p["imageinfo"][0] for p in sorted(result.get("pages",[]),key=lambda p:p["index"])
                      if p.get("imageinfo") and approved(p["imageinfo"][0])]
        for j,f in enumerate(candidates[:4]):
            options["%02d-%d" % (i,j)] = f
        print(name,len(candidates))
    elif name in photos:
        options["%02d" % i] = photos[name]
(out / "photos.json").write_text(json.dumps(options,ensure_ascii=False))
print("Available",len(options))
for key,f in options.items():
    try:
        time.sleep(0.85)
        b = get(f["thumburl"])
        (out / (key+".img")).write_bytes(b)
        print(key,len(b))
    except Exception as e:
        print("Thumbnail failed",key,str(e))
        if getattr(e,"code",0) in (403,429):
            break
