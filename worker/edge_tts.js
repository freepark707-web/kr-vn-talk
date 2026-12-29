// ============================================================================
// 🎙️ worker/edge_tts.js — 무료 Microsoft Edge Neural TTS (edge-tts 7.4.2 v2 DRM 포팅)
// ★ API 키 0개 · 순수 Web Standard JS (Cloudflare Workers / Node.js 공용)
// ★ 지원 뉴럴 보이스:
//   - ko-KR-SunHiNeural (여성 · 따뜻) / ko-KR-InJoonNeural (남성)
//   - vi-VN-HoaiMyNeural (여성 · 자연) / vi-VN-NamMinhNeural (남성)
// ============================================================================

export const EDGE_TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
export const EDGE_CHROMIUM_FULL_VERSION = "143.0.3650.75";
export const EDGE_CHROMIUM_MAJOR = "143";
export const EDGE_SEC_MS_GEC_VERSION = `2-${EDGE_CHROMIUM_FULL_VERSION}`;
export const EDGE_WSS_BASE =
  `https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${EDGE_TRUSTED_CLIENT_TOKEN}`;

const WIN_EPOCH = 11644473600;

// FIPS 180-4 & edge-tts 7.4.2 v2 DRM 상수
const SHA256_INITIAL = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];
const SHA256_STATE = [
  0xfd9fbea2, 0x91243ce7, 0xbe499094, 0xcd2e1e0a,
  0x6c006f49, 0x04bd35ab, 0xfeb0a7e4, 0x03effbd2,
];
const SHA256_SCHEDULE = [
  0xeb24bf9e, 0x1558691f, 0xa0c09ee2, 0x0cfa32ba,
  0xa622ee8c, 0xd1dd9491, 0xc0dd25a0, 0xf9e70ab6,
  0xf0c31573, 0x7058ce4e, 0x7188e606, 0x00e5ab33,
  0xd258b060, 0x72766564,
];
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
const SHA256_ADJUSTMENT = 0xc9dc06a7;
const SHA256_BLOCK_K = [...SHA256_K.slice(0, 14), SHA256_ADJUSTMENT, ...SHA256_K.slice(15)];
const SHA256_SIGMA0_ADJ = 0x059c0b80;
const SHA256_SIGMA1_ADJ = 0x000b92c0;

const CS64_COEFFS = [
  [0xe82e91b1, 0xb32700d0],
  [0x44de24c6, 0x88dff51d],
  [0x3beb65bc, 0x29514038],
  [0xc89c5933, 0xb328cbdf],
  [0x8d1ec211, 0xd405b4d5],
  [0x314ef5d5, 0x26e55f3c],
  [0xe92491b1, 0x607801c6],
  [0xf0a5b9d5, 0x82b2c1fb],
  [0x06064cf3, 0xfa51a3da],
  [0xda79fa60, 0x207cc464],
  [0xbed20560, 0x3c3c74f3],
  [0x89f9c9f8, 0xd2d14b61],
  [0x35fa38c6, 0xbb04a2c1],
  [0xcb49e3c6, 0xc5626167],
];
const CS64_FACTOR = 0x82893933;
const CS64_ADJ0 = 0xf2f90b1a;
const CS64_ADJ1 = 0x0b1a0000;

function rotr32(v, n) {
  return ((v >>> n) | (v << (32 - n))) >>> 0;
}
function rol16(v) {
  return (((v << 16) | (v >>> 16)) >>> 0);
}
function sigma0(v) {
  return (rotr32(v, 7) ^ rotr32(v, 18) ^ (v >>> 3)) >>> 0;
}
function sigma1(v) {
  return (rotr32(v, 17) ^ rotr32(v, 19) ^ (v >>> 10)) >>> 0;
}
function u32mul(a, b) {
  return Math.imul(a >>> 0, b >>> 0) >>> 0;
}

function sha256Rounds(state, words, firstRound = 0) {
  let [a, b, c, d, e, f, g, h] = state.map((x) => x >>> 0);
  const K = firstRound === 14 ? SHA256_BLOCK_K : SHA256_K;
  for (let i = firstRound; i < 64; i += 1) {
    const S1 = (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) >>> 0;
    const ch = (g ^ (e & (f ^ g))) >>> 0;
    const t1 = (h + S1 + ch + K[i] + words[i]) >>> 0;
    const S0 = (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) >>> 0;
    const maj = ((a & b) | (c & (a | b))) >>> 0;
    const t2 = (S0 + maj) >>> 0;
    h = g;
    g = f;
    f = e;
    e = (d + t1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) >>> 0;
  }
  return [a, b, c, d, e, f, g, h];
}

