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
2. 키워드를 추가·삭제하면 페이지가 `keywords.json`을 대신 commit합니다. 수집은 바로 돌지 않고, 다음 정기 수집(15분마다) 때 그동안 바꾼 키워드를 한 번에 반영합니다. 페이지를 열어 두면 반영된 뒤 새 소식이 자동으로 나타납니다.
3. `관심사에 맞는 글만 보기`를 누르면 AI가 글을 거른 뒤, 엉뚱한 뉴스가 많이 섞인 키워드의 필터를 제안합니다. 덧붙일 말(예: `특가`)이나 뺄 말(예: `해외`)을 `적용하기`로 받아들이면 검색어가 `모니터 특가 -해외`처럼 만들어지고, 다음 수집부터 그 검색어로 모읍니다. 모인 글은 다시 AI가 거릅니다.

기다리지 않고 바로 모으고 싶으면 저장소의 Actions 탭 → collect → Run workflow를 누릅니다.

연결하지 않아도 키워드 추가·삭제는 되지만, 이미 모인 글을 화면에서 거르기만 합니다.

### 토큰 만들기

GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token

- Repository access: **Only select repositories** → 이 저장소 하나만
- Permissions → Repository permissions → **Contents: Read and write** (다른 권한은 필요 없음)

토큰은 브라우저(localStorage)에만 저장됩니다. 같은 계정의 다른 GitHub Pages 사이트도 같은 저장 공간을 쓰므로, 꼭 이 저장소 전용 토큰으로 만드세요.
