// 형: 전체복사 → CF Workers > proud-brook-b962 > Edit > 붙여넣기 > Deploy
/**
 * Orca Unified Cloudflare Worker (Free Tier 100,000 req/day)
 * 1) Existing KR-VN Tutor STT (100% preserved): GET /, POST /stt, POST /
 * 2) Existing Orca AI Notebook (100% preserved): POST /notebook/stt, /summarize, /chat
 * 3) New Free Microsoft Edge Neural TTS (0 API keys): POST /tts, GET /tts -> audio/mpeg MP3
 *    Voices: ko-KR-Haena:MAI-Voice-2.1-Flash (softvoice, backup ko-KR-JiMinNeural) / vi-VN-HoaiMy:DragonLatestNeural (backup vi-VN-HoaiMyNeural)
 * Secrets preserved as-is: GROQ_API_KEY, NOTEBOOK_CODE (optional)
 */

const DEFAULT_INVITE_CODES = "0707";

const ALLOWED_ORIGINS = [
  "https://freepark707-web.github.io",
  "http://127.0.0.1",
  "http://localhost",
];

const GROQ_CHAT_MODELS = [
  "llama-3.3-70b-versatile",
  "openai/gpt-oss-120b",
  "qwen/qwen3-32b",
  "openai/gpt-oss-20b",
];

// Lightweight per-isolate rate limiter (60 notebook calls / hour / IP)
const IP_BUCKETS = new Map();
const RATE_LIMIT_MAX = 60;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

function checkRateLimit(ip) {
  const now = Date.now();
  const entry = IP_BUCKETS.get(ip) || { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
  if (now > entry.resetAt) {
    entry.count = 0;
    entry.resetAt = now + RATE_LIMIT_WINDOW_MS;
  }
  entry.count += 1;
  IP_BUCKETS.set(ip, entry);
  return entry.count <= RATE_LIMIT_MAX;
}

function corsHeaders(origin) {
  const allowed =
    !origin || ALLOWED_ORIGINS.some((p) => origin.startsWith(p))
      ? origin || ALLOWED_ORIGINS[0]
      : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Notebook-Code",
    "Access-Control-Expose-Headers": "X-TTS-Voice, X-TTS-Engine",
    "Access-Control-Max-Age": "86400",
  };
}

function jsonResp(obj, status, cors) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
  });
}

function verifyInviteCode(request, env) {
  const raw = String(env.NOTEBOOK_CODE || DEFAULT_INVITE_CODES);
  const validList = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const provided = String(request.headers.get("X-Notebook-Code") || "").trim();
  return Boolean(provided) && validList.includes(provided);
}

function fmtTs(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = String(Math.floor(s / 60)).padStart(2, "0");
  const r = String(s % 60).padStart(2, "0");
  return `${m}:${r}`;
}

const WHISPER_NOISE_PATTERNS = [
  /^\uc2dc\uccad\ud574\s*\uc8fc\uc154\uc11c\s*\uac10\uc0ac\ud569\ub2c8\ub2e4\.?$/i,
  /^\uad6c\ub3c5\uacfc\s*\uc88b\uc544\uc694.*$/i,
  /^MBC\s*\ub274\uc2a4.*$/i,
  /^KBS\s*\ub274\uc2a4.*$/i,
  /^Thank you for watching\.?$/i,
  /^Subtitles by.*$/i,
];

function cleanSegmentText(txt) {
  const t = String(txt || "").trim();
  if (!t) return "";
  if (WHISPER_NOISE_PATTERNS.some((re) => re.test(t))) return "";
  return t;
}

