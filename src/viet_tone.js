// ============================================================================
// 🎵 src/viet_tone.js — 베트남어 6성조 분석 + 하노이 북부 한글 음차 엔진
// ★ freepark707-web/kr-vn-tutor/app.js (L6512~6631, L6796~6829)에서
//   원본 수정 없이 발췌·복사하여 kr-vn-talk 한→베 방향 전용 모듈로 정리했습니다.
// ============================================================================

export const VI_TONE_META = {
  ngang: { id: "ngang", labelKo: "평",     labelVi: "ngang", mark: "—",  cls: "tone-ngang" },
  huyen: { id: "huyen", labelKo: "↘하강",  labelVi: "huyền", mark: "↘",  cls: "tone-huyen" },
  sac:   { id: "sac",   labelKo: "↗상승",  labelVi: "sắc",   mark: "↗",  cls: "tone-sac" },
  hoi:   { id: "hoi",   labelKo: "↘↗물음", labelVi: "hỏi",   mark: "↘↗", cls: "tone-hoi" },
  nga:   { id: "nga",   labelKo: "~↗물결", labelVi: "ngã",   mark: "~↗", cls: "tone-nga" },
  nang:  { id: "nang",  labelKo: "↓점",    labelVi: "nặng",  mark: "↓.", cls: "tone-nang" },
};

// kr-vn-tutor/app.js L6521~6529
export function detectViTone(word) {
  const nfd = String(word || "").normalize("NFD");
  if (/\u0300/.test(nfd)) return VI_TONE_META.huyen;
  if (/\u0301/.test(nfd)) return VI_TONE_META.sac;
  if (/\u0309/.test(nfd)) return VI_TONE_META.hoi;
  if (/\u0303/.test(nfd)) return VI_TONE_META.nga;
  if (/\u0323/.test(nfd)) return VI_TONE_META.nang;
  return VI_TONE_META.ngang;
}

// kr-vn-tutor/app.js L6531~6537
export function stripToneOnly(word) {
  return String(word || "")
    .normalize("NFD")
    .replace(/[\u0300\u0301\u0309\u0303\u0323]/g, "")
    .normalize("NFC")
    .toLowerCase();
}

// kr-vn-tutor/app.js L6540~6559 (하노이 북부 정통 음절 표기 사전)
const HANOI_EXACT_SYL = {
  "trên": "첸", "tren": "첸", "dưới": "즈어이", "duoi": "즈어이", "ở": "어",
  "bạn": "반", "thật": "텃", "thông": "통", "minh": "밍", "tôi": "또이", "mình": "밍",
  "anh": "아잉", "chị": "찌", "em": "엠", "con": "꼰", "bé": "베", "bố": "보", "mẹ": "메",
  "chúng": "쭝", "xin": "신", "chào": "짜오", "cảm": "깜", "ơn": "언", "lỗi": "로이",
  "không": "콩", "có": "꼬", "là": "라", "và": "바", "của": "꾸어", "cho": "쪼",
  "rất": "젓", "quá": "꽈", "lắm": "람", "vui": "부이", "đẹp": "뎁", "ngon": "응온",
  "tốt": "똣", "bụng": "붕", "giỏi": "조이", "thích": "틱", "muốn": "무온", "ăn": "안",
  "uống": "우옹", "đi": "디", "về": "베", "đến": "덴", "lên": "렌", "xuống": "쑤옹",
  "trong": "쫑", "ngoài": "응오아이", "trước": "츠억", "sau": "싸우", "trái": "짜이", "phải": "파이",
  "giữa": "즈어", "cạnh": "까잉", "bên": "벤", "bàn": "반", "ghế": "게", "nhà": "냐",
  "hôm": "홈", "nay": "나이", "mai": "마이", "qua": "꽈", "đây": "더이", "kia": "끼어",
  "đâu": "더우", "gì": "지", "nào": "나오", "mấy": "머이", "bao": "바오", "nhiêu": "니에우",
  "tiền": "띠엔", "vâng": "벙", "ạ": "아", "nhé": "녜", "được": "드억", "rồi": "조이",
  "này": "나이", "đó": "도", "ấy": "어이", "cũng": "꿍", "đang": "당", "đã": "다", "sẽ": "세",
  "người": "응으어이", "việt": "비엣", "nam": "남", "hàn": "한", "quốc": "꾸옥", "hà": "하", "nội": "노이",
  "tên": "뗀", "tuổi": "뚜오이", "nước": "느억", "quả": "꽈", "bóng": "봉", "cốc": "꼭", "bát": "밧",
  "phở": "퍼", "bò": "보", "cà": "까", "phê": "페", "trà": "짜", "đá": "다", "sữa": "쓰어",
  "làm": "람", "học": "혹", "việc": "비엑", "chơi": "쩌이", "ngủ": "응우", "xem": "셈", "nghe": "응에", "nói": "노이",
  "khỏe": "코에", "cô": "꼬", "thầy": "터이", "thời": "터이", "tiết": "띠엣", "mưa": "므어", "nắng": "낭",
  "mua": "무어", "bánh": "바잉", "mì": "미", "táo": "따오", "ly": "리", "ít": "잇", "ngọt": "응옷",
  "đau": "다우", "đầu": "더우", "sốt": "쏫", "cuối": "꾸오이", "tuần": "뚜언", "sở": "써", "phim": "핌",
};

