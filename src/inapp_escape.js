// ============================================================================
// 🌐 src/inapp_escape.js — 카톡·잘로(Zalo) 등 인앱 브라우저 자동 탈출 & 안내 배너
// ★ 카톡(iOS·Android): kakaotalk://web/openExternal 공식 스킴으로 Safari/Chrome 자동 점프
// ★ 안드로이드 잘로/기타 인앱: intent://...package=com.android.chrome 으로 Chrome 자동 점프
// ★ 아이폰 잘로/기타 인앱: 애플 정책상 강제 이동 불가 → Safari 열기 안내 + 주소 1탭 복사 배너
// ★ 일반 Safari/Chrome/PC 브라우저: 아무 동작 안 함 (배너 숨김)
// ============================================================================

import { APP_CONFIG } from "../config/app_config.js?v=18.0.0";

export function detectInAppBrowser(uaString) {
  const ua = String(
    uaString !== undefined
      ? uaString
      : (typeof navigator !== "undefined" ? navigator.userAgent : "")
  );
  if (!ua) return null;

  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  if (!isIos && !isAndroid) return null;

  if (/KAKAOTALK/i.test(ua)) {
    return { app: "kakaotalk", label: "카카오톡", os: isIos ? "ios" : "android", canAutoRedirect: true };
  }
  if (/Zalo/i.test(ua)) {
    // ★ Zalo(Android·iOS 모두): Cloud Whisper로 인앱 안에서 100% 정상 동작!
    //   Android Zalo에서 intent:// 자동 리다이렉트를 날리면 ERR_UNKNOWN_URL_SCHEME으로 페이지가 깨지므로 절대 자동 점프 금지!
    return { app: "zalo", label: "Zalo", os: isIos ? "ios" : "android", canAutoRedirect: false };
  }
  if (/Instagram|FBAN|FBAV|Line\/|NAVER\(inapp|DaumApps|Everytime|Band\/|Snapchat/i.test(ua)) {
    return { app: "inapp", label: "인앱 브라우저", os: isIos ? "ios" : "android", canAutoRedirect: isAndroid };
  }
  if (isAndroid && /; wv\)/i.test(ua)) {
    // ★ Android Zalo 등 일부 인앱 WebView는 UA에 'Zalo' 대신 '; wv)'만 표시됨!
    //   intent:// 자동 점프 시 ERR_UNKNOWN_URL_SCHEME으로 페이지가 깨지므로 절대 자동 리다이렉트 금지!
    return { app: "webview", label: "인앱 브라우저", os: "android", canAutoRedirect: false };
  }
  return null;
}

export function buildExternalBrowserUrl(info, currentUrl) {
  if (!info || !currentUrl) return null;
  if (!/^https?:\/\//i.test(currentUrl)) return null;

  if (info.app === "kakaotalk") {
    return `kakaotalk://web/openExternal?url=${encodeURIComponent(currentUrl)}`;
  }
  if (info.os === "android" && info.canAutoRedirect) {
    const scheme = currentUrl.toLowerCase().startsWith("https://") ? "https" : "http";
    const noScheme = currentUrl.replace(/^https?:\/\//i, "");
    return `intent://${noScheme}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(currentUrl)};end`;
  }
  return null;
}

async function copyUrlToClipboard(url) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(url);
      return true;
    }
  } catch (_e) {
    /* fallback below */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = url;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return Boolean(ok);
  } catch (_e) {
    return false;
  }
}

export function initInAppEscape() {
  const cfg = APP_CONFIG.inAppEscape || { enabled: true, autoRedirect: true, sessionGuardKey: "kr_vn_talk_inapp_escaped_v1" };
  if (!cfg.enabled) return null;

  const info = detectInAppBrowser();
  if (!info) return null;

  const currentUrl = window.location.href;
  const externalUrl = buildExternalBrowserUrl(info, currentUrl);

  // 1) 배너 렌더링 (자동 점프가 앱 설정에 막혀도 사용자가 원터치로 탈출 가능)
  const banner = document.getElementById("inapp-banner");
  const titleEl = document.getElementById("inapp-banner-title");
  const descEl = document.getElementById("inapp-banner-desc");
  const openBtn = document.getElementById("btn-inapp-open");
  const copyBtn = document.getElementById("btn-inapp-copy");
  const closeBtn = document.getElementById("btn-inapp-close");

  if (banner && titleEl && descEl) {
    const targetBrowser = info.os === "ios" ? "Safari" : "Chrome";
    const targetBrowserWithRo = info.os === "ios" ? "Safari로" : "Chrome으로";
    if (info.app === "zalo" || (info.app === "webview" && info.os === "android")) {
      // ★ Zalo(Android·iOS) 및 Android WebView 안에서 Cloud Whisper 음성 대화 정상 동작! intent:// 점프 없이 바로 사용 가능!
      const menuGuide =
        info.os === "ios"
          ? "더 큰 화면이 필요하면 공유(⋯) → Safari로 열기 · Mở bằng Safari nếu muốn toàn màn hình"
          : "더 큰 화면이 필요하면 우상단(⋮) → Chrome으로 열기 · Nhấn ⋮ → Mở bằng Chrome nếu muốn toàn màn hình";
      titleEl.textContent =
        info.app === "zalo"
          ? "Zalo에서도 바로 음성 대화 가능해요 · Nói trực tiếp trên Zalo"
          : "여기서 바로 음성 대화 가능해요 · Có thể nói trực tiếp tại đây";
      descEl.textContent = menuGuide;
    } else {
      titleEl.textContent = `${info.label} 안에서는 마이크가 제한돼요 · ${targetBrowserWithRo} 열기`;
      descEl.textContent = externalUrl
        ? `Mở bằng ${targetBrowser} để dùng micro mượt nhất · 아래 버튼으로 바로 열기`
        : `Mở bằng Safari (nhấn ⋯ / Chia sẻ → Mở bằng Safari) · 공유(⋯) → Safari로 열기`;
    }

    if (openBtn) {
      if (externalUrl) {
        openBtn.textContent = `🌐 ${targetBrowserWithRo} 바로 열기`;
        openBtn.classList.remove("hidden");
        openBtn.onclick = () => {
          window.location.href = externalUrl;
        };
      } else {
        openBtn.classList.add("hidden");
      }
    }

    if (copyBtn) {
      copyBtn.onclick = async () => {
        const ok = await copyUrlToClipboard(currentUrl);
        copyBtn.textContent = ok ? "✓ 복사됨 · Đã chép" : "주소 복사 실패";
        setTimeout(() => {
          copyBtn.textContent = "📋 주소 복사";
        }, 2000);
      };
    }

    if (closeBtn) {
      closeBtn.onclick = () => banner.classList.add("hidden");
    }

    banner.classList.remove("hidden");
  }

  // 2) 자동 점프 지원 환경(카카오톡 iOS·Android, 안드로이드 잘로/인앱)은 세션당 1회 자동 이동
  if (cfg.autoRedirect && externalUrl) {
    let alreadyTried = false;
    try {
      alreadyTried = sessionStorage.getItem(cfg.sessionGuardKey) === "1";
      if (!alreadyTried) sessionStorage.setItem(cfg.sessionGuardKey, "1");
    } catch (_e) {
      /* ignore */
    }
    if (!alreadyTried) {
      // 페이지가 잠시 그려진 뒤 점프해 실패 시 배너가 보이도록 180ms 대기
      setTimeout(() => {
        window.location.href = externalUrl;
      }, 180);
    }
  }

  return { info, externalUrl };
}