function expandSchedule(words, firstWord = 16) {
  for (let i = firstWord; i < 64; i += 1) {
    const s1 = sigma1(words[i - 2]);
    const s0 = sigma0(words[i - 15]);
    words[i] = (s1 + words[i - 7] + s0 + words[i - 16]) >>> 0;
  }
}

function sha256Init(first7) {
  const words = new Array(64).fill(0);
  words[14] = ((first7[0] << 16) | (first7[1] << 8) | first7[2]) >>> 0;
  words[15] = ((first7[3] << 24) | (first7[4] << 16) | (first7[5] << 8) | first7[6]) >>> 0;
  for (let i = 16; i < 30; i += 1) {
    let val = SHA256_SCHEDULE[i - 16] >>> 0;
    if (i - 2 >= 14) {
      const s1 = sigma1(words[i - 2]);
      val = (val + (i === 16 ? (s1 ^ SHA256_SIGMA1_ADJ) >>> 0 : s1)) >>> 0;
    }
    if (i - 7 >= 14) {
      val = (val + words[i - 7]) >>> 0;
    }
    if (i - 15 >= 14) {
      const s0 = sigma0(words[i - 15]);
      val = (val + (i === 29 ? (s0 ^ SHA256_SIGMA0_ADJ) >>> 0 : s0)) >>> 0;
    }
    words[i] = val >>> 0;
  }
  words[30] = (
    sigma1(words[28]) +
    words[23] +
    sigma0(words[15]) +
    words[14] +
    SHA256_ADJUSTMENT -
    SHA256_K[14]
  ) >>> 0;
  expandSchedule(words, 31);
  const working = sha256Rounds(SHA256_STATE, words, 14);
  return SHA256_INITIAL.map((x, idx) => (x + working[idx]) >>> 0);
}

function sha256Digest(bytes) {
  const length = 57 + bytes.length;
  const tail = bytes.slice(7);
  const padZeros = ((55 - length) % 64 + 64) % 64;
  const padded = new Uint8Array(tail.length + 1 + padZeros + 8);
  padded.set(tail, 0);
  padded[tail.length] = 0x80;
  const bitLen = BigInt(length) * 8n;
  const dv = new DataView(padded.buffer);
  dv.setBigUint64(padded.length - 8, bitLen, false);

  let state = sha256Init(bytes.slice(0, 7));
  for (let off = 0; off < padded.length; off += 64) {
    const words = new Array(64).fill(0);
    for (let i = 0; i < 16; i += 1) {
      words[i] = dv.getUint32(off + i * 4, false);
    }
    expandSchedule(words, 16);
    const working = sha256Rounds(state, words, 0);
    state = state.map((x, idx) => (x + working[idx]) >>> 0);
  }

  const out = new Uint8Array(32);
  const outDv = new DataView(out.buffer);
  for (let i = 0; i < 8; i += 1) outDv.setUint32(i * 4, state[i], false);
  return out;
}

function wordsLe4Even(bytes) {
  const rem = (4 - (bytes.length % 4)) % 4;
  const padded = new Uint8Array(bytes.length + rem);
  padded.set(bytes, 0);
  const dv = new DataView(padded.buffer);
  const words = [];
  for (let i = 0; i < padded.length; i += 4) {
    words.push(dv.getUint32(i, true));
  }
  if (words.length % 2 === 1) words.push(0);
  return words;
}

function cs64Digest(bytes, digest) {
  const dv = new DataView(digest.buffer, digest.byteOffset, digest.byteLength);
  const keyA = (dv.getUint32(0, true) | 1) >>> 0;
  const keyB = (dv.getUint32(4, true) | 1) >>> 0;
  const factors = [u32mul(keyA, CS64_FACTOR), u32mul(keyB, CS64_FACTOR)];

  const terms = CS64_COEFFS.map(([coeff], idx) => u32mul(coeff, factors[idx % 2]));
  const offsets = CS64_COEFFS.map(([, off]) => off >>> 0);

  const prefixed = new Uint8Array(1 + bytes.length);
  prefixed[0] = 0;
  prefixed.set(bytes, 1);
  const leWords = wordsLe4Even(prefixed);

  for (let idx = 0; idx < leWords.length; idx += 1) {
    const w = leWords[idx];
    let term = u32mul(w, idx % 2 === 0 ? keyA : keyB);
    let off = u32mul(rol16(w), idx % 2 === 0 ? 0xef0569fb : 0xc31713db);
    if (idx === 0) {
      term = (term + u32mul(CS64_ADJ0, factors[0])) >>> 0;
      off = (off + CS64_ADJ1) >>> 0;
    }
    terms.push(term >>> 0);
    offsets.push(off >>> 0);
  }

  let swapAcc = 0;
  let swapLast = 0;
  let state = 0;
  let acc = 0;

  for (let idx = 0; idx < terms.length; idx += 2) {
    const x = terms[idx];
    const y = terms[idx + 1];

    let t = rol16((offsets[idx] + x) >>> 0);
    let q = u32mul(t, 0x76f50f34);
    swapAcc = (swapAcc + ((u32mul(rol16(q), 0xc3efea97) + q) >>> 0)) >>> 0;

    t = rol16((offsets[idx + 1] + y) >>> 0);
    q = u32mul(t, 0x1881ce3c);
    swapLast = (u32mul(rol16(q), 0x35bd1ec9) + q) >>> 0;
    swapAcc = (swapAcc + swapLast) >>> 0;

    state = (u32mul(state, keyA) + x) >>> 0;
    state = u32mul(rol16(state), 0xcf98b111);
    state = u32mul(rol16(state), 0x87085b9f);
    state = u32mul(rol16(state), 0x12ceb96d);
    state = u32mul(rol16(state), 0x257e1d83);
    acc = (acc + state) >>> 0;

    t = (u32mul(state, keyB) + y) >>> 0;
    t = u32mul(rol16(t), 0xa27416f5);
    t = u32mul(rol16(t), 0xd38396ff);
    state = u32mul(rol16(u32mul(rol16(t), 0x7c932b89)), 0xbfa49f69);
    acc = (acc + state) >>> 0;
  }

  return [(swapLast ^ state) >>> 0, (swapAcc ^ acc) >>> 0];
}

