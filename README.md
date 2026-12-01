# 쇼핑 할인 정보 트래커

## 테스트 빌드 방법

1. 터미널에 `python3 -m http.server 8000` 입력
2. 크롬 브라우저 주소창에서 `localhost:8000` 입력

## 수집 방법

- 자동: GitHub Actions(`.github/workflows/collect.yml`)가 15분마다 `collect.py`를 실행해서 `data/data.json`을 갱신합니다.
- 직접 한 번 돌려보기: 터미널에 `python3 collect.py` 입력 (Windows는 `python collect.py`)

## 키워드 바꾸기

수집할 키워드는 `keywords.json`에 있고, 파일을 직접 고치지 않고 **웹페이지에서** 바꿉니다.

1. 페이지 위쪽의 `GitHub 연결하기`를 눌러 저장소(`owner/repo`)와 토큰을 넣습니다. (처음 한 번)
2. 키워드를 추가·삭제하면 페이지가 `keywords.json`을 대신 commit하고, 그 commit이 수집을 바로 실행합니다. 1–2분 뒤 새 소식이 화면에 나타납니다.
3. `관심사에 맞는 글만 보기`를 누르면 AI가 엉뚱한 뉴스가 많이 섞인 키워드의 검색어를 제안합니다. (예: `모니터` → `모니터 특가`) `적용하기`를 누르면 그 검색어로 다시 수집합니다.

연결하지 않아도 키워드 추가·삭제는 되지만, 이미 모인 글을 화면에서 거르기만 합니다.

### 토큰 만들기

GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token

- Repository access: **Only select repositories** → 이 저장소 하나만
- Permissions → Repository permissions → **Contents: Read and write** (다른 권한은 필요 없음)

토큰은 브라우저(localStorage)에만 저장됩니다. 같은 계정의 다른 GitHub Pages 사이트도 같은 저장 공간을 쓰므로, 꼭 이 저장소 전용 토큰으로 만드세요.
