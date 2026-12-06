# FDH (File Download Helper)

웹 페이지의 동영상(HLS 스트림·직접 미디어 파일)을 감지해 저장하는 Chrome 확장임.
보유 영상 목록(파일목록)과 영상코드를 대조해 이미 가진 영상은 받지 않고, 브라우저를 다시 켜도 세그먼트 단위로 이어 받음.

> 버전 0.1.0 (1차 기능 구현). UI 개선 디자인은 Penpot에서 확정 진행 중이며 아직 코드에 반영되지 않음.

## 주요 기능

| 기능 | 설명 |
|---|---|
| 영상 감지 | 페이지가 요청하는 HLS(m3u8)·mp4 등 미디어를 자동 감지. 500KB 미만·세그먼트 요청은 무시 |
| HLS 받기 | 세그먼트 병렬 수집, 자동 재시도, AES-128 복호화, 화질 선택 |
| 헤더 재현 | 원래 요청의 Referer 등 헤더를 재현해 보호된 스트림도 받음 |
| 중복 차단 | 파일명 첫 단어(영상코드)로 파일목록과 대조. [중복]·[유사]·[등록]·[대기중] 표시 후 받기를 막음 |
| 대기열 | 동시 받기 수 제한, 브라우저 재시작 후 복구 |
| 이어/다시 받기 | 로그에서 미완료 항목을 골라 남은 세그먼트만 받거나 처음부터 받음 |
| 로그 | 작업·이벤트 기록, 날짜·상태·사이트·텍스트 필터, 컬럼 숨김, CSV·JSON 내보내기 |
| 파일목록 | json·csv·tsv·txt·xml 가져오기(병합), list.txt 내보내기, 검색·삭제. 완료한 다운로드는 자동 등록 |
| 파일명 편집 | 받기 전에 저장 파일명을 고침 |

범위 밖: YouTube, DRM 보호 영상.

## 설치

1. Chrome에서 `chrome://extensions` 열기
2. **개발자 모드** 켜기
3. **압축해제된 확장 프로그램을 로드합니다** → 이 저장소 폴더 선택
4. 툴바 퍼즐 아이콘에서 FDH 고정

코드를 고친 뒤에는 확장 카드의 새로고침(↻)을 누름. 최소 Chrome 116.

## 사용법

1. 영상이 있는 페이지에서 영상을 재생해 감지되게 함
2. 툴바의 FDH 아이콘을 눌러 패널을 엶
3. 파일명·화질을 확인하고 **받기**
4. 진행 상황은 패널, 지난 기록은 로그 페이지에서 확인함
5. 처음 쓸 때 파일목록 페이지에서 보유 목록(list.txt 등)을 가져오면 중복 차단이 동작함

## 개발

빌드 도구 없음(순수 ES module).

```
npm test                        # 단위 테스트 (node:test, Node 24)
node tools/hls-test-server.js   # 로컬 HLS 테스트 서버 http://localhost:8787
node tools/e2e.js               # Playwright Chromium E2E
```

## 디자인 시스템

시안(Penpot)과 코드가 같은 토큰 이름을 씀. 원본은 [docs/design-system/tokens.json](docs/design-system/tokens.json).

| 단계 | 내용 | 상태 |
|---|---|---|
| 1 | 토큰 정의·Penpot 등록 | 완료 |
| 2 | 시안에 토큰 적용 | 완료 |
| 3 | 코드 토큰 정리 | 완료 |
| 4 | 컴포넌트 정의 | 완료 |
| 5 | 시안 반복 요소 컴포넌트 교체 | 대기 |

## 문서

| 문서 | 내용 |
|---|---|
| [docs/DEV_GUIDE.md](docs/DEV_GUIDE.md) | 기획·요구사항·구조·작업 규칙 (개발자·에이전트용) |
| [docs/TODO.md](docs/TODO.md) | 단계별 작업 체크리스트 |
| [docs/HANDOFF.md](docs/HANDOFF.md) | 세션 인계: 현재 상태, 결정, 디자인, 이슈 (에이전트용) |
| [docs/LOGBOOK.md](docs/LOGBOOK.md) | 진행 기록 (사용자용) |
| [docs/design-system/](docs/design-system/README.md) | 디자인 시스템: 토큰·컴포넌트 정의, 단계별 보고서, 이벤트 로그 |
| [docs/design.md](docs/design.md) | 1차 설계 |
| [docs/handoff-from-vdh-analysis.md](docs/handoff-from-vdh-analysis.md) | VDH 분석 인계 원문, 참조 원칙 |

## 참고

감지·다운로드 동작 일부는 Video DownloadHelper의 동작 분석을 참고해 새로 작성함(코드 재사용 없음).
