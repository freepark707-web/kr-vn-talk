// ============================================================================
// 🇰🇷 src/ko_grammar.js — 한국어 받침 기반 조사 선택 & 생성 후 문법 검증 후처리기
// ★ "기분는" ❌ -> "기분은" ✅ / "'기분'는" ❌ -> "'기분'은" ✅ / "커피은" ❌ -> "커피는" ✅
// ★ 동사 관형형(가는/오는/먹는/있는/하는) 등은 절대 오교정하지 않도록 보수적 고정밀 규칙 적용.
// ============================================================================

const HANGUL_START = 0xac00;
const HANGUL_END = 0xd7a3;

function getLastHangulChar(text) {
  const s = String(text || "");
  for (let i = s.length - 1; i >= 0; i -= 1) {
    const code = s.charCodeAt(i);
    if (code >= HANGUL_START && code <= HANGUL_END) {
      return code;
    }
  }
  return -1;
}

export function hasBatchim(word) {
  const code = getLastHangulChar(word);
  if (code < 0) return false;
  return (code - HANGUL_START) % 28 !== 0;
}

export function hasRieulBatchim(word) {
  const code = getLastHangulChar(word);
  if (code < 0) return false;
  return (code - HANGUL_START) % 28 === 8; // 종성 ㄹ = 8
}

export function pickKoParticle(word, pair = "은/는") {
  const b = hasBatchim(word);
  switch (pair) {
    case "은/는":
      return b ? "은" : "는";
    case "이/가":
      return b ? "이" : "가";
    case "을/를":
      return b ? "을" : "를";
    case "와/과":
      return b ? "과" : "와";
    case "으로/로":
      return b && !hasRieulBatchim(word) ? "으로" : "로";
    case "아/야":
      return b ? "아" : "야";
    default:
      return b ? "은" : "는";
  }
}

export function attachKoParticle(word, pair = "은/는") {
  const clean = String(word || "");
  if (!clean) return "";
  return `${clean}${pickKoParticle(clean, pair)}`;
}

// 빈출 일상 명사 화이트리스트 (동사 어간 '가/오/하/먹/있/없' 등과 절대 충돌하지 않는 명사만 수록)
const SAFE_NOUNS = [
  "아이스 아메리카노", "아메리카노", "아이스 커피", "베트남어", "한국어", "선생님", "지하철", "비행기",
  "기분", "커피", "날씨", "시간", "오늘", "내일", "어제", "친구", "가족", "엄마", "아빠", "남편", "아내",
  "발음", "단어", "문장", "표현", "질문", "대답", "이름", "고향", "음식", "국수", "사과", "우유", "설탕",
  "얼음", "카페", "회사", "학교", "병원", "식당", "시장", "하노이", "서울", "한국", "베트남", "여행",
  "주말", "아침", "점심", "저녁", "소리", "이유", "느낌", "사랑", "행복", "건강", "공부", "연습",
  "신발", "가방", "전화", "사진", "영화", "노래", "버스", "택시", "마음", "머리", "라면", "김치",
  "비빔밥", "불고기", "삼겹살", "주스", "라떼", "물", "밥", "빵", "집", "뜻", "돈", "옷", "책", "길",
];

// 긴 명사 우선 매칭되도록 길이 역순 정렬
const SAFE_NOUN_ALT = SAFE_NOUNS
  .slice()
  .sort((a, b) => b.length - a.length)
  .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  .join("|");

const QUOTED_PARTICLE_RE = /(['"‘“「『])([^'"’”」』\n]{1,24})(['"’”」』])(은|는|이|가|을|를|와|과)(?=$|[\s.,!?~)])/g;
const NOUN_PARTICLE_RE = new RegExp(
  `(^|[\\s(\\[])(${SAFE_NOUN_ALT})(은|는|이|가|을|를|와|과)(?=$|[\\s.,!?~)])`,
  "g"
);

function mapParticleByPair(word, particle) {
  if (particle === "은" || particle === "는") return pickKoParticle(word, "은/는");
  if (particle === "이" || particle === "가") return pickKoParticle(word, "이/가");
  if (particle === "을" || particle === "를") return pickKoParticle(word, "을/를");
  if (particle === "와" || particle === "과") return pickKoParticle(word, "와/과");
  return particle;
}

/**
 * 생성된 한국어 문장의 조사 받침 오류를 1단 후처리로 자동 교정.
 * - 따옴표로 감싼 단어 뒤 조사 ('기분'는 -> '기분'은) 100% 교정
 * - 빈출 명사 뒤 조사 (기분는 -> 기분은, 커피은 -> 커피는, 물를 -> 물을) 정확 교정
 */
export function fixKoreanParticles(text) {
  const input = String(text || "");
  if (!input || !/[가-힣]/.test(input)) return input;

  let out = input.replace(QUOTED_PARTICLE_RE, (full, q1, inner, q2, part) => {
    if (getLastHangulChar(inner) < 0) return full;
    const fixed = mapParticleByPair(inner, part);
    return `${q1}${inner}${q2}${fixed}`;
  });

  out = out.replace(NOUN_PARTICLE_RE, (full, lead, noun, part) => {
    const fixed = mapParticleByPair(noun, part);
    return `${lead}${noun}${fixed}`;
  });

  return out;
}
