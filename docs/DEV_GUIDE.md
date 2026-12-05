# FDH 개발 가이드

FDH(File Download Helper) 개발자와 에이전트가 따라야 할 기획·요구사항·구조·작업 규칙을 정리한 문서임.
진행 상황은 [TODO.md](TODO.md), 세션 인계는 [HANDOFF.md](HANDOFF.md)를 봄.

## 1. 기획

### 목적
- 웹 페이지의 HLS(AES-128 포함)·직접 미디어 파일을 감지해 저장함
- 보유 영상 목록(파일목록)과 영상코드를 대조해 이미 가진 영상은 받지 않음
- 브라우저를 다시 켜도 세그먼트 단위로 이어 받음

### 배경
- Video DownloadHelper(VDH) 10.7.9.2 분석 결과를 바탕으로 새로 작성하는 Chrome MV3 확장임
- VDH를 패치하지 않음. 원리·알고리즘·경험값만 참고함 (원문: [handoff-from-vdh-analysis.md](handoff-from-vdh-analysis.md))

### 범위
| 단계 | 내용 |
|---|---|
| 1차 | HLS(AES-128)·직접 파일 감지/다운로드, mp4 먹싱, 화질 선택, 헤더 재현, 영속 큐, 중복 제한, 이어/다시 받기, 로그·파일목록 페이지, 팝업, 파일명 편집 |
| 1.5차 (UI 개선) | 다크·라이트 테마, 새 패널 UI, 상태 표시(툴바 배지·데스크톱 알림), 단축키, SmartNaming, 패널 형태(박스·윈도우·사이드바), 설정 페이지 |
| 2차 | DASH, 자막, mp3, mkv, 미리보기, 컨텍스트 메뉴 |
| 3차 | 사이트 전용 추출기 |

범위 밖: YouTube, DRM 해제, VDH 라이선스·Premium·원격 ruleset·서버 연동

## 2. 요구사항

### 영상코드·중복 판정
- 영상코드 = 파일명 앞뒤 공백을 지운 뒤 첫 글자부터 첫 공백(전각 공백 포함) 전까지. 비교는 대문자로 정규화함
- 파일목록에 영상코드를 포함한 코드가 있으면 받지 않음
  - [중복] 목록 코드가 영상코드를 포함함(파일명 무관). 예) ABC-123 → ABC-123·ABC-12345 중복, ABCD-123 아님. 12-05 유사·등록 통합
  - [대기중] 같은 코드가 이미 큐·진행 중
- 완료한 다운로드는 파일목록에 자동 추가함(source=download)

### 파일목록
- 중복 비교용 DB. json/csv/tsv/txt/xml을 읽어 병합하고, 원본 파일은 보관하지 않음
- 내보내기는 list.txt 형식

### 로그
- 수집할 수 있는 데이터는 최대한 남기고, 화면에서는 컬럼을 숨겨 줄임
- 미완료 항목을 필터(날짜·상태·사이트·텍스트)로 골라 이어 받기, 다시 받기(처음부터)를 함

### UI (Penpot 시안 확정본 기준)
- 패널: 섬네일, 파일명, 확장자+해상도+상태 뱃지, 기능 버튼 4개(폴더 열기, 파일 삭제, 새로고침, 받기/일시정지), 취소(✕), 진행 바
- 헤더 메뉴: 테마 전환, 로그, 설정
- 테마: 시스템(기본)/라이트/다크. 헤더 버튼은 라이트↔다크 토글
- 상태 6종: 검색 중, 검색 완료, 다운, 검색 종료(미감지), 완료, 오류(타임아웃·예외)
- 단축키: 앱 열기·닫기, 로그 화면, 받기
- 자세한 화면 구성과 색 대응은 [HANDOFF.md](HANDOFF.md)의 "디자인" 절을 봄

## 3. 구조

빌드 도구 없음. 순수 ES module. 최소 Chrome 116.

