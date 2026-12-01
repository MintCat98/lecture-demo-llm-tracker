# 쇼핑 할인 정보 트래커

## 테스트 빌드 방법

1. 터미널에 `python3 -m http.server 8000` 입력
2. 크롬 브라우저 주소창에서 `localhost:8000` 입력

## 수집 방법

- 자동: GitHub Actions(`.github/workflows/collect.yml`)가 15분마다 `collect.py`를 실행해서 `data/data.json`을 갱신합니다.
- 직접 한 번 돌려보기: 터미널에 `python3 collect.py` 입력 (Windows는 `python collect.py`)
- 오래된 글 지우기: 수집할 때마다, 수집한 지 한 달(30일)이 지난 글을 `data/data.json`에서 자동으로 지웁니다. 기간은 `config.json`의 `keep_days`로 바꿉니다. (`fresh_days`는 새로 받을 글의 발행일 기준: 최근 7일)

## 키워드 바꾸기

수집할 키워드는 `keywords.json`에 있고, 파일을 직접 고치지 않고 **웹페이지에서** 바꿉니다.

1. 페이지 위쪽의 `GitHub 연결하기`를 눌러 저장소(`owner/repo`)와 토큰을 넣습니다. (처음 한 번)
2. 키워드를 추가·삭제하면 페이지가 `keywords.json`을 대신 commit합니다. 수집은 바로 돌지 않고, 다음 정기 수집(15분마다) 때 그동안 바꾼 키워드를 한 번에 반영합니다. 페이지를 열어 두면 반영된 뒤 새 소식이 자동으로 나타납니다.
3. `에이전트 실행`을 누르면 AI가 글을 거른 뒤, 걸러진 글을 보고 뺄 말(예: `해외`)을 하나 골라 제안합니다. `승인하기`를 누르면 그 말이 제외어가 되어 화면에서 바로 빠지고, 검색어가 `모니터 -해외`처럼 만들어져 다음 수집부터 그 검색어로 모읍니다. 점수가 9/10 이상이 되거나, 3번을 채우거나, AI가 멈추기를 고를 때까지 되풀이하고, 회차마다 고른 행동·이유·점수 변화를 기록으로 보여줍니다.
   - 점수는 정답지 대신 AI 판단을 기준으로 냅니다: 키워드 필터를 통과한 글 가운데 AI가 남긴 글의 비율(10점 만점).
   - `자동 승인`을 켜 두면 `승인하기`를 기다리지 않고 제안을 바로 적용합니다. GitHub에 연결돼 있으면 그 제외어가 `keywords.json`에도 바로 저장되니, 결과를 믿을 수 있을 때만 켜세요.

기다리지 않고 바로 모으고 싶으면 페이지 위쪽의 `지금 수집하기`를 누릅니다. (GitHub의 정기 실행은 밀리거나 건너뛸 때가 있습니다.) 수집이 끝나면 새 소식이 바로 나타납니다. 토큰에 Actions 권한이 없으면 저장소의 Actions 탭 → collect → Run workflow로도 돌릴 수 있습니다.

연결하지 않아도 키워드 추가·삭제는 되지만, 이미 모인 글을 화면에서 거르기만 합니다.

### 토큰 만들기

GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token

- Repository access: **Only select repositories** → 이 저장소 하나만
- Permissions → Repository permissions → **Contents: Read and write** (키워드 저장), **Actions: Read and write** (`지금 수집하기`)
- 이미 만든 토큰은 새로 만들지 않고 토큰 설정에서 Actions 권한만 추가하면 됩니다.

토큰은 브라우저(localStorage)에만 저장됩니다. 같은 계정의 다른 GitHub Pages 사이트도 같은 저장 공간을 쓰므로, 꼭 이 저장소 전용 토큰으로 만드세요.
