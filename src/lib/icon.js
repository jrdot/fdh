// 앱 아이콘을 OffscreenCanvas로 그림. 파란 둥근 사각형 + 흰 받기 화살표(Penpot "앱 아이콘" 시안)
// 아이콘 파일이 생기기 전까지 툴바 아이콘·알림 아이콘에 씀

export const ICON_BLUE = "#0176F9";
export const ICON_GREY = "#8A8A92";

export function drawIcon(size, color = ICON_BLUE) {
  const c = new OffscreenCanvas(size, size);
  const g = c.getContext("2d");
  const r = size * 0.22;
  g.fillStyle = color;
  g.beginPath();
  g.roundRect(0, 0, size, size, r);
  g.fill();

  // 화살표 줄기, 촉, 바닥 선
  g.strokeStyle = "#FFFFFF";
  g.lineWidth = Math.max(1.5, size * 0.09);
  g.lineCap = "round";
  g.lineJoin = "round";
  const cx = size / 2;
  g.beginPath();
  g.moveTo(cx, size * 0.2);
  g.lineTo(cx, size * 0.62);
  g.moveTo(size * 0.32, size * 0.45);
  g.lineTo(cx, size * 0.63);
  g.lineTo(size * 0.68, size * 0.45);
  g.moveTo(size * 0.24, size * 0.8);
  g.lineTo(size * 0.76, size * 0.8);
  g.stroke();
  return c;
}

export function iconImageData(color) {
  const out = {};
  for (const s of [16, 32]) out[s] = drawIcon(s, color).getContext("2d").getImageData(0, 0, s, s);
  return out;
}

export async function iconDataUrl(size = 128, color = ICON_BLUE) {
  const blob = await drawIcon(size, color).convertToBlob({ type: "image/png" });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return `data:image/png;base64,${btoa(bin)}`;
}
