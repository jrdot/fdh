# [인계] File Download Helper(FDH) 신규 Chrome 확장 개발

VDH 10.7.9.2 분석 결과와 확정 사항임 (from 세션 vdhelper-d9)

## 보고서
VDH 기능 유지 가능성 검토 보고서: https://claude.ai/artifact/8M4tZb1f8bXLZiYEHkWCaB (Claude Docs 문서, docs 도구로 read 가능)

## 확정 사항 (사용자 결정)
1. 이름: File Download Helper(FDH). VDH를 패치하지 않고 새 확장으로 개발
2. 범위: VDH 기능을 최대한 유지. 제외는 YouTube, DRM 해제, VDH 라이선스·Premium·원격 ruleset·서버 연동뿐
   - 1차: HLS(AES-128)·직접 파일 감지/다운로드, mp4 먹싱, 화질 선택, 헤더 재현, 영속 큐, 중복 제한, 이어/다시 받기, 로그·파일목록 관리 페이지, 팝업 UI, 파일명 편집
   - 2차: DASH, 자막, mp3, mkv, SmartNaming(TOML), 사이드바, 컨텍스트 메뉴·단축키, 미리보기, 설정 전체
   - 3차: 사이트 전용 추출기
3. 중복 판정: 영상코드 기준 확정
   - 영상코드 = 파일명 첫 글자부터 첫 공백 전까지 (예: "FC2-PPV-4845263 기간…" → "FC2-PPV-4845263")
   - 파일목록에 영상코드가 있으면 다운로드 미실행
   - [중복] = 확장자 뺀 파일명까지 같음, [유사] = 영상코드만 같음 (처음 요청 기준 해석, 사용자 재확인 권장)
4. 파일목록 = 중복 비교용 DB. json/csv/txt/xml 등 형식 무관, 파일명 리스트 업로드로 병합
5. 이어 받기: 로그에서 미완료 항목을 사용자가 선택(전체·날짜·상태·사이트·텍스트 필터). 다시 받기: 처음부터. 세그먼트 단위 이어 받기 구현 권장
6. 로그: 수집 가능한 데이터를 최대한 수집한 뒤 불필요 컬럼을 하나씩 제외

## VDH 참조 원칙 (사용자 제공 원문)

새 확장은 Video DownloadHelper(VDH)의 원리와 알고리즘을 참고해 독립적으로 새로 작성함. VDH 코드를 재사용하지 않음.

### 허용: 원리·알고리즘 활용
- 아키텍처와 처리 흐름
  - webRequest 감지 → declarativeNetRequest 헤더 재현 → offscreen 문서 안 Worker → OPFS 임시 저장 → chrome.downloads 저장
- 판정 규칙과 경험값
  - 500KB 미만 무시
  - 세그먼트 병렬 4개
  - 재시도 횟수·간격
  - skip 비율 35%를 넘으면 중단
  - 미완료 판정 기준(duration 95%, size 90%)
- 데이터 설계 아이디어
  - download_args 필드 구성
  - 종료 사유 분류
  - 진행률 메시지 형식
- 공개 라이브러리 선택과 사용
  - m3u8-parser, mpd-parser, upstream libav.js, mux.js 등
  - 각 라이브러리의 라이선스를 지킴

### 금지: 표현물 재사용
- VDH 번들 JS(service, download_worker, content, injected)를 복사·수정·발췌해 넣지 않음
- VDH 전용 libav 포크 wasm·mjs를 사용하지 않음
  - 같은 기능이 필요하면 upstream libav.js로 직접 구성함
- VDH 고유의 UI 문구, 아이콘, 이름, 브랜딩을 사용하지 않음
- VDH 라이선스·Premium·원격 ruleset·서버 연동 로직은 구현하지 않음

### 작업 규칙
- VDH 코드는 동작을 이해하는 용도로만 읽음
  - 구현은 이해한 원리를 바탕으로 새 코드로 작성함
  - 축약된 식별자나 코드 구조를 그대로 옮기지 않음
- 분석 결과를 참고해 구현한 부분은 주석이나 문서에 "VDH 동작 분석 참고"로 출처를 남김
  - 코드를 인용하지 않고 원리만 서술함
- 오픈소스 라이브러리의 라이선스 고지는 배포물에 포함함
  - LGPL(FFmpeg)은 소스 링크를 함께 둠