function bytesToHexUpper(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, "0").toUpperCase();
  }
  return out;
}

export function generateSecMsGecV2(unixTimestampSec = null) {
  const nowSec =
    typeof unixTimestampSec === "number" && Number.isFinite(unixTimestampSec)
      ? unixTimestampSec
      : Date.now() / 1000;
  let ticks = nowSec + WIN_EPOCH;
  ticks -= ticks % 300;
  const ticks100ns = Math.round(ticks) * 10000000;
  const strToHash = `${ticks100ns}${EDGE_TRUSTED_CLIENT_TOKEN}`;
  const bytes = new TextEncoder().encode(strToHash);
  const digest = sha256Digest(bytes);
  const [w0, w1] = cs64Digest(bytes, digest);
  const csBytes = new Uint8Array(8);
  const dv = new DataView(csBytes.buffer);
  dv.setUint32(0, w0, true);
  dv.setUint32(4, w1, true);
  return `${bytesToHexUpper(csBytes)}-${bytesToHexUpper(digest)}`;
}

export function randomHex32() {
  const arr = new Uint8Array(16);
  crypto.getRandomValues(arr);
  return bytesToHexUpper(arr);
}

const ALLOWED_VOICES = {
  "ko-KR-SunHiNeural": "Microsoft Server Speech Text to Speech Voice (ko-KR, SunHiNeural)",
  "ko-KR-InJoonNeural": "Microsoft Server Speech Text to Speech Voice (ko-KR, InJoonNeural)",
  "vi-VN-HoaiMyNeural": "Microsoft Server Speech Text to Speech Voice (vi-VN, HoaiMyNeural)",
  "vi-VN-NamMinhNeural": "Microsoft Server Speech Text to Speech Voice (vi-VN, NamMinhNeural)",
};

export function resolveEdgeVoice(voiceOrLang = "ko-KR") {
  const raw = String(voiceOrLang || "").trim();
  if (ALLOWED_VOICES[raw]) {
    return { shortName: raw, ssmlName: ALLOWED_VOICES[raw] };
  }
  if (/^vi/i.test(raw)) {
    return { shortName: "vi-VN-HoaiMyNeural", ssmlName: ALLOWED_VOICES["vi-VN-HoaiMyNeural"] };
  }
  return { shortName: "ko-KR-SunHiNeural", ssmlName: ALLOWED_VOICES["ko-KR-SunHiNeural"] };
}

export function normalizeEdgeRate(rate) {
  if (typeof rate === "string" && /^[+-]\d{1,2}%$/.test(rate.trim())) {
    return rate.trim();
  }
  const num = Number(rate);
  if (Number.isFinite(num) && num > 0.3 && num < 2.0) {
    const pct = Math.max(-35, Math.min(35, Math.round((num - 1.0) * 100)));
    return `${pct >= 0 ? "+" : ""}${pct}%`;
  }
  return "+0%";
}

export function normalizeEdgePitch(pitch) {
  if (typeof pitch === "string" && /^[+-]\d{1,2}Hz$/.test(pitch.trim())) {
    return pitch.trim();
  }
  return "+0Hz";
}

function escapeXml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function jsDateHeader() {
  return new Date().toUTCString().replace("GMT", "GMT+0000 (Coordinated Universal Time)");
}

