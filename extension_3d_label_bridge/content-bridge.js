// Content bridge running on web tabs:
// 1. Syncs converted bundles (with automatic chunking for >12MB full-scene .pcd + 6-cam bundles) to Extension background storage.
// 2. Allows Extension Side Panel to pull the latest conversion directly from an open N1-03B tab.
// 3. Injects OpenLABEL / .pcd / ZIP files into 3D-BAT or generic file-upload dropzones on open tabs.

(() => {
  const CHANNEL_PREFIX = 'N1_03B_';

  function isLikelyStudioTab() {
    return (
      document.title.includes('N1-03B') ||
      Boolean(document.querySelector('[data-n103b-studio="true"]'))
    );
  }

  function bytesToBase64(bytes) {
    let binary = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      binary += String.fromCharCode(...bytes.subarray(i, i + step));
    }
    return btoa(binary);
  }

  function base64ToBytes(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  async function forwardPayloadInChunks(payload) {
    const cvatBytes = payload.cvatMediaZipBytes instanceof Uint8Array
      ? payload.cvatMediaZipBytes
      : null;
    const batBytes = payload.threeDBatZipBytes instanceof Uint8Array
      ? payload.threeDBatZipBytes
      : null;

    const metaOnly = { ...payload };
    delete metaOnly.cvatMediaZipBytes;
    delete metaOnly.threeDBatZipBytes;
    const rawCvatB64 = metaOnly.cvatMediaZipBase64 || null;
    const rawBatB64 = metaOnly.threeDBatZipBase64 || null;

    const estimatedSize =
      (cvatBytes?.byteLength || 0) +
      (batBytes?.byteLength || 0) +
      (rawCvatB64?.length || 0) +
      (rawBatB64?.length || 0) +
      (metaOnly.cvatDatumaroDefaultJson?.length || 0) +
      (metaOnly.openlabelJson?.length || 0);

    if (estimatedSize < 12 * 1024 * 1024 && !cvatBytes && !batBytes) {
      await chrome.runtime.sendMessage({
        type: 'N1_03B_STORE_BUNDLE',
        payload: metaOnly,
      });
      return;
    }

    delete metaOnly.cvatMediaZipBase64;
    delete metaOnly.threeDBatZipBase64;
    const transferId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    await chrome.runtime.sendMessage({
      type: 'N1_03B_STORE_BUNDLE_START',
      transferId,
      meta: metaOnly,
    });

    const sendBase64Field = async (field, b64) => {
      if (!b64) return;
      const SLICE = 8 * 1024 * 1024;
      for (let i = 0; i < b64.length; i += SLICE) {
        await chrome.runtime.sendMessage({
          type: 'N1_03B_STORE_BUNDLE_CHUNK',
          transferId,
          field,
          chunk: b64.slice(i, i + SLICE),
        });
      }
    };

    const sendBytesField = async (field, u8) => {
      if (!u8 || u8.byteLength === 0) return;
      // 6MB byte slice -> multiple of 3 so base64 chunks concatenate seamlessly
      const BYTE_SLICE = 6 * 1024 * 1024;
      for (let i = 0; i < u8.byteLength; i += BYTE_SLICE) {
        await chrome.runtime.sendMessage({
          type: 'N1_03B_STORE_BUNDLE_CHUNK',
          transferId,
          field,
          chunk: bytesToBase64(u8.subarray(i, i + BYTE_SLICE)),
        });
      }
    };

    if (cvatBytes) {
      await sendBytesField('cvatMediaZipBytes', cvatBytes);
    } else if (rawCvatB64) {
      await sendBase64Field('cvatMediaZipBase64', rawCvatB64);
    }

    if (batBytes) {
      await sendBytesField('threeDBatZipBytes', batBytes);
    } else if (rawBatB64) {
      await sendBase64Field('threeDBatZipBase64', rawBatB64);
    }

    await chrome.runtime.sendMessage({
      type: 'N1_03B_STORE_BUNDLE_COMMIT',
      transferId,
    });
  }

  // Forward Web App -> Extension Background
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || typeof event.data !== 'object') return;
    const msg = event.data;
    if (msg.type === `${CHANNEL_PREFIX}SYNC_PAYLOAD` && msg.payload) {
      forwardPayloadInChunks(msg.payload).catch(() => {
        // Extension context reloaded
      });
    }
  });

  // Handle Extension Side Panel / Background requests
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') return false;

    if (message.type === 'N1_03B_CHECK_STUDIO_TAB') {
      if (!isLikelyStudioTab()) {
        return false;
      }

      const timeout = setTimeout(() => {
        window.removeEventListener('message', onReply);
        sendResponse({ isStudio: true, ok: false });
      }, 1500);

      function onReply(event) {
        if (event.source !== window || !event.data || event.data.type !== `${CHANNEL_PREFIX}LATEST_PAYLOAD_REPLY`) {
          return;
        }
        clearTimeout(timeout);
        window.removeEventListener('message', onReply);
        const pl = event.data.payload;
        if (pl) {
          forwardPayloadInChunks(pl)
            .then(() => sendResponse({ isStudio: true, ok: true }))
            .catch(() => sendResponse({ isStudio: true, ok: false }));
        } else {
          sendResponse({ isStudio: true, ok: false });
        }
      }

      window.addEventListener('message', onReply);
      window.postMessage({ type: `${CHANNEL_PREFIX}REQUEST_LATEST` }, '*');
      return true;
    }

    if (message.type === 'N1_03B_INJECT_FILES_TO_PAGE') {
      try {
        const filesSpec = message.files || [];
        const dt = new DataTransfer();
        for (const spec of filesSpec) {
          let parts;
          if (spec.stagingKey) {
            const chunks = window[spec.stagingKey];
            delete window[spec.stagingKey];
            if (!Array.isArray(chunks) || chunks.length === 0) {
              throw new Error(`Tab 3D-BAT chưa nhận được dữ liệu "${spec.name}".`);
            }
            parts = chunks.map(base64ToBytes);
          } else if (spec.base64) {
            parts = [base64ToBytes(spec.base64)];
          } else {
            parts = [spec.text || ''];
          }
          const file = new File(parts, spec.name, {
            type: spec.mimeType || 'application/octet-stream',
          });
          dt.items.add(file);
        }

        // Notify page JS via postMessage as well (for apps listening directly)
        window.postMessage(
          {
            type: 'N1_03B_3DBAT_IMPORT',
            sceneName: message.sceneName,
            openlabelJson: message.openlabelJson || null,
            fileNames: filesSpec.map((f) => f.name),
          },
          '*'
        );

        // Try injecting into matching <input type="file">
        const fileInputs = Array.from(document.querySelectorAll('input[type="file"]'));
        let injectedInto = 0;

        for (const input of fileInputs) {
          try {
            input.files = dt.files;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
            injectedInto++;
          } catch {
            // Some browsers restrict setting .files on hidden inputs with certain attributes
          }
        }

        // Also dispatch a synthetic drop event onto likely dropzones / canvas / body
        const dropTarget =
          document.querySelector('[data-dropzone], .dropzone, #dropzone, main, canvas') ||
          document.body;
        if (dropTarget) {
          const dragEnter = new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt });
          const dragOver = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt });
          const dropEvt = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt });
          dropTarget.dispatchEvent(dragEnter);
          dropTarget.dispatchEvent(dragOver);
          dropTarget.dispatchEvent(dropEvt);
        }

        sendResponse({
          ok: true,
          injectedInputs: injectedInto,
          fileCount: dt.files.length,
        });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : 'Không thể tiêm tệp vào trang đang mở.',
        });
      }
      return false;
    }

    return false;
  });
})();