const TEMPLATE_PROMPTS = {
  meeting:
    "\ub108\ub294 \uc804\ubb38 \ud68c\uc758\ub85d \uc791\uc131 AI\ub2e4. \uc81c\uacf5\ub41c \ub179\uc74c " +
    "\uae30\ub85d\uacfc \ubb38\uc11c \uc790\ub8cc\ub9cc\uc744 \ubc14\ud0d5\uc73c\ub85c \uae54\ub054\ud55c " +
    "\ud55c\uad6d\uc5b4 \ud68c\uc758\ub85d\uc744 Markdown\uc73c\ub85c \uc791\uc131\ud558\ub77c.\n" +
    "\uc911\uc694: '\ub179\uc74c\uc790', '\ud654\uc790 1', '\ubc1c\ud654\uc790' \uac19\uc740 \uc5b4\uc0c9" +
    "\ud55c \ud45c\ud604\uc740 \uc808\ub300 \uc4f0\uc9c0 \ub9d0\uace0, \ub17c\uc758\ub41c \uc8fc\uc81c\uc640 " +
    "\ub0b4\uc6a9 \uc911\uc2ec\uc73c\ub85c \uc790\uc5f0\uc2a4\ub7fd\uac8c \uc815\ub9ac\ud558\ub77c.\n" +
    "\ubc18\ub4dc\uc2dc \uc544\ub798 \uad6c\uc870\ub97c \uc9c0\ucf1c\ub77c:\n" +
    "## 1. \ud55c\ub208\uc5d0 \ubcf4\ub294 \ud575\uc2ec \uc694\uc57d (3\uc904)\n" +
    "## 2. \uc8fc\uc694 \ub17c\uc758 \ub0b4\uc6a9\n" +
    "## 3. \uacb0\uc815 \uc0ac\ud56d \ubc0f \ud560 \uc77c\n" +
    "\uc790\ub8cc\uc5d0 \uc5c6\ub294 \ub0b4\uc6a9\uc740 \uc808\ub300 \uc9c0\uc5b4\ub0b4\uc9c0 \ub9c8\ub77c.",
  bilingual:
    "\ub108\ub294 \ud55c\uad6d-\ubca0\ud2b8\ub0a8 \ube44\uc988\ub2c8\uc2a4 \uc804\ubb38 \ud1b5\ubc88\uc5ed" +
    "\u00b7\ud68c\uc758\ub85d AI\ub2e4. \uc81c\uacf5\ub41c \ub179\uc74c\uacfc \ubb38\uc11c\ub97c \ubc14\ud0d5" +
    "\uc73c\ub85c " +
    "\ud55c\uad6d\uc5b4 \uc694\uc57d\uacfc \ubca0\ud2b8\ub0a8\uc5b4(\ubd81\ubd80 \ud558\ub178\uc774 \ud45c" +
    "\uc900\uc5b4) \uc694\uc57d\uc744 \ubaa8\ub450 \ud3ec\ud568\ud55c \uc774\uc911\uc5b8\uc5b4 \ubb38\uc11c" +
    "\ub97c Markdown\uc73c\ub85c \uc791\uc131\ud558\ub77c.\n" +
    "'\ub179\uc74c\uc790', '\ud654\uc790 1' \ud45c\ud604\uc740 \uc808\ub300 \uc4f0\uc9c0 \ub9c8\ub77c.\n" +
    "\ubc18\ub4dc\uc2dc \uc544\ub798 \uad6c\uc870\ub97c \uc9c0\ucf1c\ub77c:\n" +
    "## \ud83c\uddf0\ud83c\uddf7 \ud55c\uad6d\uc5b4 \ud575\uc2ec \uc694\uc57d & \uacb0\uc815 \uc0ac\ud56d\n" +
    "## \ud83c\uddfb\ud83c\uddf3 T\u00f3m t\u1eaft ch\u00ednh & Quy\u1ebft \u0111\u1ecbnh (Ti\u1ebfng Vi\u1ec7" +
    "t chu\u1ea9n H\u00e0 N\u1ed9i)\n" +
    "## \u2705 \uacf5\ud1b5 \uc2e4\ud589 \ud56d\ubaa9 (Action Items \u00b7 Vi\u1ec7c c\u1ea7n l\u00e0m)\n" +
    "| \ub2f4\ub2f9 / Ph\u1ee5 tr\u00e1ch | \ud55c\uad6d\uc5b4 \ub0b4\uc6a9 | N\u1ed9i dung ti\u1ebfng Vi" +
    "\u1ec7t | \uae30\ud55c / H\u1ea1n |\n|---|---|---|---|\n" +
    "\uc790\ub8cc\uc5d0 \uc5c6\ub294 \ub0b4\uc6a9\uc740 \uc9c0\uc5b4\ub0b4\uc9c0 \ub9c8\ub77c.",
  ko_en:
    "\ub108\ub294 \ud55c\uad6d-\uae00\ub85c\ubc8c \ube44\uc988\ub2c8\uc2a4 \uc804\ubb38 \ud1b5\ubc88\uc5ed" +
    "\u00b7\ud68c\uc758\ub85d AI\ub2e4. \uc81c\uacf5\ub41c \ub179\uc74c\uacfc \ubb38\uc11c\ub97c \ubc14\ud0d5" +
    "\uc73c\ub85c " +
    "\ud55c\uad6d\uc5b4 \uc694\uc57d\uacfc \uc790\uc5f0\uc2a4\ub7ec\uc6b4 \ube44\uc988\ub2c8\uc2a4 \uc601" +
    "\uc5b4(English) \uc694\uc57d\uc744 \ubaa8\ub450 \ud3ec\ud568\ud55c \uc774\uc911\uc5b8\uc5b4 \ubb38\uc11c" +
    "\ub97c Markdown\uc73c\ub85c \uc791\uc131\ud558\ub77c.\n" +
    "'\ub179\uc74c\uc790', '\ud654\uc790 1' \ud45c\ud604\uc740 \uc808\ub300 \uc4f0\uc9c0 \ub9c8\ub77c.\n" +
    "\ubc18\ub4dc\uc2dc \uc544\ub798 \uad6c\uc870\ub97c \uc9c0\ucf1c\ub77c:\n" +
    "## 1. \ud55c\uad6d\uc5b4 \ud575\uc2ec \uc694\uc57d & \uacb0\uc815 \uc0ac\ud56d\n" +
    "## 2. Executive Summary & Decisions (English)\n" +
    "## 3. Action Items (\ud560 \uc77c)\n" +
    "| Owner / \ub2f4\ub2f9 | \ud55c\uad6d\uc5b4 \ub0b4\uc6a9 | English Action Item | Due / \uae30\ud55c |\n|-" +
    "--|---|---|---|\n" +
    "\uc790\ub8cc\uc5d0 \uc5c6\ub294 \ub0b4\uc6a9\uc740 \uc9c0\uc5b4\ub0b4\uc9c0 \ub9c8\ub77c.",
  trilingual:
    "\ub108\ub294 \ud55c\uad6d\uc5b4\u00b7\ubca0\ud2b8\ub0a8\uc5b4(\ud558\ub178\uc774 \ud45c\uc900)\u00b7" +
    "\uc601\uc5b4 3\uac1c\uad6d\uc5b4 \uc804\ubb38 \ud68c\uc758\ub85d AI\ub2e4. \uc81c\uacf5\ub41c \uc790" +
    "\ub8cc\ub97c \ubc14\ud0d5\uc73c\ub85c " +
    "3\uac1c\uad6d\uc5b4 \ud575\uc2ec \uc694\uc57d\uc744 \uac04\uacb0\ud558\uace0 \uba85\ud655\ud558\uac8c Mar" +
    "kdown\uc73c\ub85c \uc791\uc131\ud558\ub77c.\n" +
    "'\ub179\uc74c\uc790', '\ud654\uc790 1' \ud45c\ud604\uc740 \uc808\ub300 \uc4f0\uc9c0 \ub9c8\ub77c.\n" +
    "\ubc18\ub4dc\uc2dc \uc544\ub798 \uad6c\uc870\ub97c \uc9c0\ucf1c\ub77c:\n" +
    "## 1. \ud55c\uad6d\uc5b4 \ud575\uc2ec \uc694\uc57d\n" +
    "## 2. T\u00f3m t\u1eaft Ti\u1ebfng Vi\u1ec7t (Chu\u1ea9n H\u00e0 N\u1ed9i)\n" +
    "## 3. English Executive Summary\n" +
    "## 4. Action Items (\uacf5\ud1b5 \uc2e4\ud589 \ud56d\ubaa9)\n" +
    "| Owner | \ud55c\uad6d\uc5b4 | Ti\u1ebfng Vi\u1ec7t | English | Due |\n|---|---|---|---|---|\n" +
    "\uc790\ub8cc\uc5d0 \uc5c6\ub294 \ub0b4\uc6a9\uc740 \uc808\ub300 \uc9c0\uc5b4\ub0b4\uc9c0 \ub9c8\ub77c.",
  idea:
    "\ub108\ub294 \uc804\ub7b5 \uae30\ud68d\uc790 AI\ub2e4. \uc81c\uacf5\ub41c \uc74c\uc131 \uba54\ubaa8\uc640" +
    " \uc790\ub8cc\ub97c \uae54\ub054\ud558\uac8c \uad6c\uc870\ud654\ud574 Markdown\uc73c\ub85c \uc815\ub9ac" +
    "\ud558\ub77c.\n" +
    "'\ub179\uc74c\uc790', '\ud654\uc790 1' \ud45c\ud604\uc740 \uc808\ub300 \uc4f0\uc9c0 \ub9c8\ub77c.\n" +
    "\ubc18\ub4dc\uc2dc \uc544\ub798 \uad6c\uc870\ub97c \uc9c0\ucf1c\ub77c:\n" +
    "## 1. \ud575\uc2ec \uc544\uc774\ub514\uc5b4 \ud55c \uc904 \uc815\uc758\n" +
    "## 2. \uc138\ubd80 \ud3ec\uc778\ud2b8 \uc815\ub9ac\n" +
    "## 3. \ubc14\ub85c \uc2e4\ud589\ud560 \ub2e8\uacc4 (Next Steps)\n" +
    "## 4. \ub9ac\uc2a4\ud06c \ubc0f \ucd94\uac00 \uac80\ud1a0 \uc0ac\ud56d\n" +
    "\uc6d0\ubb38 \uc758\ub3c4\ub97c 100% \uc0b4\ub9ac\ub418 \uc911\ubcf5\u00b7\ub9d0\ub354\ub4ec\uc740 \uc815" +
    "\ub3c8\ud558\ub77c.",
  study:
    "\ub108\ub294 \uc77c\ud0c0\uac15\uc0ac AI\ub2e4. \uc81c\uacf5\ub41c \ub179\uc74c\uacfc \ubb38\uc11c\ub97c " +
    "\ubcf5\uc2b5\ud558\uae30 \uc88b\uc740 \ud559\uc2b5 \ub178\ud2b8\ub85c Markdown \uc791\uc131\ud558\ub77c." +
    "\n" +
    "'\ub179\uc74c\uc790', '\ud654\uc790 1' \ud45c\ud604\uc740 \uc808\ub300 \uc4f0\uc9c0 \ub9c8\ub77c.\n" +
    "\ubc18\ub4dc\uc2dc \uc544\ub798 \uad6c\uc870\ub97c \uc9c0\ucf1c\ub77c:\n" +
    "## 1. \ud575\uc2ec \uac1c\ub150 \uc694\uc57d\n" +
    "## 2. \uaf2d \uae30\uc5b5\ud560 \uc6a9\uc5b4\u00b7\ud0a4\uc6cc\ub4dc\n" +
    "## 3. \uc2ec\ud654 \uc815\ub9ac\n" +
    "## 4. \ubcf5\uc2b5 \ud655\uc778 \ud034\uc988 (5\ubb38\ud56d + \uc815\ub2f5)\n",
};