// kr-vn-tutor/app.js L6561~6623
export function viSyllableToHanoiHangul(rawSyl) {
  const clean = String(rawSyl || "").replace(/[.,!?;:"'()\[\]~]/g, "").trim();
  if (!clean) return "";
  const low = clean.toLowerCase();
  if (HANOI_EXACT_SYL[low]) return HANOI_EXACT_SYL[low];
  const base = stripToneOnly(low);
  if (HANOI_EXACT_SYL[base]) return HANOI_EXACT_SYL[base];

  let s = base;
  let onset = "";
  const onsetRules = [
    ["ngh", "응"], ["ng", "응"], ["nh", "냐_"], ["tr", "ㅊ"], ["ch", "ㅉ"],
    ["th", "ㅌ"], ["ph", "ㅍ"], ["kh", "ㅋ"], ["gh", "ㄱ"], ["gi", "ㅈ"],
    ["qu", "꾸"], ["đ", "ㄷ"], ["d", "ㅈ"], ["r", "ㅈ"], ["v", "ㅂ"],
    ["s", "ㅅ"], ["x", "ㅅ"], ["b", "ㅂ"], ["c", "ㄲ"], ["k", "ㄲ"],
    ["g", "ㄱ"], ["h", "ㅎ"], ["l", "ㄹ"], ["m", "ㅁ"], ["n", "ㄴ"],
    ["p", "ㅃ"], ["t", "ㄸ"],
  ];
  for (const [pat, rep] of onsetRules) {
    if (s.startsWith(pat)) {
      onset = rep;
      s = s.slice(pat.length);
      break;
    }
  }
  const rimeMap = {
    "ên": "엔", "êm": "엠", "ết": "엣", "ếp": "엡", "ênh": "에잉", "êch": "엑", "êu": "에우", "ê": "에",
    "en": "엔", "em": "엠", "et": "엣", "ep": "엡", "eo": "에오", "e": "에",
    "ân": "언", "âm": "엄", "ât": "엇", "âp": "업", "âng": "응", "ây": "어이", "âu": "어우", "â": "어",
    "ăn": "안", "ăm": "암", "ăt": "앗", "ăp": "압", "ăng": "앙", "ăc": "악",
    "an": "안", "am": "암", "at": "앗", "ap": "압", "ang": "앙", "ac": "악", "anh": "아잉", "ach": "아익", "ai": "아이", "ay": "아이", "ao": "아오", "au": "아우", "a": "아",
    "ôn": "온", "ôm": "옴", "ôt": "옷", "ôp": "옵", "ông": "옹", "ôc": "옥", "ôi": "오이", "ô": "오",
    "ơn": "언", "ơm": "엄", "ơt": "엇", "ơp": "업", "ơi": "어이", "ơ": "어",
    "on": "온", "om": "옴", "ot": "옷", "op": "옵", "ong": "옹", "oc": "옥", "oi": "오이", "o": "오",
    "ương": "으엉", "ươc": "으억", "ươn": "으언", "ươm": "으엄", "ươt": "으엇", "ươi": "으어이", "ươu": "으어우", "ưa": "으어",
    "ưng": "응", "ưc": "윽", "ưn": "은", "ưt": "읏", "ưi": "으이", "ưu": "으우", "ư": "으",
    "uông": "우옹", "uôc": "우옥", "uôn": "우온", "uôt": "우옷", "uôi": "우오이", "ua": "우어",
    "ung": "웅", "uc": "욱", "un": "운", "um": "움", "ut": "웃", "up": "웁", "ui": "우이", "uy": "위", "u": "우",
    "iên": "이엔", "iêm": "이엠", "iêt": "이엣", "iêp": "이엡", "iêng": "이엥", "iêc": "이엑", "iêu": "이에우", "ia": "이어",
    "inh": "잉", "ich": "익", "in": "인", "im": "임", "it": "잇", "ip": "입", "iu": "이우", "i": "이", "y": "이",
    "oa": "오아", "oan": "오안", "oat": "오앗", "oai": "오아이", "oang": "오앙", "oe": "오에", "uyên": "우옌", "uyêt": "우옛",
  };
  const rime = rimeMap[s];
  if (!rime) return clean;
  if (!onset) return rime;
  if (onset === "응" || onset === "꾸") return onset + rime;
  if (onset === "냐_") return "니" + rime;

  const CHO = ["ㄱ","ㄲ","ㄴ","ㄷ","ㄸ","ㄹ","ㅁ","ㅂ","ㅃ","ㅅ","ㅆ","ㅇ","ㅈ","ㅉ","ㅊ","ㅋ","ㅌ","ㅍ","ㅎ"];
  const ci = CHO.indexOf(onset);
  const firstCode = rime.charCodeAt(0);
  if (ci !== -1 && firstCode >= 0xAC00 && firstCode <= 0xD7A3) {
    const sylIdx = firstCode - 0xAC00;
    const origCho = Math.floor(sylIdx / 588);
    if (origCho === 11) {
      const merged = String.fromCharCode(0xAC00 + ci * 588 + (sylIdx % 588));
      return merged + rime.slice(1);
    }
  }
  return onset + rime;
}

export function viPhraseToHanoiHangul(phrase) {
  return String(phrase || "")
    .split(/\s+/)
    .map((w) => viSyllableToHanoiHangul(w))
    .filter(Boolean)
    .join(" ");
}

// 문장의 각 베트남어 단어별 6성조 + 하노이 한글 음차 토큰 생성
export function analyzeViSentence(viText) {
  const words = String(viText || "")
    .split(/\s+/)
    .map((w) => w.replace(/^[.,!?;:"'()\[\]…]+|[.,!?;:"'()\[\]…]+$/g, "").trim())
    .filter((w) => w && /[A-Za-zÀ-ỹđĐ]/.test(w));

  return words.map((word) => ({
    word,
    tone: detectViTone(word),
    pron: viSyllableToHanoiHangul(word),
  }));
}
