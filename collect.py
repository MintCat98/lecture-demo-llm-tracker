"""뽐뿌 핫딜 RSS와 Google 뉴스 검색 RSS를 모아서 data/data.json으로 저장합니다.

- 검색어는 keywords.json에서 읽습니다. 이 파일은 웹페이지가 키워드를 바꿀 때 대신 고쳐 줍니다.
- 수집한 지 한 달(config.json의 keep_days)이 지난 글은 수집할 때마다 자동으로 지웁니다.
- 수강생은 이 파일을 고치지 않습니다. (보관 기간·개수는 config.json)
- 표준 라이브러리만 써서 pip 설치 없이 돌아갑니다.
- 실행: python3 collect.py   (Windows는 python collect.py)
"""

import difflib
import hashlib
import json
import re
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CONFIG_PATH = ROOT / "config.json"
KEYWORDS_PATH = ROOT / "keywords.json"
DATA_PATH = ROOT / "data" / "data.json"
KST = timezone(timedelta(hours=9))
USER_AGENT = "llm-tracker/1.0 (KAIST IT Academy class project)"
GOOGLE_NEWS_URL = "https://news.google.com/rss/search?q={q}&hl=ko&gl=KR&ceid=KR:ko"


# ---------- 가져오기 ----------

def fetch(url):
    """RSS 주소에서 XML을 받아옵니다. 브라우저인 척 하지 않습니다."""
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=20) as res:
        return res.read()


def iso(dt):
    return dt.astimezone(KST).strftime("%Y-%m-%dT%H:%M+09:00")


def parse_date(text):
    try:
        dt = parsedate_to_datetime(text)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=KST)
        return iso(dt)
    except (TypeError, ValueError):
        return iso(datetime.now(KST))


def make_id(prefix, link):
    return prefix + "-" + hashlib.sha1(link.encode("utf-8")).hexdigest()[:10]


def parse_xml(xml_bytes):
    """XML 선언의 인코딩(뽐뿌는 EUC-KR)대로 글자를 읽은 뒤 해석합니다."""
    m = re.match(rb"\s*<\?xml[^>]*encoding=[\"']([\w-]+)", xml_bytes)
    enc = m.group(1).decode() if m else "utf-8"
    if enc.lower() in ("euc-kr", "ks_c_5601-1987"):
        enc = "cp949"
    text = xml_bytes.decode(enc, errors="replace")
    text = re.sub(r"^\s*<\?xml[^>]*\?>", "", text)
    return ET.fromstring(text)


def text_of(item, tag):
    el = item.find(tag)
    return (el.text or "").strip() if el is not None else ""


# ---------- 뽐뿌 ----------

SHOP_RE = re.compile(r"^\[([^\]]+)\]")
PRICE_RE = re.compile(r"\(([^()/]*?\d[\d,]*\s*원)")


def parse_ppomppu(xml_bytes):
    root = parse_xml(xml_bytes)
    items = []
    for it in root.iter("item"):
        title = text_of(it, "title")
        link = text_of(it, "link")
        if not title or not link:
            continue
        shop = SHOP_RE.search(title)
        price = PRICE_RE.search(title)
        items.append({
            "id": make_id("pp", link),
            "source": "뽐뿌",
            "title": title,
            "shop": shop.group(1).strip() if shop else "",
            "price": price.group(1).strip() if price else "",
            "category": text_of(it, "category"),
            "summary": "",
            "link": link,
            "published": parse_date(text_of(it, "pubDate")),
        })
    return items


# ---------- Google 뉴스 ----------

def parse_google_news(xml_bytes, query):
    root = parse_xml(xml_bytes)
    items = []
    for it in root.iter("item"):
        title = text_of(it, "title")
        link = text_of(it, "link")
        if not title or not link:
            continue
        press = text_of(it, "source")
        # Google 뉴스 제목은 "기사 제목 - 언론사" 형태라서 언론사 부분을 떼어냅니다.
        if press and title.endswith(" - " + press):
            title = title[: -len(" - " + press)]
        elif " - " in title:
            title, press = title.rsplit(" - ", 1)
        items.append({
            "id": make_id("gn", link),
            "source": "뉴스",
            "title": title.strip(),
            "shop": press.strip(),
            "price": "",
            "category": query,
            "summary": "",
            "link": link,
            "published": parse_date(text_of(it, "pubDate")),
        })
    return items


# ---------- 정리 ----------

def normalize(title):
    return re.sub(r"[^0-9a-z가-힣]", "", title.lower())


def dedupe(items):
    """링크가 같으면 하나만, 뉴스는 제목이 거의 같으면(같은 보도자료) 하나만 남깁니다."""
    seen_links, kept, news_titles = set(), [], []
    for it in items:
        if it["link"] in seen_links:
            continue
        if it["source"] == "뉴스":
            key = normalize(it["title"])
            if any(difflib.SequenceMatcher(None, key, k).ratio() >= 0.9 for k in news_titles):
                continue
            news_titles.append(key)
        seen_links.add(it["link"])
        kept.append(it)
    return kept


