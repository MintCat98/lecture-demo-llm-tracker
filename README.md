# 쇼핑 할인 정보 트래커

## 테스트 빌드 방법

1. 터미널에 `python3 -m http.server 8000` 입력
2. 크롬 브라우저 주소창에서 `localhost:8000` 입력

## 수집 방법

- 자동: GitHub Actions(`.github/workflows/collect.yml`)가 15분마다 `collect.py`를 실행해서 `data/data.json`을 갱신합니다.
- 직접 한 번 돌려보기: 터미널에 `python3 collect.py` 입력 (Windows는 `python collect.py`)
- 검색어 바꾸기: `config.json`의 `queries`만 고치면 됩니다.
