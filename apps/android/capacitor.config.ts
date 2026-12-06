// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

const config = {
  appId: 'com.meloharbor.aurune',
  appName: 'Aurune',
  webDir: 'www',
  server: {
    androidScheme: 'https',
    cleartext: false,
  },
  android: {
    allowMixedContent: false,
    // MUST stay false so Android Chromium WebView uses its native InputConnection (full Gboard / Chinese IME support!)
    captureInput: false,
    webContentsDebuggingEnabled: false,
    backgroundColor: '#07080b',
    minWebViewVersion: 90,
  },
  plugins: {},
};

export default config;