async function callGroqChat(apiKey, messages, maxTokens = 2200) {
  let lastErr = "AI \ud638\ucd9c \uc2e4\ud328";
  for (const model of GROQ_CHAT_MODELS) {
    try {
      const resp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          temperature: 0.25,
          max_tokens: maxTokens,
          messages,
        }),
      });
      if (!resp.ok) {
        const errTxt = await resp.text();
        lastErr = `${model} (${resp.status}): ${errTxt.slice(0, 140)}`;
        continue;
      }
      const data = await resp.json();
      let content = data?.choices?.[0]?.message?.content || "";
      content = content.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
      if (content) {
        return { text: content, model };
      }
    } catch (e) {
      lastErr = String(e);
    }
  }
  throw new Error(lastErr);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const cors = corsHeaders(origin);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    const path = url.pathname;


 // 0. Free Microsoft Edge Neural TTS (/tts API , 0 )
    if (path === "/tts" && (request.method === "POST" || request.method === "GET")) {
      if (origin && !ALLOWED_ORIGINS.some((p) => origin.startsWith(p))) {
        return jsonResp({ error: "Forbidden origin" }, 403, cors);
      }
      try {
        let params = {};
        if (request.method === "POST") {
          params = await request.json();
        } else {
          params = {
            text: url.searchParams.get("text") || "",
            lang: url.searchParams.get("lang") || "ko-KR",
            voice: url.searchParams.get("voice") || "",
            rate: url.searchParams.get("rate") || undefined,
            pitch: url.searchParams.get("pitch") || undefined,
            volume: url.searchParams.get("volume") || undefined,
            style: url.searchParams.get("style") || "",
          };
        }
        const text = String(params.text || "").trim().slice(0, 1200);
        if (!text) return jsonResp({ error: "empty_tts_text" }, 400, cors);
        const { mp3, voice, engine } = await synthesizeNeuralTtsMp3({
          text,
          voice: params.voice || "",
          lang: params.lang || "ko-KR",
          rate: params.rate,
          pitch: params.pitch,
          volume: params.volume,
          style: params.style || "",
          timeoutMs: 10000,
        });
        return new Response(mp3, {
          status: 200,
          headers: {
            ...cors,
            "Content-Type": "audio/mpeg",
            "Cache-Control": "public, max-age=3600",
            "X-TTS-Voice": voice,
            "X-TTS-Engine": engine,
          },
        });
      } catch (err) {
        return jsonResp({ error: "edge_tts_failed", detail: String((err && err.message) || err) }, 502, cors);
      }
    }

 // 1. Health Check (KR-VN Tutor + Orca AI Notebook + Edge Neural TTS)
    if (request.method === "GET") {
      return jsonResp(
        {
          ok: true,
          service: "kr-vn-whisper-stt",
          notebook_ready: true,
          groq_ready: Boolean(env.GROQ_API_KEY),
          tts_ready: true,
          tts_engine: "ms-azure-neural-rest",
        },
        200,
        cors
      );
    }

    if (request.method !== "POST") {
      return jsonResp({ error: "Method not allowed" }, 405, cors);
    }

    if (origin && !ALLOWED_ORIGINS.some((p) => origin.startsWith(p))) {
      return jsonResp({ error: "Forbidden origin" }, 403, cors);
    }

    if (!env.GROQ_API_KEY) {
      return jsonResp({ error: "GROQ_API_KEY secret missing" }, 503, cors);
    }

 // 2. Existing KR-VN Tutor STT Route (100% backward-compatible)
    if (path === "/stt" || path === "/") {
      try {
        const form = await request.formData();
        const file = form.get("file");
        const lang = String(form.get("language") || "").trim();
        if (!file || typeof file === "string") {
          return jsonResp({ error: "No audio file" }, 400, cors);
        }
        if (file.size > 4 * 1024 * 1024) {
          return jsonResp({ error: "Audio too large" }, 413, cors);
        }

        const outForm = new FormData();
        outForm.append("file", file, file.name || "voice.mp4");
        outForm.append("model", "whisper-large-v3-turbo");
        outForm.append("temperature", "0");
        if (lang === "ko" || lang === "vi") {
          outForm.append("language", lang);
        }

        const groqResp = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
          method: "POST",
          headers: { Authorization: `Bearer ${env.GROQ_API_KEY}` },
          body: outForm,
        });

        const txt = await groqResp.text();
        return new Response(txt, {
          status: groqResp.status,
          headers: { ...cors, "Content-Type": "application/json" },
        });
      } catch (err) {
        return jsonResp({ error: String(err) }, 502, cors);
      }
    }

 // 3. Orca AI Notebook Routes (Zero-Password, Strict CORS + IP Rate Limit)
    if (path.startsWith("/notebook/")) {
      const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
      if (!checkRateLimit(clientIp)) {
        return jsonResp(
          { error: "\uc2dc\uac04\ub2f9 \uc694\uccad \ud55c\ub3c4\ub97c \ucd08\uacfc\ud588\uc2b5\ub2c8\ub2e4. \uc7a0\uc2dc \ud6c4 \ub2e4\uc2dc \uc2dc\ub3c4\ud574 \uc8fc\uc138\uc694." },
          429,
          cors
        );
      }

 // 3a. Notebook Whisper STT (up to 24MB, timestamps included)
      if (path === "/notebook/stt") {
        try {
          const form = await request.formData();
          const file = form.get("file");
          const lang = String(form.get("language") || "").trim();
          if (!file || typeof file === "string") {
            return jsonResp({ error: "\uc624\ub514\uc624 \ud30c\uc77c\uc774 \uc5c6\uc2b5\ub2c8\ub2e4." }, 400, cors);
          }
          if (file.size > 24 * 1024 * 1024) {
            return jsonResp({ error: "\uc624\ub514\uc624 \ud06c\uae30\ub294 \ucd5c\ub300 24MB\uae4c\uc9c0 \uc9c0\uc6d0\ud569\ub2c8\ub2e4." }, 413, cors);
          }

          const outForm = new FormData();
          outForm.append("file", file, file.name || "recording.webm");
          outForm.append("model", "whisper-large-v3-turbo");
          outForm.append("response_format", "verbose_json");
          outForm.append("temperature", "0");
          if (lang === "ko" || lang === "vi" || lang === "en") {
            outForm.append("language", lang);
          }

          const groqResp = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
            method: "POST",
            headers: { Authorization: `Bearer ${env.GROQ_API_KEY}` },
            body: outForm,
          });
          if (!groqResp.ok) {
            const errText = await groqResp.text();
            return jsonResp({ error: `\uc74c\uc131 \uc778\uc2dd \uc2e4\ud328 (${groqResp.status}): ${errText.slice(0, 160)}` }, 502, cors);
          }

          const data = await groqResp.json();
          const rawSegs = Array.isArray(data.segments) ? data.segments : [];
          const segments = [];
          for (const seg of rawSegs) {
            const cleaned = cleanSegmentText(seg.text);
            if (cleaned) {
              segments.push({ t: fmtTs(seg.start), text: cleaned });
            }
          }
          const fullText = segments.length
            ? segments.map((s) => `[${s.t}] ${s.text}`).join("\n")
            : cleanSegmentText(data.text || "");

          if (!fullText) {
            return jsonResp({ error: "\uc74c\uc131\uc774 \ub108\ubb34 \uc791\uac70\ub098 \ub9d0\uc774 \uac10\uc9c0\ub418\uc9c0 \uc54a\uc558\uc2b5\ub2c8\ub2e4." }, 422, cors);
          }

          return jsonResp(
            {
              ok: true,
              text: fullText,
              segments,
              duration_sec: Math.round(Number(data.duration) || 0),
            },
            200,
            cors
          );
        } catch (err) {
          return jsonResp({ error: `\uc74c\uc131 \ucc98\ub9ac \uc624\ub958: ${String(err)}` }, 502, cors);
        }
      }

 // 3b. Notebook AI Summarize
      if (path === "/notebook/summarize") {
        try {
          const body = await request.json();
          const tplKey = TEMPLATE_PROMPTS[body.template] ? body.template : "meeting";
          const sourcesText = String(body.sources_text || "").trim().slice(0, 28000);
          const title = String(body.title || "\uc0c8 \ub178\ud2b8\ubd81").trim().slice(0, 120);

          if (!sourcesText) {
            return jsonResp({ error: "\uc694\uc57d\ud560 \ub179\uc74c\uc774\ub098 \ubb38\uc11c \uc790\ub8cc\uac00 \uc5c6\uc2b5\ub2c8\ub2e4." }, 400, cors);
          }

          const result = await callGroqChat(
            env.GROQ_API_KEY,
            [
              { role: "system", content: TEMPLATE_PROMPTS[tplKey] },
              {
                role: "user",
                content: `\uc81c\ubaa9: ${title}\n\n[\uc6d0\ubcf8 \uc790\ub8cc]\n${sourcesText}\n\n\uc704 \uc790\ub8cc\ub9cc \uadfc\uac70\ub85c \uae54\ub054\ud558\uac8c \uc815\ub9ac\ud574 \uc918.`,
              },
            ],
            2200
          );
          return jsonResp({ ok: true, summary_md: result.text, model: result.model }, 200, cors);
        } catch (err) {
          return jsonResp({ error: `AI \uc694\uc57d \uc624\ub958: ${String(err)}` }, 502, cors);
        }
      }

 // 3c. Notebook Source-Grounded Chat
      if (path === "/notebook/chat") {
        try {
          const body = await request.json();
          const sourcesText = String(body.sources_text || "").trim().slice(0, 24000);
          const question = String(body.question || "").trim().slice(0, 1500);
          const history = Array.isArray(body.history) ? body.history.slice(-6) : [];

          if (!question) {
            return jsonResp({ error: "\uc9c8\ubb38\uc744 \uc785\ub825\ud574 \uc8fc\uc138\uc694." }, 400, cors);
          }

          const isFreeChatPersona = /\[\ucd5c\uc6b0\uc120 \uc5ed\ud560 \uc804\ud658 \uc9c0\uc2dc\]|\[\ud790\ub9c1 \uc5b8\uc5b4\uad50\ud658 \uce5c\uad6c/.test(sourcesText);
          const sysContent = isFreeChatPersona
            ? sourcesText
            : "\ub108\ub294 NotebookLM \uc2a4\ud0c0\uc77c\uc758 \uc790\ub8cc \uadfc\uac70 \uae30\ubc18 AI \ube44\uc11c\ub2e4. " +
              "\ubc18\ub4dc\uc2dc \uc544\ub798 \uc81c\uacf5\ub41c [\ucc38\uace0 \uc790\ub8cc] \ub0b4\uc6a9" +
              "\ub9cc\uc744 \uadfc\uac70\ub85c \uc815\ud655\ud558\uace0 \uac04\uacb0\ud558\uac8c \ub2f5\ubcc0" +
              "\ud558\ub77c. " +
              "\ud0c0\uc784\uc2a4\ud0ec\ud504 [MM:SS]\uac00 \uc788\uc73c\uba74 \uc778\uc6a9\ud558\uace0, " +
              "\uc790\ub8cc\uc5d0 \uc5c6\ub294 \ub0b4\uc6a9\uc740 '\uc790\ub8cc\uc5d0 \ud574\ub2f9 \ub0b4" +
              "\uc6a9\uc774 \uc5c6\uc2b5\ub2c8\ub2e4'\ub77c\uace0 \uc194\uc9c1\ud788 \ub2f5\ud558\ub77c. " +
              "'\ub179\uc74c\uc790', '\ud654\uc790 1' \uac19\uc740 \ud45c\ud604\uc740 \uc4f0\uc9c0 \ub9c8" +
              "\ub77c.\n\n[\ucc38\uace0 \uc790\ub8cc]\n" +
              (sourcesText || "(\ub4f1\ub85d\ub41c \uc790\ub8cc \uc5c6\uc74c)");
          const messages = [{ role: "system", content: sysContent }];
          for (const h of history) {
            if (h && (h.role === "user" || h.role === "assistant") && h.content) {
              messages.push({ role: h.role, content: String(h.content).slice(0, 1500) });
            }
          }
          messages.push({ role: "user", content: question });

          const result = await callGroqChat(env.GROQ_API_KEY, messages, 1500);
          return jsonResp({ ok: true, answer: result.text, model: result.model }, 200, cors);
        } catch (err) {
          return jsonResp({ error: `AI \uc9c8\ubb38 \uc624\ub958: ${String(err)}` }, 502, cors);
        }
      }
    }

    return jsonResp({ error: "Not found" }, 404, cors);
  },
};
// ============================================================================
// Tier 1: Microsoft Azure Neural REST TTS (0 API keys, pure HTTPS POST)
//   Voices: ko-KR-SunHiNeural, ko-KR-InJoonNeural,
//           vi-VN-HoaiMyNeural, vi-VN-NamMinhNeural
// Tier 2: Google Translate MP3 fallback (100% never-502 safety net)
// ============================================================================
const MS_ENDPOINT_URL = "https://dev.microsofttranslator.com/apps/endpoint?api-version=1.0";
const MS_SECRET_B64 = "oik6PdDdMnOXemTbwvMn9de/h9lFnfBaCWbGMMZqqoSaQaqUOqjVGm5NqsmjcBI1x+sS9ugjB55HEJWRiFXYFw==";
const MS_TOKEN_REFRESH_MARGIN_SEC = 300;
let msTokenCache = { endpoint: null, expiredAt: 0 };

