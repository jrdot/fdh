// MPEG-TS를 다시 인코딩하지 않고 MP4·MKV·MOV 컨테이너로 옮김(libav.js)
// 입력은 Blob(OPFS File)을 필요한 만큼만 읽고, 출력은 write(pos, bytes) 콜백으로 바로 내보내 큰 파일도 메모리에 다 올리지 않음
import LibAV from "../vendor/libav/libav-fdh-remux.mjs";

// 저장 형식 → ffmpeg 출력 포맷 이름
export const FORMATS = { mp4: "mp4", mkv: "matroska", mov: "mov" };

const VIDEO = 0;
const AUDIO = 1;
const READ_LIMIT = 4 * 1024 * 1024;

// AV_NOPTS_VALUE(INT64_MIN)의 상위 32비트. 하위는 0
const NOPTS_HI = -2147483648;

let libavP = null;

// Worker 안에서 돌리므로 libav.js가 별도 Worker를 또 만들지 않게 함
const load = () => (libavP ??= LibAV.LibAV({ noworker: true, nothreads: true }));

// input: Blob, format: "mp4" | "mkv" | "mov", write: (pos, Uint8Array) => void, onProgress: (처리한 재생 시간 초) => void
export async function remux(input, format, write, onProgress) {
  const fmt = FORMATS[format];
  if (!fmt) throw new Error(`지원하지 않는 형식: ${format}`);
  const libav = await load();
  const inName = `in-${Date.now()}.ts`;
  const outName = `out-${Date.now()}.${format}`;
  let ifc = 0, ofc = 0, pb = 0, pkt = 0;
  await libav.mkreadaheadfile(inName, input);
  await libav.mkwriterdev(outName);
  libav.onwrite = (name, pos, buf) => { if (name === outName) write(pos, buf); };
  try {
    const [fc, streams] = await libav.ff_init_demuxer_file(inName, "mpegts");
    ifc = fc;

    // 영상·음성만 옮김. ID3 같은 데이터 스트림은 MP4에 못 담음
    const keep = streams.filter((s) => s.codec_type === VIDEO || s.codec_type === AUDIO);
    if (!keep.some((s) => s.codec_type === VIDEO)) throw new Error("영상 스트림 없음");
    const remap = new Map(keep.map((s, i) => [s.index, i]));
    const tb = new Map(keep.map((s) => [s.index, s.time_base_num / s.time_base_den]));

    // HLS TS는 시작 시각이 0이 아닌 경우가 많음(수 초~수십 초). 첫 패킷의 DTS를 0으로 당겨 MKV 등에서 재생 시간이 늘어나지 않게 함
    let offset = null, sec = 0;
    const shift = (p, key) => {
      const lo = p[key], hi = p[key + "hi"];
      if (lo == null || (lo === 0 && hi === NOPTS_HI)) return null;
      const t = LibAV.i64tof64(lo, hi);
      const v = t - Math.round(offset / tb.get(p.stream_index));
      [p[key], p[key + "hi"]] = LibAV.f64toi64(v);
      return v * tb.get(p.stream_index);
    };

    [ofc, , pb] = await libav.ff_init_muxer(
      { format_name: fmt, filename: outName, open: true, codecpars: true },
      keep.map((s) => [s.codecpar, s.time_base_num, s.time_base_den]),
    );
    await libav.avformat_write_header(ofc, 0);
    pkt = await libav.av_packet_alloc();

    for (;;) {
      // unify면 모든 스트림의 패킷이 읽은 순서대로 [0]에 담겨 옴. 시간 단위 변환은 ff_write_multi가 함
      const [res, byStream] = await libav.ff_read_frame_multi(ifc, pkt, { limit: READ_LIMIT, unify: true });
      const batch = (byStream[0] ?? []).filter((p) => remap.has(p.stream_index));
      if (offset == null && batch.length) {
        const ts = batch.map((p) => LibAV.i64tof64(p.dts, p.dtshi) * tb.get(p.stream_index)).filter((t) => Number.isFinite(t) && t >= 0);
        offset = ts.length ? Math.min(...ts) : 0;
      }
      for (const p of batch) {
        shift(p, "dts");
        const t = shift(p, "pts");
        if (t != null && t > sec) sec = t;
        p.stream_index = remap.get(p.stream_index);
      }
      if (batch.length) await libav.ff_write_multi(ofc, pkt, batch);
      onProgress?.(sec);
      if (res === libav.AVERROR_EOF) break;
      if (res !== 0 && res !== -libav.EAGAIN) throw new Error(`읽기 실패(${res})`);
    }
    await libav.av_write_trailer(ofc);
  } finally {
    if (pkt) await libav.av_packet_free_js(pkt);
    if (ofc) await libav.ff_free_muxer(ofc, pb);
    if (ifc) await libav.avformat_close_input_js(ifc);
    libav.onwrite = null;
    await libav.unlink(inName).catch(() => {});
    await libav.unlink(outName).catch(() => {});
  }
}
