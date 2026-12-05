// 앱 아이콘. 툴바 16·32는 icons/의 PNG를 쓰고, 회색(검색 종료) 버전은 같은 PNG에서 색만 바꿔 만듦

export const NOTIFY_ICON = "/icons/icon128.png";
const TOOLBAR = { 16: "/icons/icon16.png", 32: "/icons/icon32.png" };
const GREY = [0x8a, 0x8a, 0x92];

async function load(url) {
  const bmp = await createImageBitmap(await (await fetch(chrome.runtime.getURL(url))).blob());
  const g = new OffscreenCanvas(bmp.width, bmp.height).getContext("2d");
  g.drawImage(bmp, 0, 0);
  return g.getImageData(0, 0, bmp.width, bmp.height);
}

// 파랑(#0176F9)과 흰색이 섞인 픽셀을 회색과 흰색의 같은 비율로 바꿈. 빨강 채널(파랑 1, 흰색 255)로 섞인 비율을 구함
function toGrey(img) {
  const d = new Uint8ClampedArray(img.data);
  for (let i = 0; i < d.length; i += 4) {
    const t = Math.min(1, Math.max(0, (d[i] - 1) / 254));
    for (let c = 0; c < 3; c++) d[i + c] = GREY[c] + t * (255 - GREY[c]);
  }
  return new ImageData(d, img.width, img.height);
}

// { normal: {16, 32}, grey: {16, 32} } ImageData
export async function toolbarIcons() {
  const normal = {}, grey = {};
  for (const [s, url] of Object.entries(TOOLBAR)) {
    normal[s] = await load(url);
    grey[s] = toGrey(normal[s]);
  }
  return { normal, grey };
}
