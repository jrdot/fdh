// 툴바 상태 표시 계산. 우선순위는 Penpot "상태별 표시 위치" 표의 행 순서(12-05 확정)
// 오류 > 다운 > 완료 > 검색 완료 > 중복 > 검색 중 > 검색 종료
// 완료는 패널을 열면 사라지므로 감지 상태보다 앞에 둠(받은 페이지에서도 ✓가 보이게)

export const ORDER = ["error", "downloading", "completed", "found", "dup", "scanning", "none"];

// 다운 배지 수: 받는 중(마무리 포함) + 대기
const ACTIVE = new Set(["queued", "downloading", "finalizing"]);

// 배지 모양. color는 배경, text는 글자색
export const BADGE = {
  error: { text: "!", color: "#DC0000", textColor: "#FFFFFF" },
  downloading: { color: "#0176F9", textColor: "#FFFFFF" },
  found: { color: "#FFFFFF", textColor: "#000000" },
  // 패널 중복 카드 색(#FF0000 25% + #1F1F24)
  dup: { color: "#57171B", textColor: "#FFFFFF" },
  scanning: { text: "···", color: "#FFFFFF", textColor: "#000000" },
  completed: { text: "✓", color: "#04B014", textColor: "#FFFFFF" },
};

// s: { jobs, detected: [{ dup }], scanning, unseenError, unseenComplete, off }
// off: 설정에서 툴바 표시를 끈 상태 이름 Set. 꺼진 상태는 건너뛰고 다음 순위를 보임
// 반환: { state, text, color, textColor, grey }
export function badgeState(s) {
  const jobs = s.jobs ?? [];
  const detected = s.detected ?? [];
  const running = jobs.filter((j) => ACTIVE.has(j.status)).length;
  const fresh = detected.filter((e) => !e.dup).length;
  const dups = detected.length - fresh;

  const hit = {
    error: !!s.unseenError,
    downloading: running > 0,
    found: fresh > 0,
    dup: fresh === 0 && dups > 0,
    scanning: !!s.scanning,
    none: !detected.length && !s.scanning,
    completed: !!s.unseenComplete,
  };
  const count = { downloading: running, found: fresh, dup: dups };

  for (const state of ORDER) {
    if (!hit[state] || s.off?.has(state)) continue;

    // 검색 종료는 아이콘만 회색으로 바꾸고 배지는 없음
    if (state === "none") return { state, text: "", color: null, textColor: null, grey: true };
    return out(state, count[state]);
  }
  return { state: "idle", text: "", color: null, textColor: null, grey: false };
}

function out(state, n) {
  const b = BADGE[state];
  return { state, text: b.text ?? String(n), color: b.color, textColor: b.textColor, grey: false };
}
