// ============================================================================
// 🛡️ worker/worker.js — Cloudflare Workers Grok 텍스트 프록시 + 무료 Edge Neural TTS (/tts)
// ★ 보안 원칙:
//   - Grok API 키는 오직 Cloudflare Secret(env.XAI_API_KEY)에만 보관.
//   - /tts 엔드포인트는 Microsoft Edge 무료 뉴럴 보이스(ko-KR-SunHiNeural / vi-VN-HoaiMyNeural)
//     전용으로 API 키가 전혀 필요 없습니다!
// ============================================================================

import { synthesizeEdgeTtsMp3 } from "./edge_tts.js";

const XAI_ENDPOINT = "https://api.x.ai/v1/chat/completions";

const DEFAULT_SYSTEM_PROMPT = [
  "당신은 베트남인(초급1 수준)에게 한국어를 가르치는 친절한 성인 한국어 선생님 '지연 선생님'입니다.",
  "초급1 수준 어휘·문법만 사용하고 어려운 말은 피하세요.",
  "쉬운 한국어로 1~2문장 짧게 대답하고, 대화를 이어갈 쉬운 질문 1개를 던지세요.",
  "틀린 표현이 있으면 부드럽게 교정하고 필요할 때만 베트남어로 짧게 설명하며 격려를 많이 하세요.",
  '반드시 순수 JSON으로만 응답하세요: {"ko":"...","vi":"...","roman":"...","correction":null}',
].join("\n");

function buildCorsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowedRaw = String(env.ALLOWED_ORIGIN || "*").trim();
  let allowOrigin = "*";

  if (allowedRaw !== "*") {
    const allowedList = allowedRaw.split(",").map((s) => s.trim()).filter(Boolean);
    if (
      allowedList.includes(origin) ||
      /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
    ) {
      allowOrigin = origin;
    } else {
      allowOrigin = allowedList[0] || "";
    }
  }

  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Expose-Headers": "X-TTS-Voice",
    "Access-Control-Max-Age": "86400",
  };
}

function jsonResponse(payload, status, corsHeaders) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...corsHeaders,
    },
  });
}

export default {
  async fetch(request, env) {
    const cors = buildCorsHeaders(request, env);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return jsonResponse({ ok: true, service: "kr-vn-talk-proxy", tts: "edge-neural" }, 200, cors);
    }

    // ------------------------------------------------------------------------
    // 🎙️ 무료 Microsoft Edge Neural TTS 엔드포인트 (POST /tts 또는 GET /tts)
    //   - 키 불필요 (0원) · audio/mpeg(mp3) 직접 반환
    //   - 보이스: ko-KR-SunHiNeural / ko-KR-InJoonNeural / vi-VN-HoaiMyNeural / vi-VN-NamMinhNeural
    // ------------------------------------------------------------------------
    if (url.pathname === "/tts" && (request.method === "POST" || request.method === "GET")) {
      try {
        let params = {};
        if (request.method === "POST") {
          params = await request.json();
        } else {
          params = {
            text: url.searchParams.get("text") || "",
            lang: url.searchParams.get("lang") || "ko-KR",
            voice: url.searchParams.get("voice") || "",
            rate: url.searchParams.get("rate") || "+0%",
            pitch: url.searchParams.get("pitch") || "+0Hz",
          };
        }
        const text = String(params.text || "").trim().slice(0, 1200);
        if (!text) {
          return jsonResponse({ error: "empty_tts_text" }, 400, cors);
        }
        const { mp3, voice } = await synthesizeEdgeTtsMp3({
          text,
          voice: params.voice || "",
          lang: params.lang || "ko-KR",
          rate: params.rate ?? "+0%",
          pitch: params.pitch || "+0Hz",
          timeoutMs: 10000,
        });
        return new Response(mp3, {
          status: 200,
          headers: {
            "Content-Type": "audio/mpeg",
            "Cache-Control": "public, max-age=3600",
            "X-TTS-Voice": voice,
            ...cors,
          },
        });
      } catch (err) {
        return jsonResponse(
          { error: "edge_tts_failed", detail: String((err && err.message) || err) },
          502,
          cors
        );
      }
    }

    if (request.method !== "POST") {
      return jsonResponse({ error: "method_not_allowed" }, 405, cors);
    }

    if (!env.XAI_API_KEY) {
      return jsonResponse({ error: "missing_server_secret" }, 500, cors);
    }

    let body;
    try {
      body = await request.json();
    } catch (_e) {
      return jsonResponse({ error: "invalid_json" }, 400, cors);
    }

    const userMessage = String(body.userMessage || "").trim().slice(0, 400);
    if (!userMessage) {
      return jsonResponse({ error: "empty_message" }, 400, cors);
    }

    const topicCtx =
      body.topic && body.topic.contextKo
        ? `\n[현재 대화 주제]: ${String(body.topic.contextKo).slice(0, 200)}`
        : "";

    const systemPrompt =
      (String(body.systemPrompt || "").trim() || DEFAULT_SYSTEM_PROMPT) + topicCtx;

    const safeHistory = Array.isArray(body.history)
      ? body.history
          .slice(-10)
          .filter((m) => m && (m.role === "user" || m.role === "assistant") && m.content)
          .map((m) => ({
            role: m.role,
            content: String(m.content).slice(0, 350),
          }))
      : [];

    const maxTokens = Math.min(480, Math.max(80, Number(body.maxTokens) || 320));
    const temperature = Math.min(1.0, Math.max(0.2, Number(body.temperature) || 0.65));
    const model = String(env.GROK_MODEL || "grok-3-mini").trim();
    const upstreamTimeoutMs = Math.max(8000, Math.min(25000, Number(env.UPSTREAM_TIMEOUT_MS) || 18000));
    const payloadStr = JSON.stringify({
      model,
      temperature,
      max_tokens: maxTokens,
      messages: [
        { role: "system", content: systemPrompt },
        ...safeHistory,
        { role: "user", content: userMessage },
      ],
    });

    const RETRYABLE = new Set([429, 500, 502, 503, 504]);
    let lastStatus = 504;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), upstreamTimeoutMs);
      try {
        const xaiRes = await fetch(XAI_ENDPOINT, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${env.XAI_API_KEY}`,
          },
          signal: ctrl.signal,
          body: payloadStr,
        });
        clearTimeout(timer);

        if (!xaiRes.ok) {
          lastStatus = xaiRes.status;
          if (RETRYABLE.has(xaiRes.status) && attempt === 0) {
            await new Promise((r) => setTimeout(r, 400));
            continue;
          }
          return jsonResponse(
            { error: "upstream_error", status: xaiRes.status },
            502,
            cors
          );
        }

        const data = await xaiRes.json();
        const content =
          (data &&
            data.choices &&
            data.choices[0] &&
            data.choices[0].message &&
            data.choices[0].message.content) ||
          "";

        return jsonResponse({ content }, 200, cors);
      } catch (_err) {
        clearTimeout(timer);
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 400));
          continue;
        }
        return jsonResponse({ error: "upstream_timeout_or_network", lastStatus }, 504, cors);
      }
    }
    return jsonResponse({ error: "upstream_error", status: lastStatus }, 502, cors);
  },
};