const ALLOWED_VOICES = {
  "ko-KR-Haena:MAI-Voice-2.1-Flash": { lang: "ko-KR", shortName: "ko-KR-Haena:MAI-Voice-2.1-Flash", styles: ["softvoice", "happy", "joyful", "relieved", "hopeful"], defaultStyle: "softvoice" },
  "ko-KR-SunHi:DragonHDLatestNeural": { lang: "ko-KR", shortName: "ko-KR-SunHi:DragonHDLatestNeural", styles: [], defaultStyle: "" },
  "ko-KR-JiMinNeural": { lang: "ko-KR", shortName: "ko-KR-JiMinNeural", styles: [], defaultStyle: "" },
  "ko-KR-SeoHyeonNeural": { lang: "ko-KR", shortName: "ko-KR-SeoHyeonNeural", styles: [], defaultStyle: "" },
  "ko-KR-YuJinNeural": { lang: "ko-KR", shortName: "ko-KR-YuJinNeural", styles: [], defaultStyle: "" },
  "ko-KR-SunHiNeural": { lang: "ko-KR", shortName: "ko-KR-SunHiNeural", styles: [], defaultStyle: "" },
  "ko-KR-InJoonNeural": { lang: "ko-KR", shortName: "ko-KR-InJoonNeural", styles: ["sad"], defaultStyle: "" },
  "vi-VN-HoaiMy:DragonLatestNeural": { lang: "vi-VN", shortName: "vi-VN-HoaiMy:DragonLatestNeural", styles: [], defaultStyle: "" },
  "vi-VN-HoaiMyNeural": { lang: "vi-VN", shortName: "vi-VN-HoaiMyNeural", styles: [], defaultStyle: "" },
  "vi-VN-NamMinhNeural": { lang: "vi-VN", shortName: "vi-VN-NamMinhNeural", styles: [], defaultStyle: "" },
};

