"""뽐뿌 핫딜 RSS와 Google 뉴스 검색 RSS를 모아서 data/data.json으로 저장합니다.

- 수강생은 이 파일을 고치지 않고 config.json만 고칩니다.
- 표준 라이브러리만 써서 pip 설치 없이 돌아갑니다.
- 실행: python3 collect.py   (Windows는 python collect.py)
"""

import difflib
import hashlib
import json
import re
import sys
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CONFIG_PATH = ROOT / "config.json"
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


def load_old():
    try:
        data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
        # 3차시 수업용 가상 샘플은 첫 수집 때 지웁니다.
        return [it for it in data.get("items", []) if "-sample-" not in it.get("id", "")], data
    except (FileNotFoundError, json.JSONDecodeError):
        return [], {}


def main():
    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    keep_days = int(config.get("keep_days", 7))
    max_items = int(config.get("max_items", 300))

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

    for q in config.get("google_news", {}).get("queries", []):
        url = GOOGLE_NEWS_URL.format(q=urllib.parse.quote(q))
        try:
            got = parse_google_news(fetch(url), q)
            new_items += got
            counts["뉴스"] += len(got)
        except Exception as e:
            errors.append({"source": "뉴스: " + q, "message": str(e)})

    old_items, old_data = load_old()
    cutoff = iso(datetime.now(KST) - timedelta(days=keep_days))
    merged = [it for it in new_items + old_items if it["published"] >= cutoff]
    merged = dedupe(sorted(merged, key=lambda it: it["published"], reverse=True))[:max_items]
    old_ids = {it["id"] for it in old_items}
    fresh = sum(1 for it in merged if it["id"] not in old_ids)

    print(f"뽐뿌 {counts['뽐뿌']}건, 뉴스 {counts['뉴스']}건 가져옴 → 새 글 {fresh}건, 저장 {len(merged)}건")
    for err in errors:
        print(f"[실패] {err['source']}: {err['message']}")

    if errors and not new_items:
        print("모든 수집이 실패해서 data.json을 그대로 둡니다.")
        sys.exit(1)

    # 목록이 그대로면 파일을 건드리지 않습니다 → Actions도 commit하지 않음
    if [it["id"] for it in merged] == [it["id"] for it in old_data.get("items", [])] and errors == old_data.get("errors", []):
        print("새 글 없음")
        return

    DATA_PATH.parent.mkdir(exist_ok=True)
    DATA_PATH.write_text(json.dumps({
        "updated": iso(datetime.now(KST)),
        "note": "",
        "errors": errors,
        "items": merged,
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