function buildConfigMessage() {
  return (
    `X-Timestamp:${jsDateHeader()}\r\n` +
    "Content-Type:application/json; charset=utf-8\r\n" +
    "Path:speech.config\r\n\r\n" +
    '{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n'
  );
}

function buildSsmlMessage(requestId, ssmlVoice, rate, pitch, text) {
  const ssml =
    "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>" +
    `<voice name='${ssmlVoice}'>` +
    `<prosody pitch='${pitch}' rate='${rate}' volume='+0%'>` +
    `${escapeXml(text)}` +
    "</prosody></voice></speak>";
  return (
    `X-RequestId:${requestId}\r\n` +
    "Content-Type:application/ssml+xml\r\n" +
    `X-Timestamp:${jsDateHeader()}Z\r\n` +
    "Path:ssml\r\n\r\n" +
    ssml
  );
}

function concatUint8Arrays(chunks) {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

async function synthesizeOnceCloudflareWs({ text, ssmlName, rate, pitch, timeoutMs }) {
  const connId = randomHex32().toLowerCase();
  const muid = randomHex32();
  const secMsGec = generateSecMsGecV2();
  const url =
    `${EDGE_WSS_BASE}&ConnectionId=${connId}` +
    `&Sec-MS-GEC=${secMsGec}` +
    `&Sec-MS-GEC-Version=${EDGE_SEC_MS_GEC_VERSION}`;

  const resp = await fetch(url, {
    headers: {
      Upgrade: "websocket",
      Pragma: "no-cache",
      "Cache-Control": "no-cache",
      Origin: "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold",
      "User-Agent": `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${EDGE_CHROMIUM_MAJOR}.0.0.0 Safari/537.36 Edg/${EDGE_CHROMIUM_MAJOR}.0.0.0`,
      "Accept-Language": "en-US,en;q=0.9",
      Cookie: `muid=${muid};`,
    },
  });

  const ws = resp.webSocket;
  if (!ws) {
    throw new Error(`edge_ws_upgrade_failed_${resp.status}`);
  }
  ws.accept();

  return await new Promise((resolve, reject) => {
    const audioChunks = [];
    let settled = false;
    const finish = (err, data) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close(1000, "done");
      } catch (_e) {
        /* ignore */
      }
      if (err) reject(err);
      else resolve(data);
    };

    const timer = setTimeout(() => finish(new Error("edge_tts_timeout")), timeoutMs);

    ws.addEventListener("message", (ev) => {
      if (typeof ev.data === "string") {
        if (ev.data.includes("Path:turn.end")) {
          if (!audioChunks.length) {
            finish(new Error("edge_tts_no_audio"));
          } else {
            finish(null, concatUint8Arrays(audioChunks));
          }
        }
        return;
      }
      // Binary frame: 2-byte big-endian header length + header + MP3 audio payload
      const buf = ev.data instanceof ArrayBuffer ? new Uint8Array(ev.data) : new Uint8Array(ev.data.buffer);
      if (buf.byteLength < 2) return;
      const headerLen = (buf[0] << 8) | buf[1];
      if (2 + headerLen > buf.byteLength) return;
      const headerStr = new TextDecoder().decode(buf.subarray(2, 2 + headerLen));
      if (headerStr.includes("Path:audio")) {
        const audioPart = buf.subarray(2 + headerLen);
        if (audioPart.byteLength > 0) {
          audioChunks.push(audioPart);
        }
      }
    });

    ws.addEventListener("error", () => finish(new Error("edge_ws_error")));
    ws.addEventListener("close", () => {
      if (!settled) {
        if (audioChunks.length > 0) {
          finish(null, concatUint8Arrays(audioChunks));
        } else {
          finish(new Error("edge_ws_closed_before_audio"));
        }
      }
    });

    try {
      ws.send(buildConfigMessage());
      ws.send(buildSsmlMessage(connId, ssmlName, rate, pitch, text));
    } catch (sendErr) {
      finish(sendErr);
    }
  });
}

export async function synthesizeEdgeTtsMp3({
  text,
  voice = "",
  lang = "ko-KR",
  rate = "+0%",
  pitch = "+0Hz",
  timeoutMs = 10000,
}) {
  const cleanText = String(text || "").trim().slice(0, 1200);
  if (!cleanText) throw new Error("empty_tts_text");
  const resolved = resolveEdgeVoice(voice || lang);
  const normRate = normalizeEdgeRate(rate);
  const normPitch = normalizeEdgePitch(pitch);

  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const mp3 = await synthesizeOnceCloudflareWs({
        text: cleanText,
        ssmlName: resolved.ssmlName,
        rate: normRate,
        pitch: normPitch,
        timeoutMs,
      });
      return { mp3, voice: resolved.shortName };
    } catch (err) {
      lastErr = err;
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  }
  throw lastErr || new Error("edge_tts_failed");
}