- DRM 보호 영상 해제와 YouTube 다운로드는 범위 밖임

## 분석 핵심 (재현 대상 원리)

### 처리 흐름
1. webRequest `onResponseStarted`로 미디어를 감지함
2. 사용자가 다운로드할 미디어를 선택함
3. 큐에 넣음
4. declarativeNetRequest `updateSessionRules`로 Referer·Cookie·Origin 등 금지 헤더를 주입함
   - 대상은 xmlhttprequest, urlFilter는 세그먼트 디렉터리별로 둠
5. offscreen 문서(reason WORKERS) 안의 module Worker가 받음
6. OPFS에 기록함
7. blob URL을 만듦
8. `chrome.downloads.download`로 저장함
   - conflictAction은 uniquify
   - `onDeterminingFilename`로 파일명을 강제함

### 감지
- HLS: content-type이 mpegurl이거나 URL에 m3u8이 있음
- DASH: URL이 .mpd이거나 content-type이 dash임
- 직접 미디어: type=media이거나 video/audio content-type. 500KB 미만은 무시
- `.ts`/`.m4s` 세그먼트 요청은 무시
- 요청 헤더는 `onSendHeaders`(extraHeaders)로 requestId별로 보관함
- master playlist는 m3u8-parser로 파싱하고 해상도 → bitrate 순으로 정렬함. 기본 화질은 preferred_quality(1080)

### HLS 수집 경험값
- 병렬 4개, throttle이면 1개
- manifest 재시도 5회
- 세그먼트 재시도 4회, 간격 500ms×n
- read timeout 30초
- skip 비율이 35%를 넘으면 중단
- AES-128은 WebCrypto AES-CBC로 복호화. IV가 없으면 sequence 번호 기반

### 종료와 진행률
- 미완료 판정: duration 95% 미만 또는 size 90% 미만이면 percentage_incomplete. 5% 이하에서 실패하면 부분 파일을 폐기함
- 종료 사유: `end_of_file` 또는 `{user_abort, e4XX_5XX_failure, other_failure, percentage_incomplete}`
- 진행률
  - status: queuing, downloading, finalizing
  - 필드: percent, fetched_bytes_count, output_duration_s
  - 전송 주기: 500ms

### 이어 받기 관련
- VDH는 서비스 워커가 시작될 때 OPFS를 전부 삭제함. 그래서 세션 간 이어 받기가 없음
- FDH는 IndexedDB job 레코드와 세그먼트별 OPFS 저장으로 해결함

### 설정 키 참고
| 키 | 기본값·값 |
|---|---|
| max_concurrent_downloads | 6 |
| preferred_quality | 1080 |
| preferred_av_muxer | mp4, mkv |
| show_desktop_notifications | — |
| history_days | — |
| include_subtitles | — |
| preferred_audio_languages | — |
| dockmode | popup, sidebar |
| preview_mode | — |
| use_context_menu | — |
| download_directory | — |
| smartnaming | — |

### 라이브러리와 권한
- 라이브러리
  - m3u8-parser, mpd-parser: Apache-2.0
  - upstream libav.js: FFmpeg LGPL 2.1
  - mux.js: Apache-2.0
  - mp4box.js: BSD-3
  - smol-toml: BSD-3
  - CSP에 `'wasm-unsafe-eval'` 필요
- 권한
  - tabs, webNavigation, webRequest, scripting, declarativeNetRequest, downloads, offscreen, sidePanel
  - storage, unlimitedStorage, notifications, contextMenus
  - host: `<all_urls>`

## 실사용 정보
- 사용자는 일반 webRequest 감지로 잡히는 m3u8_playlist 스트리밍 사이트를 주로 씀. 전용 추출기가 필요 없음
- 기존 VDH 로깅 패치판에서 queued, started, completed, cancelled 이벤트가 정상 기록됨을 확인함

## 참고 자료 위치 (사용자 로컬 PC)
- VDH 원본 압축해제본: `C:\Users\JR\vs\VDHelper` (git 저장소, 미커밋 `vdh-logpatch/` 포함)
- 로깅 패치판: `C:\Users\JR\vs\VDHelper-logpatched`

## 다음 단계 제안
1. 설계 문서 작성
2. 사용자 승인
3. 구현 계획
4. 1차 범위 구현

사용자 지침: 한글 음슴체로 씀. commit, push, 의존성 추가 등은 실행 전에 승인을 받음.
