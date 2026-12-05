# FDH(File Download Helper) 설계 — 1차

근거: [handoff-from-vdh-analysis.md](handoff-from-vdh-analysis.md). 원리 참고 부분은 "VDH 동작 분석 참고"로 표기함.

## 목적
- 일반 스트리밍 사이트의 HLS(AES-128 포함)·직접 미디어 파일을 감지해 저장함
- 영상코드 기준으로 이미 보유한 영상은 받지 않음
- 브라우저 재시작 후에도 세그먼트 단위로 이어 받음

## 비목표
YouTube, DRM 해제, 라이선스·Premium·원격 ruleset·서버 연동

## 구조 (빌드 도구 없음, 순수 ES module)
| 경로 | 역할 |
|---|---|
| `src/background/service.js` | 감지, 화질 목록, 큐·동시 실행, DNR 헤더 규칙, offscreen 관리, downloads 저장, 로그 기록 |
| `src/offscreen/` | offscreen 문서(WORKERS). HLS Worker 실행, OPFS 결과 파일로 blob URL 생성 |
| `src/worker/hls-worker.js` | 세그먼트 병렬 수집·재시도·AES-128 복호화·OPFS 기록·결합 |
| `src/lib/*.js` | m3u8 파서, 영상코드·중복 판정, 파일목록 가져오기 파서, 파일명 정리, IndexedDB 래퍼 |
| `src/popup/` | 탭별 감지 목록, 화질 선택, 파일명 편집, 중복 표시, 진행 중 작업 |
| `src/pages/log.*` | 로그: 필터(날짜·상태·사이트·텍스트), 컬럼 숨김, 이어/다시 받기, CSV·JSON 내보내기 |
| `src/pages/files.*` | 파일목록: 검색, 업로드 병합(json/csv/txt/xml), list.txt 내보내기, 선택·전체 삭제 |

## 데이터 (IndexedDB `fdh`)
- `jobs`: 다운로드 작업. id, kind(hls/direct), status, media_url, variant, headers, filename, video_code, page_url, page_title, segments_total/done/skipped, bytes, duration_s, reason, created/updated
- `segments`: 세그먼트 완료 기록(job_id+index). 파일 본문은 OPFS `jobs/<id>/<index>`
- `files`: 파일목록. code(정규화 대문자) 키, filename(없을 수 있음), source(upload/download), added
- `log`: 이벤트 기록(최대 수집). ts, event, job_id 및 jobs 필드 사본, error
- 설정은 `chrome.storage.local`

## 영상코드·중복
- 영상코드 = 파일명 앞뒤 공백 제거 후 첫 공백(전각 공백 포함) 전까지, 비교는 대문자 정규화
- 판정: 파일목록에 코드가 있으면 받지 않음
  - [중복] 목록 코드가 영상코드를 포함함(ABC-123 → ABC-123·ABC-12345 중복, ABCD-123 아님). 파일명과 무관(12-05 사용자 결정으로 유사·등록 통합)
- 완료된 다운로드는 파일목록에 자동 추가(source=download)
- 업로드 파일은 데이터만 병합하고 원본은 보관하지 않음. `no,filecode` 같은 CSV는 코드 컬럼 자동 인식

## HLS 경험값 (VDH 동작 분석 참고)
병렬 4, 세그먼트 재시도 4회·간격 500ms×n, playlist 재시도 5회, read timeout 30초, skip 비율 35% 초과 시 중단, IV 없으면 sequence 번호, 미완료 판정 duration 95% 미만

## 이어/다시 받기
- 이어 받기: job 레코드와 `segments`에 기록된 세그먼트를 건너뛰고 나머지만 받음. 직접 파일은 chrome.downloads.resume, 불가 시 처음부터
- 다시 받기: OPFS·segments 삭제 후 처음부터

## 결과 컨테이너
- fMP4 HLS(init + m4s): 그대로 결합해 `.mp4`
- MPEG-TS HLS: 1차 초기에는 `.ts`로 저장. mp4 먹싱은 upstream libav.js 도입(의존성 추가 승인 필요) 후 적용
- 결정: libav.js(B) — 2차 mkv·mp3까지 같은 도구로 처리

## 결정 기록 (내 판단, 수정 가능)
- 빌드 도구 없이 순수 JS로 시작함(의존성 승인 전 착수 가능)
- m3u8 파서는 자체 작성(1차 기능에 필요한 태그만)
- `list.txt`는 업로드 병합 확인 후 삭제, 그 전까지 `.gitignore`로 커밋 제외
