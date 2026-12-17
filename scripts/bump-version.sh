#!/usr/bin/env bash
# 앱 버전 올리기 — 배포(main에 올리기) 전에 한 번 실행한다.
#   scripts/bump-version.sh            → 지금 한국 시각으로 (예: 2026.12.17.1038)
#   scripts/bump-version.sh 2026.12.18 → 직접 정한 값으로
# index.html의 <meta name="app-version">, 모든 css/js 주소의 ?v= 값, 화면 하단 버전 표시가 함께 바뀐다.
# 버전이 바뀌면 휴대폰도 다음에 열 때 새 css/js를 받고, 열려 있던 앱에는 "새 버전이 나왔어요" 안내가 뜬다.
set -euo pipefail
cd "$(dirname "$0")/.."

new="${1:-$(TZ=Asia/Seoul date +%Y.%m.%d.%H%M)}"
if ! [[ "$new" =~ ^[0-9A-Za-z._-]+$ ]]; then
  echo "버전에는 숫자·영문·. _ - 만 쓸 수 있어요: $new" >&2
  exit 1
fi

old=$(sed -n 's/.*<meta name="app-version" content="\([^"]*\)".*/\1/p' index.html)
if [ -z "$old" ]; then
  echo "index.html에서 app-version을 찾지 못했어요." >&2
  exit 1
fi

old_re=$(printf '%s' "$old" | sed 's/[.]/\\./g')
sed -i \
  -e "s/\(<meta name=\"app-version\" content=\"\)$old_re\"/\1$new\"/" \
  -e "s/\(\.\(css\|js\)?v=\)$old_re\"/\1$new\"/g" \
  -e "s/\(<span id=\"app-version\">\)$old_re</\1$new</" \
  index.html

# 확인: 로컬 css/js가 빠짐없이 새 버전을 달았는지
missing=$(grep -nE '(href|src)="(css|js)/[^"?]+"' index.html || true)
stale=$(grep -c "$old_re" index.html || true)
if [ -n "$missing" ] || [ "$stale" != "0" ]; then
  echo "버전이 빠진 곳이 있어요:" >&2
  [ -n "$missing" ] && echo "$missing" >&2
  grep -n "$old_re" index.html >&2 || true
  exit 1
fi

count=$(grep -c "$new" index.html)
echo "버전 $old → $new (index.html $count곳)"
