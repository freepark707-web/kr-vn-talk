// ============================================================================
// 🔤 src/romanize.js — 한국어 음절 하이픈 로마자 표기 폴백
// ★ freepark707-web/kr-vn-tutor/data.js의 `ko_rom` 표기 스타일
//   (예: "안녕하세요" -> "an-nyeong-ha-se-yo")을 따르는 경량 클라이언트 변환기.
//   Grok 응답에 roman 필드가 없을 때 자동 폴백으로 동작합니다.
// ============================================================================

const INITIALS = [
  "g", "kk", "n", "d", "tt", "r", "m", "b", "pp",
  "s", "ss", "", "j", "jj", "ch", "k", "t", "p", "h",
];

const MEDIALS = [
  "a", "ae", "ya", "yae", "eo", "e", "yeo", "ye",
  "o", "wa", "wae", "oe", "yo", "u", "wo", "we", "wi",
  "yu", "eu", "ui", "i",
];

const FINALS = [
  "", "k", "k", "k", "n", "n", "n", "t", "l", "k", "m",
  "p", "l", "l", "l", "l", "m", "p", "p", "t", "t",
  "ng", "t", "t", "k", "t", "p", "t",
];

function isHangulSyllable(code) {
  return code >= 0xac00 && code <= 0xd7a3;
}

export function romanizeKorean(text) {
  const input = String(text || "").trim();
  if (!input) return "";

  const out = [];
  let prevWasHangul = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const code = ch.charCodeAt(0);
    if (isHangulSyllable(code)) {
      const idx = code - 0xac00;
      const cho = Math.floor(idx / 588);
      const jung = Math.floor((idx % 588) / 28);
      const jong = idx % 28;

      if (prevWasHangul) out.push("-");
      out.push(INITIALS[cho] + MEDIALS[jung] + FINALS[jong]);
      prevWasHangul = true;
    } else {
      out.push(ch);
      prevWasHangul = false;
    }
  }

  return out.join("").replace(/\s+/g, " ").trim();
}
