// SPDX-License-Identifier: GPL-3.0-only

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
