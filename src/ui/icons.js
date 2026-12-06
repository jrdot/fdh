// 선 아이콘(24 그리드, stroke). Penpot 시안의 아이콘 모양을 따름
const P = {
  download: '<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  trash: '<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12"/><path d="M9 7V4h6v3"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
  log: '<g transform="translate(1.6 0) scale(0.8)" stroke-width="1.5"><path d="M4.75 3.91699H19.2051"/><path d="M4.75 9.75H19.2051"/><path d="M10.75 13.75H24.75"/><path d="M10.75 28.75H24.75"/><path d="M4.75 21.75H10.75"/><path d="M17.75 24.75L13.75 28.75H21.75L17.75 24.75Z" fill="currentColor"/><path d="M4.75 15.75H8.75"/><path d="M0.75 25.75H8.75"/><path d="M0.75 0.75H22.75"/><path d="M0.75 0.75V25.75"/><path d="M22.75 0.75V7.75"/><path d="M11.75 13.75V17.5L16.75 21.25L11.75 25V28.75"/><path d="M23.75 13.75V17.5L18.75 21.25L23.75 25V28.75"/></g>',
  windows: '<rect x="3" y="8" width="13" height="12" rx="2"/><path d="M8 8V6a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-3"/>',
  gear: '<path d="M10.3 3h3.4l.5 2.4 1.8 1 2.3-.8 1.7 2.9-1.8 1.6v2l1.8 1.6-1.7 2.9-2.3-.8-1.8 1-.5 2.4h-3.4l-.5-2.4-1.8-1-2.3.8-1.7-2.9L5.8 13v-2L4 9.4l1.7-2.9 2.3.8 1.8-1z"/><circle cx="12" cy="12" r="3"/>',
  play: '<path d="M8 5v14l11-7z"/>',
  pen: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13 7 4 4"/>',
};

export function icon(name, size = 20) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("width", size);
  s.setAttribute("height", size);
  s.setAttribute("fill", "none");
  s.setAttribute("stroke", "currentColor");
  s.setAttribute("stroke-width", "2");
  s.setAttribute("stroke-linecap", "round");
  s.setAttribute("stroke-linejoin", "round");
  s.innerHTML = P[name];
  return s;
}
