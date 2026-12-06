# 디자인 토큰

원본: [tokens.json](tokens.json). Penpot에는 같은 이름으로 등록됨(세트 `core`·`dark`·`light`, 테마 그룹 `모드` / `다크`·`라이트`).

## 구조

| 층 | Penpot 세트 | 내용 | 테마별로 바뀌나 |
|---|---|---|---|
| 팔레트 | core | `palette.<hex>` 원색 62개 + 반투명 4개(`palette.<hex>-a<투명도%>`). 시안·코드에 쓰인 색 전부 | 아니오 |
| 공통 | core | 뱃지 색, 글꼴, 글자 역할, 모서리, 선 두께, 간격 | 아니오 |
| 의미 | dark · light | 화면 역할 이름. 두 세트의 이름이 같고 값만 다름. 값은 팔레트 참조 | 예 |

- 시안에는 의미 토큰을 우선 적용하고, 의미가 없는 색(브라우저 목업 등)만 팔레트 토큰을 씀
- 의미 토큰 이름 = `tokens.css`의 CSS 변수 이름(`bg` ↔ `--bg`)

## 의미 토큰 (dark · light 공통 이름)

| 분류 | 토큰 |
|---|---|
| 바탕 | `bg` `card` `side` `head` `input` `selected` `fn-box` `thumb` `thumb-2`(영상 자리) `track`(진행 막대 바탕·칩) `info-bg`(알림 배너·다운로드 칩) |
| 글자·아이콘 | `fg` `fg-2` `fg-3` `disabled` `pill` `pill-fg` `info-fg` `on-color`(색 바탕 위 흰 글자·아이콘, 라이트에서도 흰색) |
| 선 | `line` `line-soft` |
| 의미 색 | `primary` `primary-muted` `primary-pressed` `danger` `resume` `folder` `dup` `dup-fg` |
| 기능 버튼 | `fn-box` `fn-folder` `fn-pause` (삭제=`danger`, 다시 받기=`primary`, 이어 받기=`resume`) |
| 진행 바 | `bar` `bar-track` `bar-fail` `bar-fail-track` `bar-pause` `bar-pause-track` `bar-done` `bar-done-track` |
| 반투명 | `dup-overlay`(중복 카드 빨강, 다크 25%·라이트 30%) `dur-bg`(재생시간 검정 75%) `row-progress` `row-progress-pause`(로그 행 진행 25%) |

## 공통 토큰 (core)

| 분류 | 토큰 | 값 |
|---|---|---|
| 뱃지 | `badge.ok` `badge.err` `badge.err-bg` `badge.fg` `badge.muted` `badge.bg` `badge.gray` `badge.line` `badge.strong` | 테마 무관 |
| 글꼴 | `font.family.base` | Noto Sans KR |
| 글자 크기 | `font.size.10`~`font.size.24` | 10 11 12 13 14 16 18 20 22 24 |
| 굵기 | `font.weight.regular` `medium` `semibold` `bold` | 400 500 600 700 |
| 글자 역할 | `type.title-lg` 18/700, `type.title` 16/700, `type.label` 14/500, `type.body` 13/400, `type.body-strong` 13/500, `type.caption` 12/400, `type.badge` 11/700 | — |
| 모서리 | `radius.2xs` `xs` `sm` `md` `lg` `xl` `2xl` `3xl` `pill` | 2 3 4 6 8 10 12 14 20 |
| 선 두께 | `border.thin` `base` `thick` | 1 1.5 2 |
| 간격 | `space.2`~`space.24` | 2 4 6 8 10 12 14 16 20 24 |

## 이름 규칙
- 의미 토큰: 역할-변형(`bar-fail-track`). 상태 색은 상태 이름을 씀
- 공통 토큰: 분류.이름(`radius.sm`, `font.size.13`)
- 반투명 색은 투명도를 토큰 값(8자리 hex)에 넣음. Penpot은 토큰을 적용할 때 채우기 투명도를 1로 되돌리기 때문
- 새 색이 필요하면 팔레트에 추가 → 의미 토큰에서 참조. 시안·코드에 색 코드를 직접 쓰지 않음
