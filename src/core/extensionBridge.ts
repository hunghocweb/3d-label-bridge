import { FormatId } from './types';

export interface ExtensionSyncPackage {
  sceneName: string;
  sourceFormat: FormatId;
  targetFormat: FormatId;
  frameCount: number;
  cuboidCount: number;
  cvatLabelsRawJson?: string;
  cvatDatumaroDefaultJson?: string;
  openlabelJson?: string;
  metadataJson?: string;
  cvatMediaZipBase64?: string;
  cvatMediaZipBytes?: Uint8Array;
  threeDBatZipBase64?: string;
  threeDBatZipBytes?: Uint8Array;
  syncedAt: string;
}

const CHANNEL_PREFIX = 'N1_03B_';
let latestPackage: ExtensionSyncPackage | null = null;
let listenerRegistered = false;

export function ensureExtensionBridgeListener(): void {
  if (listenerRegistered || typeof window === 'undefined') return;
  listenerRegistered = true;

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || typeof event.data !== 'object') return;
    if (event.data.type === `${CHANNEL_PREFIX}REQUEST_LATEST`) {
      window.postMessage(
        {
          type: `${CHANNEL_PREFIX}LATEST_PAYLOAD_REPLY`,
          payload: latestPackage,
        },
        '*'
      );
    }
  });
}

export function broadcastPayloadToExtension(pkg: ExtensionSyncPackage): void {
  latestPackage = pkg;
  ensureExtensionBridgeListener();
  if (typeof window !== 'undefined') {
    (window as unknown as { __n103bLatestPackage?: ExtensionSyncPackage }).__n103bLatestPackage =
      pkg;
    window.postMessage(
      {
        type: `${CHANNEL_PREFIX}SYNC_PAYLOAD`,
        payload: pkg,
      },
      '*'
    );
  }
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