| 경로 | 역할 |
|---|---|
| `manifest.json` | MV3 선언. 권한: tabs, webNavigation, webRequest, declarativeNetRequestWithHostAccess, downloads, offscreen, storage, unlimitedStorage, notifications, scripting, `<all_urls>`. CSP `wasm-unsafe-eval` |
| `src/background/service.js` | 감지, 탭별 목록·배지, 큐·동시 실행, DNR 헤더 규칙, offscreen 관리, 저장, 로그 기록, 메시지 API |
| `src/offscreen/` | offscreen 문서. HLS Worker 호스트, OPFS 결과 파일로 blob URL 생성·정리 |
| `src/worker/hls-worker.js` | 세그먼트 병렬 수집, 재시도, AES-128 복호화, OPFS 기록, 결합, 저장 형식 변환 호출 |
| `src/worker/remux.js` | TS → MP4·MKV·MOV 리먹싱(libav.js) |
| `src/vendor/libav/` | libav.js 사용자 정의 빌드(fdh-remux). 구성·다시 빌드는 폴더 README |
| `src/lib/` | `m3u8.js` 파서, `videocode.js` 판정, `listimport.js` 가져오기, `filename.js`, `detect.js`, `db.js`(IndexedDB) |
| `src/popup/` | 팝업 패널 |
| `src/options/` | 설정 화면 |
| `src/ui/` | 디자인 토큰, 테마, 아이콘, 뱃지 CSS |
| `icons/` | 앱 아이콘 PNG(16/32/48 평면, 128/512 3D) |
| `src/pages/` | 로그(`log.*`), 파일목록(`files.*`), 공용(`common.css`, `util.js`) |
| `test/` | node:test 단위 테스트 |
| `tools/` | `hls-test-server.js`(로컬 HLS 서버), `e2e.js`(Playwright Chromium CDP E2E) |

### 처리 흐름
1. `webRequest.onSendHeaders`(extraHeaders)로 요청 헤더를 보관하고, `onResponseStarted`에서 미디어를 판정함
2. 감지 목록은 `chrome.storage.session`에 탭별로 둠
3. 받기 → `jobs`에 기록 → 큐(`max_concurrent_downloads`)
4. DNR `updateSessionRules`로 Referer 등 헤더를 재현함(condition: `tabIds:[TAB_ID_NONE]`, `requestDomains`)
5. offscreen 문서의 module Worker가 세그먼트를 받아 OPFS(`jobs/<id>/`)에 기록하고 결합함
6. blob URL(MIME 지정)을 `chrome.downloads.download`로 저장. 파일명은 `onDeterminingFilename`에서 지정함
7. 완료 시 파일목록 자동 추가, OPFS 정리, 로그 기록

### 데이터
- IndexedDB `fdh`: `jobs`, `segments`, `files`, `log` (필드는 [design.md](design.md))
- `chrome.storage.local`: 설정(`max_concurrent_downloads` 6, `preferred_quality` 1080, `download_directory` "", `theme` "system", `notify_complete`·`notify_error` true, `notify_dup` false, `log_hidden_cols`)
- `chrome.storage.session`의 `flags`: 패널을 열기 전까지 남기는 완료·오류 표시
- `chrome.storage.session`: 탭별 감지 목록

### 메시지 API (service worker)
`worker`, `detected`, `dupcheck`, `enqueue`, `remove-detected`, `jobs`, `abort`, `resume`, `restart`, `settings:get`, `settings:set`

### HLS 경험값 (VDH 동작 분석 참고)
병렬 4, 세그먼트 재시도 4회·500ms×n, playlist 재시도 5회, read timeout 30초, skip 35% 초과 시 중단, duration 95% 미만이면 미완료, IV가 없으면 sequence 번호

## 4. 개발 환경

```
npm test                        # 단위 테스트
node tools/hls-test-server.js   # http://localhost:8787 (AES-128, 360/720 variant, Referer 필수, seg3·seg17 첫 요청 503)
node tools/e2e.js               # Playwright Chromium 자동 E2E
SHOT=<폴더> node tools/e2e.js   # 패널 다크·라이트 화면 PNG 저장
PAUSE=1 node tools/e2e.js       # 일시정지·재개 검증(서버를 SEG_DELAY_MS=250으로 실행)
REAL=1 node tools/e2e.js        # 실제 TS 변환 검증(서버를 REAL_TS=<H.264/AAC .ts>로 실행)
```

