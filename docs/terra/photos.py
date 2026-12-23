"""Get freely reusable thumbnails with author and license data for TerraInstinct."""
import json
import pathlib
import time
import urllib.parse as url
import urllib.request as http

out = pathlib.Path("atlas")
out.mkdir(exist_ok=True)
from pathlib import Path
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

def approved(f):
    m = f.get("extmetadata", {})
    license = m.get("LicenseShortName", {}).get("value","")
    u = url.urlsplit(f.get("thumburl",""))
    return (license.startswith(("CC BY","CC0","Public domain"))
            and u.scheme=="https" and u.hostname in {"thumb.wikimedia.org", "upload.wikimedia.org"}
            and u.path.startswith("/wikipedia/commons/")
            and f["mime"] in ("image/jpeg","image/png","image/webp"))


requests = json.loads(Path("docs/terra/views.json").read_text())
options = {}
for group in chunks(list(requests),25):
    data = query("commons.wikimedia.org",titles="|".join(requests[k] for k in group),
                 redirects=1,prop="imageinfo",iiprop="url|extmetadata|mime",iiurlwidth=500,
                 iiextmetadatafilter="LicenseShortName|Attribution|LicenseUrl|Credit|Artist|Restrictions")
    index = {p["title"]:p["imageinfo"][0] for p in data["pages"] if p.get("imageinfo")}
    redirects = {row["from"]:row["to"] for row in data.get("normalized",[])+data.get("redirects",[])}
    for k in group:
        title=requests[k]
        for _ in range(4): title=redirects.get(title,title)
        if title in index and approved(index[title]):
            options[k] = index[title]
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
