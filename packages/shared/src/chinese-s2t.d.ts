// SPDX-License-Identifier: GPL-3.0-only
// Ambient module declarations for ISC-licensed `chinese-s2t`

declare module 'chinese-s2t' {
  export function s2t(text: string): string;
  export function t2s(text: string): string;
  const api: {
    s2t: (text: string) => string;
    t2s: (text: string) => string;
  };
  export default api;
}

declare module 'chinese-s2t/lang/zh.js' {
  export const S: string;
  export const T: string;
  const data: {
    S: string;
    T: string;
  };
  export default data;
}