def cap(items, max_items, max_per_query):
    """최신순 목록에서 뽐뿌는 max_items건, 뉴스는 검색어마다 max_per_query건까지만 남깁니다.

    따로 세는 이유: 한 검색어(또는 글이 많은 뽐뿌)가 자리를 다 차지하면 다른 키워드 소식이 밀려납니다.
    """
    counts, kept = {}, []
    for it in items:
        key = it["category"] if it["source"] == "뉴스" else None
        limit = max_per_query if key is not None else max_items
        if counts.get(key, 0) >= limit:
            continue
        counts[key] = counts.get(key, 0) + 1
        kept.append(it)
    return kept


def load_queries():
    """keywords.json의 키워드마다 Google 뉴스 검색어를 하나씩 돌려줍니다.

    형식: { "keywords": [ { "keyword": "모니터", "query": "모니터 할인" }, ... ] }
    query가 없으면 keyword 그대로 검색합니다.
    """
    data = json.loads(KEYWORDS_PATH.read_text(encoding="utf-8"))
    queries = []
    for kw in data.get("keywords", []):
        if isinstance(kw, str):
            kw = {"keyword": kw}
        q = str(kw.get("query") or kw.get("keyword") or "").strip()
        if q and q not in queries:
            queries.append(q)
    return queries


def load_old():
    try:
        data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
        # 3차시 수업용 가상 샘플은 첫 수집 때 지웁니다.
        return [it for it in data.get("items", []) if "-sample-" not in it.get("id", "")], data
    except (FileNotFoundError, json.JSONDecodeError):
        return [], {}


def main():
    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    keep_days = int(config.get("keep_days", 30))     # 수집한 지 이만큼(일) 지난 글은 지웁니다
    fresh_days = int(config.get("fresh_days", 7))    # 발행된 지 이만큼(일) 지난 글은 새로 받지 않습니다
    max_items = int(config.get("max_items", 300))
    max_per_query = int(config.get("max_per_query", 30))
    queries = load_queries()

    new_items, errors = [], []
    counts = {"뽐뿌": 0, "뉴스": 0}

    rss = config.get("ppomppu", {}).get("rss")
    if rss:
        try:
            got = parse_ppomppu(fetch(rss))
            new_items += got
            counts["뽐뿌"] += len(got)
        except Exception as e:  # 한 곳이 실패해도 나머지는 계속 수집
            errors.append({"source": "뽐뿌", "message": str(e)})

    for i, q in enumerate(queries):
        url = GOOGLE_NEWS_URL.format(q=urllib.parse.quote(q))
        if i:
            time.sleep(1)   # 검색어가 많을 때 연달아 요청하면 Google이 429(Too Many Requests)로 막습니다
        try:
            got = parse_google_news(fetch(url), q)
            new_items += got
            counts["뉴스"] += len(got)
        except Exception as e:
            errors.append({"source": "뉴스: " + q, "message": str(e)})

    old_items, old_data = load_old()
    # 검색어를 바꾸거나 키워드를 지웠으면, 예전 검색어로 모은 뉴스는 버립니다.
    old_items = [it for it in old_items if it["source"] != "뉴스" or it.get("category") in queries]

    now = datetime.now(KST)
    # 글마다 처음 수집한 시각(collected)을 적어 둡니다. 예전 data.json에는 이 값이 없어서 발행 시각으로 대신합니다.
    collected = {}
    for it in old_items:
        it.setdefault("collected", it["published"])
        collected[it["id"]] = it["collected"]

    # 새로 가져온 글: 최근 fresh_days 안에 발행된 글만 받고, 처음 보는 글에는 지금 시각을 수집 시각으로 적습니다.
    # (이 기준이 없으면, 지운 글을 Google 뉴스가 다시 돌려줄 때마다 새 글처럼 되살아납니다.)
    fresh_cutoff = iso(now - timedelta(days=fresh_days))
    fresh_items = [it for it in new_items if it["published"] >= fresh_cutoff]
    for it in fresh_items:
        it["collected"] = collected.get(it["id"], iso(now))

    # 예전 글: 수집한 지 keep_days가 지났으면 지웁니다.
    keep_cutoff = iso(now - timedelta(days=keep_days))
    kept_items = [it for it in old_items if it["collected"] >= keep_cutoff]
    expired = len(old_items) - len(kept_items)

    merged = dedupe(sorted(fresh_items + kept_items, key=lambda it: it["published"], reverse=True))
    merged = cap(merged, max_items, max_per_query)
    added = sum(1 for it in merged if it["id"] not in collected)

    print(f"뽐뿌 {counts['뽐뿌']}건, 뉴스 {counts['뉴스']}건 가져옴 → 새 글 {added}건, 오래돼서 지운 글 {expired}건, 저장 {len(merged)}건")
    for err in errors:
        print(f"[실패] {err['source']}: {err['message']}")

    if errors and not new_items:
        print("모든 수집이 실패해서 data.json을 그대로 둡니다.")
        sys.exit(1)

    # 목록이 그대로면 파일을 건드리지 않습니다 → Actions도 commit하지 않음
    same_items = [it["id"] for it in merged] == [it["id"] for it in old_data.get("items", [])]
    if same_items and errors == old_data.get("errors", []) and queries == old_data.get("queries"):
        print("새 글 없음")
        return

    DATA_PATH.parent.mkdir(exist_ok=True)
    DATA_PATH.write_text(json.dumps({
        "updated": iso(datetime.now(KST)),
        "note": "",
        "queries": queries,   # 이번 수집에 쓴 검색어 (페이지가 "내 키워드가 반영됐는지" 확인하는 데 씀)
        "errors": errors,
        "items": merged,
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