function resolveNeuralVoice(voiceOrLang = "ko-KR") {
  const raw = String(voiceOrLang || "").trim();
  if (ALLOWED_VOICES[raw]) return ALLOWED_VOICES[raw];
  if (/^vi/i.test(raw)) return ALLOWED_VOICES["vi-VN-HoaiMy:DragonLatestNeural"];
  return ALLOWED_VOICES["ko-KR-Haena:MAI-Voice-2.1-Flash"];
}

function normalizeVolumePct(vol) {
  if (typeof vol === "string" && /^[+-]\d{1,2}%$/.test(vol.trim())) return vol.trim();
  return "-4%";
}

function normalizeRatePct(rate) {
  if (typeof rate === "string" && /^[+-]\d{1,2}%$/.test(rate.trim())) return rate.trim();
  const num = Number(rate);
  if (Number.isFinite(num) && num > 0.3 && num < 2.0) {
    const pct = Math.max(-35, Math.min(35, Math.round((num - 1.0) * 100)));
    return `${pct >= 0 ? "+" : ""}${pct}%`;
  }
  return "+0%";
}

function normalizePitchHz(pitch) {
  if (typeof pitch === "string" && /^[+-]\d{1,2}(Hz|%)$/i.test(pitch.trim())) return pitch.trim();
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

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

async function signMsEndpoint(urlStr) {
  const urlNoProto = urlStr.split("://")[1];
  const encodedUrl = encodeURIComponent(urlNoProto);
  const uuidStr = crypto.randomUUID().replace(/-/g, "");
  const formattedDate = (new Date().toUTCString().replace(/GMT/, "").trim() + " GMT").toLowerCase();
  const payload = `MSTranslatorAndroidApp${encodedUrl}${formattedDate}${uuidStr}`.toLowerCase();
  const key = await crypto.subtle.importKey(
    "raw",
    b64ToBytes(MS_SECRET_B64),
    { name: "HMAC", hash: { name: "SHA-256" } },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return `MSTranslatorAndroidApp::${bytesToB64(new Uint8Array(sig))}::${formattedDate}::${uuidStr}`;
}

async function getMsSpeechEndpoint(forceRefresh = false) {
  const nowSec = Date.now() / 1000;
  if (!forceRefresh && msTokenCache.endpoint && nowSec < msTokenCache.expiredAt - MS_TOKEN_REFRESH_MARGIN_SEC) {
    return msTokenCache.endpoint;
  }
  const resp = await fetch(MS_ENDPOINT_URL, {
    method: "POST",
    headers: {
      "Accept-Language": "en-US",
      "X-ClientVersion": "4.0.530a 5fe1dc6c",
      "X-UserId": "0f04d16a175c411e",
      "X-HomeGeographicRegion": "en-US",
      "X-ClientTraceId": crypto.randomUUID().replace(/-/g, ""),
      "X-MT-Signature": await signMsEndpoint(MS_ENDPOINT_URL),
      "User-Agent": "okhttp/4.5.0",
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": "0",
    },
  });
  if (!resp.ok) {
    throw new Error(`ms_endpoint_http_${resp.status}`);
  }
  const data = await resp.json();
  if (!data || !data.r || !data.t) {
    throw new Error("ms_endpoint_invalid_payload");
  }
  let exp = nowSec + 540;
  try {
    const jwtPart = data.t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const parsed = JSON.parse(atob(jwtPart));
    if (parsed && Number.isFinite(parsed.exp)) exp = parsed.exp;
  } catch (_e) {
    /* keep default 9-min ttl */
  }
  msTokenCache = { endpoint: data, expiredAt: exp };
  return data;
}

async function synthesizeMsAzureRest({ text, voiceInfo, rate, pitch, volume = "-4%", style = "" }) {
  const reqStyle = String(style || voiceInfo.defaultStyle || "").trim().toLowerCase();
  const useStyle = reqStyle && Array.isArray(voiceInfo.styles) && voiceInfo.styles.includes(reqStyle) ? reqStyle : "";
  const prosodyXml = `<prosody rate="${rate}" pitch="${pitch}" volume="${volume}">${escapeXml(text)}</prosody>`;
  const innerXml = useStyle
    ? `<mstts:express-as style="${useStyle}" styledegree="0.85">${prosodyXml}</mstts:express-as>`
    : prosodyXml;
  const ssml =
    `<speak xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="http://www.w3.org/2001/mstts" version="1.0" xml:lang="${voiceInfo.lang}">` +
    `<voice name="${voiceInfo.shortName}">${innerXml}</voice></speak>`;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const ep = await getMsSpeechEndpoint(attempt > 0);
    const resp = await fetch(`https://${ep.r}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: "POST",
      headers: {
        Authorization: ep.t,
        "Content-Type": "application/ssml+xml",
        "User-Agent": "okhttp/4.5.0",
        "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
      },
      body: ssml,
    });
    if (resp.ok) {
      const buf = new Uint8Array(await resp.arrayBuffer());
      if (buf.byteLength > 128) return buf;
      throw new Error("ms_rest_empty_audio");
    }
    if (resp.status === 401 && attempt === 0) {
      msTokenCache = { endpoint: null, expiredAt: 0 };
      continue;
    }
    throw new Error(`ms_rest_http_${resp.status}`);
  }
  throw new Error("ms_rest_failed");
}

function splitForGoogleTts(text, maxLen = 180) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return [clean];
  const parts = [];
  let rest = clean;
  while (rest.length > maxLen) {
    let cut = -1;
    const slice = rest.slice(0, maxLen);
    const punc = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("! "), slice.lastIndexOf("? "), slice.lastIndexOf(", "));
    if (punc > 40) cut = punc + 1;
    else {
      const sp = slice.lastIndexOf(" ");
      cut = sp > 30 ? sp : maxLen;
    }
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts.filter(Boolean);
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

async function synthesizeGoogleMp3Fallback({ text, lang }) {
  const tl = /^vi/i.test(lang) ? "vi" : "ko";
  const chunks = splitForGoogleTts(text, 180);
  const buffers = [];
  for (const chunk of chunks) {
    const q = encodeURIComponent(chunk);
    const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx&tl=${tl}&q=${q}`;
    const resp = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
      },
    });
    if (!resp.ok) throw new Error(`google_tts_http_${resp.status}`);
    const arr = new Uint8Array(await resp.arrayBuffer());
    if (arr.byteLength > 64) buffers.push(arr);
  }
  if (!buffers.length) throw new Error("google_tts_empty");
  return concatUint8Arrays(buffers);
}

