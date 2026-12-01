import type { MeloHarborBridge } from '@meloharbor/shared';

declare global {
  interface Window {
    meloharbor: MeloHarborBridge;
  }
}

export {};
