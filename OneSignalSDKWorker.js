// OneSignal のプッシュ通知と、サイトのオフライン表示（sw.js）を1つの Service Worker にまとめる
try { importScripts("https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.sw.js"); } catch (e) {}
importScripts("sw.js");
