# libav.js (fdh-remux 빌드)

HLS로 받은 MPEG-TS를 다시 인코딩하지 않고 MP4·MKV·MOV로 옮기는 데 씀(`src/worker/remux.js`).
공개 배포 빌드에는 TS 읽기(mpegts demuxer)가 없어 필요한 기능만 넣어 직접 빌드함.

| 항목 | 값 |
|---|---|
| libav.js | v6.11.9.0.2 (https://github.com/Yahweasel/libav.js, 수정 없음) |
| FFmpeg | 9.0.2 (libav.js 빌드가 받는 원본, 수정 없음) |
| Emscripten | 7.0.3 |
| 대상 | wasm, 스레드 없음 |
| 라이선스 | LGPL-2.1 (FFmpeg). 전문은 `libav-6.11.9.0.2-fdh-remux.wasm.mjs` 머리말에 있음 |

## 파일

- `libav-fdh-remux.mjs`: 로더
- `libav-6.11.9.0.2-fdh-remux.wasm.mjs`: Emscripten 접착 코드
- `libav-6.11.9.0.2-fdh-remux.wasm.wasm`: FFmpeg 본체

## 구성

```
["avformat","avcodec","demuxer-mpegts","muxer-mp4","muxer-matroska",
 "parser-h264","parser-hevc","parser-aac","parser-mpegaudio","parser-ac3",
 "decoder-aac","decoder-mp3","bsf-aac_adtstoasc","bsf-extract_extradata"]
```

- `muxer-mp4`는 mp4·mov 등을 함께 켬
- `decoder-aac`, `decoder-mp3`는 다시 인코딩하려는 것이 아니라, 오디오 샘플레이트·채널 정보를 채우는 데 필요함(없으면 MP4 헤더 쓰기가 실패함)

## 다시 빌드

Linux(WSL 가능)에서:

```sh
git clone https://github.com/emscripten-core/emsdk.git && cd emsdk && ./emsdk install latest && ./emsdk activate latest && source ./emsdk_env.sh && cd ..
git clone --depth 1 --branch v6.11.9.0.2 https://github.com/Yahweasel/libav.js.git && cd libav.js
(cd configs && ./mkconfig.js fdh-remux '<위 구성 JSON>')
make dist/libav-6.11.9.0.2-fdh-remux.wasm.mjs dist/libav-fdh-remux.mjs
cp dist/libav-fdh-remux.mjs dist/libav-6.11.9.0.2-fdh-remux.wasm.mjs dist/libav-6.11.9.0.2-fdh-remux.wasm.wasm <fdh>/src/vendor/libav/
```