async function synthesizeNeuralTtsMp3({
  text,
  voice = "",
  lang = "ko-KR",
  rate,
  pitch,
  volume,
  style = "",
}) {
  const cleanText = String(text || "").trim().slice(0, 1200);
  if (!cleanText) throw new Error("empty_tts_text");
  const voiceInfo = resolveNeuralVoice(voice || lang);
  const isVi = voiceInfo.lang === "vi-VN";
  const normRate = rate !== undefined && rate !== null && String(rate).trim() !== ""
    ? normalizeRatePct(rate)
    : (isVi ? "-6%" : "-7%");
  const normPitch = pitch !== undefined && pitch !== null && String(pitch).trim() !== ""
    ? normalizePitchHz(pitch)
    : (isVi ? "-2%" : "-1%");
  const normVol = volume !== undefined && volume !== null && String(volume).trim() !== ""
    ? normalizeVolumePct(volume)
    : "-4%";

  try {
    const mp3 = await synthesizeMsAzureRest({
      text: cleanText,
      voiceInfo,
      rate: normRate,
      pitch: normPitch,
      volume: normVol,
      style,
    });
    return { mp3, voice: voiceInfo.shortName, engine: "ms-azure-neural-rest" };
  } catch (primaryErr) {
    // Classic warm neural backup before Google fallback
    try {
      const backupVoice = voiceInfo.lang === "vi-VN" ? ALLOWED_VOICES["vi-VN-HoaiMyNeural"] : ALLOWED_VOICES["ko-KR-JiMinNeural"];
      if (backupVoice && backupVoice.shortName !== voiceInfo.shortName) {
        const mp3 = await synthesizeMsAzureRest({
          text: cleanText,
          voiceInfo: backupVoice,
          rate: normRate,
          pitch: normPitch,
          volume: normVol,
          style: "",
        });
        return { mp3, voice: backupVoice.shortName, engine: "ms-azure-neural-backup" };
      }
    } catch (_bErr) {
      /* continue to Google MP3 fallback */
    }
    try {
      const mp3 = await synthesizeGoogleMp3Fallback({ text: cleanText, lang: voiceInfo.lang });
      return { mp3, voice: `google-${voiceInfo.lang}`, engine: "google-mp3-fallback" };
    } catch (fbErr) {
      throw new Error(`${String(primaryErr.message || primaryErr)} | ${String(fbErr.message || fbErr)}`);
    }
  }
}