- 실제 TS 예: `ffmpeg -f lavfi -i testsrc=size=640x360:rate=30 -f lavfi -i sine -t 12 -c:v libx264 -pix_fmt yuv420p -c:a aac -f mpegts sample.ts` (ffmpeg는 테스트 데이터 생성에만 씀)
- libav.js 다시 빌드: [src/vendor/libav/README.md](../src/vendor/libav/README.md). WSL Ubuntu의 `~/emsdk`, `~/libav.js`에 빌드 환경이 있음

- 설치: `chrome://extensions` → 개발자 모드 → 압축해제된 확장 로드 → 저장소 루트
- 코드 수정 후 확장 카드의 새로고침(↻)
- E2E Chromium 경로: `C:/Users/JR/AppData/Local/ms-playwright/chromium-1243/chrome-win64/chrome.exe`

## 5. 작업 규칙

### 공통
- 응답·문서·주석·커밋 메시지는 한글 음슴체. 식별자·명령어·고유명사는 영문
- 한 줄 주석은 설명 대상 바로 위, 주석 위에는 빈 줄 1개(블록 시작·연속 주석은 예외)
- 요청 범위 밖 수정 금지. 결과는 사실대로 보고하고 미검증 단계는 명시함

### 승인 필요 작업 (건별 승인, 명시적 지시가 있어도 실행 직전 확인)
- git: commit, push, main merge, force push, 히스토리 변경
- 파일: 삭제, 작업 범위 밖 수정, 기존 파일 전체 교체
- 환경: 의존성 추가·삭제, DB·운영 데이터 변경, secret 처리
- 외부: 업로드, 배포, 게시, 비용 발생 호출

### VDH 참조 원칙
- 허용: 원리·알고리즘·경험값·공개 라이브러리(m3u8-parser, mpd-parser, upstream libav.js, mux.js 등)
- 금지: VDH 번들 JS 복사·발췌, VDH 전용 libav 포크, VDH 문구·아이콘·브랜딩, 라이선스·서버 로직
- 참고한 부분은 주석·문서에 "VDH 동작 분석 참고"로 표기함
- OSS 라이선스 고지를 배포물에 포함하고 LGPL은 소스 링크를 둠

### 디자인
- 디자인 변경은 Penpot에 시안을 그리고 사용자 승인을 받은 뒤 구현함
- 디자인 시스템은 JR 디자인 시스템(주 색 `#0176F9`, Noto Sans KR/Roboto, 자간 -0.05em, radius 4)
- 확장에서는 외부 웹폰트를 불러오지 않음. Noto Sans KR이 없으면 Malgun Gothic으로 대체

### 테스트
- 순수 로직(`src/lib`)은 `test/*.test.js`에 단위 테스트를 둠
- 다운로드 흐름 변경은 `tools/e2e.js`로 확인함(HLS sha256 대조, 직접 파일 이름, 중복 차단)

## 6. 알려진 함정
- service worker에서 동적 `import()` 금지 → 확장 페이지에서 처리
- DNR 규칙 id는 `getSessionRules` 최댓값 기반 메모리 카운터로 발급(storage race 방지)
- blob에 MIME이 없으면 Chrome이 `.txt`로 저장함
- `onDeterminingFilename` 대기 이름은 downloadId가 아닌 url 키로, `download()` 호출 전에 등록
- `endJob`은 이미 끝난 상태면 무시(중복 호출)
- CDP `Browser.setDownloadBehavior`는 확장의 파일명 지정을 무시 → E2E는 Preferences의 `download.default_directory` 사용
- 공개 libav.js 빌드(default·webcodecs 등)에는 mpegts demuxer가 없음 → 사용자 정의 빌드 사용
- libav.js 구성에 `avformat`·`avcodec` 조각이 없으면 JS 연결 함수(`ff_init_demuxer_file` 등)가 빠짐. AAC 디코더가 없으면 샘플레이트가 0이라 MP4 헤더 쓰기가 실패함(-28)
- `ff_read_frame_multi`의 `unify: true` 결과는 배열이 아니라 `{0: [...]}`
- WebAssembly는 manifest CSP에 `wasm-unsafe-eval`이 있어야 실행됨
- Git Bash에서 `wsl ... bash /mnt/c/...` 실행 시 `MSYS_NO_PATHCONV=1` 필요(경로 변환됨)
