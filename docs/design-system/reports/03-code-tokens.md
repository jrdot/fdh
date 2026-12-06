# 3단계 보고서: 코드 토큰 정리

날짜: 2026-12-06

## 결과

| 파일 | 변경 |
|---|---|
| `src/ui/tokens.css` | tokens.json과 맞춤. 추가: `--primary-pressed` `--on-color` `--bar` `--dup-overlay` `--dur-bg` `--row-progress` `--row-progress-pause`, 뱃지 토큰 9개(`--badge-*`, 테마 무관). `--bar-fail-track` #F4A3A3 → #F3A3A3 |
| `src/ui/badges.css` | 직접 쓴 색 21건 → 토큰 변수 |
| `src/popup/popup.css` | 직접 쓴 색 6건 → 토큰 변수(중복 카드, 섬네일 아이콘, 재생시간, 받기 버튼, 진행 바 글자·채움) |
| `src/options/options.css` | 직접 쓴 색 3건 → `--on-color` |
| Penpot | `on-color` 토큰 추가, 색 바탕 위 흰 글자 72건·아이콘 선 131건에 적용 |

- 확인: 패널·설정·뱃지 CSS에 직접 쓴 색 0건. 쓰는 변수는 모두 tokens.css에 정의돼 있음
- 테스트: `npm test` 23개 통과
- 미확인: 크롬에서 확장을 다시 불러와 보는 확인은 하지 않음

## 화면에 보이는 변화
- 재생시간 배경: 불투명 검정 → 75% 검정(시안과 같게)
- 실패 진행 바 트랙: #F4A3A3 → #F3A3A3(차이 거의 없음)

## 검토 필요 (권장안 적용함)
EVENTS E15~E18:
- `on-color` 추가(색 바탕 위 흰색)
- 재생시간 배경을 시안 값으로 맞춤
- 로그·파일목록 옛 화면 CSS 제외
- 그림자 색은 토큰화하지 않음

## 다음 단계
4단계: 반복 요소의 메인 컴포넌트 정의
