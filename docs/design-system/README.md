# FDH 디자인 시스템

Penpot 시안(파일 "FDH", 페이지 "FDH 패널 시안")과 코드(`src/ui/tokens.css`)가 같은 토큰·컴포넌트 이름을 쓰게 하기 위한 문서 모음임.

## 원칙
- 다크 테마 기준으로 만들고, 라이트 테마는 사용자 승인 후 같은 토큰 이름에 값만 채움
- 값보다 공통 항목(이름·구조) 정의가 우선. 값은 기존 시안·코드 값을 그대로 씀
- 원본은 [tokens.json](tokens.json). Penpot 토큰과 `tokens.css`는 이 파일을 따름

## 진행 상태

| 단계 | 내용 | 상태 | 보고서 |
|---|---|---|---|
| 1 | 토큰 정의·Penpot 등록 | 완료 | [01-tokens.md](reports/01-tokens.md) |
| 2 | 시안에 토큰 적용(색·글자·모서리) | 완료 | [02-apply-design.md](reports/02-apply-design.md) |
| 3 | 코드 토큰 정리 | 완료 | [03-code-tokens.md](reports/03-code-tokens.md) |
| 4 | 컴포넌트 정의 | 완료 | [04-components.md](reports/04-components.md) |
| 5 | 시안 반복 요소를 컴포넌트 인스턴스로 교체 | 완료 | [05-instances.md](reports/05-instances.md) |
| 라이트 | 라이트 토큰 세트·테마, 라이트 시안 보드, 코드 라이트 값 | 완료 | [06-light.md](reports/06-light.md) |

## 문서
- [tokens.md](tokens.md): 토큰 목록과 이름 규칙
- [components.md](components.md): 컴포넌트 목록과 규칙
- [EVENTS.md](EVENTS.md): 이슈·처리 과정·권장안 적용 결정 기록
- `reports/`: 단계별 보고서
