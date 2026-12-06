import { loadLatestBundle, saveLatestBundle, clearLatestBundle } from './idbStore.js';
import { buildStoreZipBytes } from './zipStore.js';

function enableSidePanelBehavior() {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
}

enableSidePanelBehavior();
chrome.runtime.onInstalled.addListener(enableSidePanelBehavior);
if (chrome.runtime.onStartup) {
  chrome.runtime.onStartup.addListener(enableSidePanelBehavior);
}

const pendingTransfers = new Map();

function setProgress(stage, percent) {
  chrome.storage.local
    .set({
      n103b_inject_status: {
        stage,
        percent,
        updatedAt: Date.now(),
      },
    })
    .catch(() => {});
}

function notifyBundleUpdated() {
  chrome.storage.local
    .set({
      n103b_bundle_updated_at: Date.now(),
    })
    .catch(() => {});
}

function uint8ToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToUint8(base64) {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concatUint8Chunks(chunks) {
  const total = chunks.reduce((s, c) => s + c.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

function resolveBundleMediaBytes(bundle, kind) {
  if (kind === 'cvat') {
    if (bundle.cvatMediaZipBytes instanceof Uint8Array) return bundle.cvatMediaZipBytes;
    if (bundle.cvatMediaZipBytes?.buffer) return new Uint8Array(bundle.cvatMediaZipBytes);
    if (bundle.cvatMediaZipBase64) return base64ToUint8(bundle.cvatMediaZipBase64);
    return null;
  }
  if (bundle.threeDBatZipBytes instanceof Uint8Array) return bundle.threeDBatZipBytes;
  if (bundle.threeDBatZipBytes?.buffer) return new Uint8Array(bundle.threeDBatZipBytes);
  if (bundle.threeDBatZipBase64) return base64ToUint8(bundle.threeDBatZipBase64);
  return null;
}

async function findOrOpenTargetTab(targetUrl) {
  const parsed = new URL(targetUrl);
  const origin = parsed.origin;
  const allTabs = await chrome.tabs.query({});
  const currentWindowTabs = await chrome.tabs.query({ currentWindow: true });

  const pickBest = (list) =>
    list.find((t) => t.url && t.url.startsWith(targetUrl)) ||
    list.find((t) => t.url && t.url.startsWith(origin));

  // Prefer tab in current window first, then any window
  const tab = pickBest(currentWindowTabs) || pickBest(allTabs);

  if (tab && tab.id) {
    await chrome.tabs.update(tab.id, { active: true });
    if (tab.windowId) {
      await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    }
    return tab;
  }

  // Open new tab and wait until loaded
  const created = await chrome.tabs.create({ url: targetUrl, active: true });
  await new Promise((resolve) => {
    const listener = (tabId, changeInfo) => {
      if (tabId === created.id && changeInfo.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
    setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, 15000);
  });
  return chrome.tabs.get(created.id);
}

/**
 * Push large binary ZIP into the destination tab in 6MB Base64 slices
 * so chrome.scripting.executeScript never exceeds Chromium IPC limits.
 */
async function stageMediaBytesInTab(tabId, mediaBytes, key = '__n103bInjectMediaChunks', targetName = 'CVAT') {
  await chrome.scripting.executeScript({
    target: { tabId },
    func: (stagingKey) => {
      window[stagingKey] = [];
    },
    args: [key],
  });

  if (!mediaBytes || mediaBytes.byteLength === 0) return;

  // Multiple of 3 bytes so each slice encodes cleanly without padding mid-stream
  const SLICE_BYTES = 6 * 1024 * 1024;
  const total = mediaBytes.byteLength;
  for (let off = 0; off < total; off += SLICE_BYTES) {
    const end = Math.min(off + SLICE_BYTES, total);
    const slice = mediaBytes.subarray(off, end);
    const b64 = uint8ToBase64(slice);
    const pct = Math.min(74, 48 + Math.round((end / total) * 26));
    setProgress(
      `Đang truyền dữ liệu .PCD sang tab ${targetName} (${(end / (1024 * 1024)).toFixed(1)}/${(
        total /
        (1024 * 1024)
      ).toFixed(1)} MB)...`,
      pct
    );
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (stagingKey, chunkB64) => {
        if (!Array.isArray(window[stagingKey])) {
          throw new Error('Tab đích đã tải lại trong khi nhận dữ liệu.');
        }
        window[stagingKey].push(chunkB64);
      },
      args: [key, b64],
    });
  }
}

/**
 * Executed inside the open CVAT tab origin so cookies (sessionid, csrftoken) work automatically.
 */
async function cvatPageInjector(params) {
  try {
    const { targetUrl, mode, sceneName, labelsRawJson, datumaroDefaultJson, annotationsZipBase64 } =
      params;

    function getCookie(name) {
      const parts = document.cookie.split(';');
      for (const p of parts) {
        const [k, ...rest] = p.trim().split('=');
        if (k === name) return decodeURIComponent(rest.join('='));
      }
      return '';
    }

    function base64ToBytes(b64) {
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }

    function takeStagedMediaBytes() {
      const chunks = window.__n103bInjectMediaChunks;
      delete window.__n103bInjectMediaChunks;
      if (!Array.isArray(chunks) || chunks.length === 0) return null;
      const arrays = chunks.map((c) => base64ToBytes(c));
      const total = arrays.reduce((s, a) => s + a.byteLength, 0);
      const merged = new Uint8Array(total);
      let off = 0;
      for (const a of arrays) {
        merged.set(a, off);
        off += a.byteLength;
      }
      return merged;
    }

    const mediaBytes = takeStagedMediaBytes();

    const csrf = getCookie('csrftoken');
    const authToken = localStorage.getItem('token') || '';
    const baseHeaders = {};
    if (csrf) baseHeaders['X-CSRFToken'] = csrf;
    if (authToken && !authToken.startsWith('{')) {
      baseHeaders['Authorization'] = `Token ${authToken}`;
    }

    async function apiJson(path, init = {}) {
      const res = await fetch(path, {
        credentials: 'include',
        ...init,
        headers: {
          ...baseHeaders,
          ...(init.headers || {}),
        },
      });
      const text = await res.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      if (!res.ok) {
        const detail =
          (json && (json.detail || json.message || JSON.stringify(json))) ||
          text ||
          `HTTP ${res.status}`;
        const err = new Error(detail);
        err.status = res.status;
        throw err;
      }
      return { status: res.status, data: json };
    }

    async function pollRequest(rqId, maxAttempts = 240) {
      if (!rqId) return;
      for (let i = 0; i < maxAttempts; i++) {
        await new Promise((r) => setTimeout(r, 1200));
        try {
          const res = await apiJson(`/api/requests/${encodeURIComponent(rqId)}`);
          const st = res.data?.status;
          if (st === 'finished') return;
          if (st === 'failed') {
            throw new Error(res.data?.message || 'CVAT báo lỗi khi xử lý tác vụ nền.');
          }
        } catch (err) {
          if (err && err.status === 404) return;
          throw err;
        }
      }
      throw new Error('Hết thời gian chờ CVAT xử lý nền.');
    }

    // 1. Check login
    try {
      await apiJson('/api/users/self');
    } catch (err) {
      if (err && (err.status === 401 || err.status === 403)) {
        throw new Error(
          'Tab CVAT chưa đăng nhập. Hãy đăng nhập tài khoản CVAT trên tab đó rồi thử lại.'
        );
      }
      throw new Error(
        `Không kết nối được CVAT API tại ${window.location.origin}: ${err.message}`
      );
    }

    const parsedUrl = new URL(targetUrl || window.location.href);
    const jobMatch = parsedUrl.pathname.match(/\/jobs\/(\d+)/);
    const taskMatch = parsedUrl.pathname.match(/\/tasks\/(\d+)/);
    let taskId = taskMatch ? Number(taskMatch[1]) : null;
    let jobId = jobMatch ? Number(jobMatch[1]) : null;

    if (jobId && !taskId) {
      const jobRes = await apiJson(`/api/jobs/${jobId}`);
      taskId = jobRes.data?.task_id ?? null;
    }

    const parsedLabels = JSON.parse(labelsRawJson || '[]');

    async function uploadDatumaroAnnotations(tid, jid, maxFrames) {
      const zipBytes = base64ToBytes(annotationsZipBase64);
      const buildAnnForm = () => {
        const form = new FormData();
        form.append(
          'annotation_file',
          new File([zipBytes], 'annotations.zip', { type: 'application/zip' })
        );
        return form;
      };

      const endpoints = [
        {
          url: `/api/tasks/${tid}/annotations?format=${encodeURIComponent(
            'Datumaro 3D 1.0'
          )}&filename=annotations.zip&location=local`,
          headers: { ...baseHeaders, 'Upload-Start': 'true', 'Upload-Finish': 'true' },
        },
        {
          url: `/api/tasks/${tid}/annotations?format=${encodeURIComponent(
            'Datumaro 3D 1.0'
          )}&filename=annotations.zip`,
          headers: baseHeaders,
        },
      ];

      for (const attempt of endpoints) {
        try {
          const res = await fetch(attempt.url, {
            method: 'POST',
            credentials: 'include',
            headers: attempt.headers,
            body: buildAnnForm(),
          });
          if (res.ok) {
            const body = await res.json().catch(() => null);
            if (body?.rq_id) {
              await pollRequest(body.rq_id);
            }
            return { method: 'datumaro_zip' };
          }
          if (res.status === 401 || res.status === 403) {
            const errTxt = await res.text().catch(() => '');
            throw new Error(errTxt || `HTTP ${res.status}`);
          }
        } catch (uploadErr) {
          if (uploadErr && (uploadErr.status === 401 || uploadErr.status === 403)) {
            throw uploadErr;
          }
        }
      }

      // Fallback: Direct JSON PATCH on Job annotations (instant, works across all CVAT 2.x)
      if (!jid) {
        const jobsRes = await apiJson(`/api/jobs?task_id=${tid}`);
        jid = jobsRes.data?.results?.[0]?.id ?? null;
      }
      if (!jid) {
        throw new Error('Không tìm thấy Job ID trong Task CVAT để nạp nhãn trực tiếp.');
      }

      const labelsRes = await apiJson(`/api/labels?task_id=${tid}&page_size=200`);
      const existingLabels = labelsRes.data?.results || [];
      const labelMap = new Map(existingLabels.map((l) => [l.name.toLowerCase(), l.id]));

      const parsedDatumaro = JSON.parse(datumaroDefaultJson);
      const catNames = (parsedDatumaro.categories?.label?.labels || []).map((l) => l.name);

      const shapes = [];
      for (const item of parsedDatumaro.items || []) {
        const attrFrame = Number(item.attr?.frame);
        const idFrame = Number(item.id);
        const frameNum = Number.isFinite(attrFrame)
          ? attrFrame
          : Number.isFinite(idFrame)
            ? idFrame
            : 0;
        if (maxFrames && frameNum >= maxFrames) continue;

        for (const ann of item.annotations || []) {
          if (ann.type !== 'cuboid_3d') continue;
          const labelName = catNames[ann.label_id] || 'other';
          const resolvedLabelId =
            labelMap.get(labelName.toLowerCase()) ?? existingLabels[0]?.id;
          if (!resolvedLabelId) continue;

          const [px, py, pz] = ann.position || [0, 0, 0];
          const [rx, ry, rz] = ann.rotation || [0, 0, 0];
          const [sx, sy, sz] = ann.scale || [1, 1, 1];
          shapes.push({
            type: 'cuboid',
            occluded: false,
            outside: false,
            z_order: 0,
            rotation: 0,
            points: [px, py, pz, rx, ry, rz, sx, sy, sz, 0, 0, 0, 0, 0, 0, 0],
            frame: frameNum,
            label_id: resolvedLabelId,
            group: 0,
            source: 'manual',
            attributes: [],
          });
        }
      }

      if (shapes.length === 0) {
        throw new Error('Không có cuboid 3D nào để nạp.');
      }

      // Send shapes in chunks of 400 so huge 40-frame scenes save reliably
      const CHUNK_SHAPES = 400;
      for (let i = 0; i < shapes.length; i += CHUNK_SHAPES) {
        const slice = shapes.slice(i, i + CHUNK_SHAPES);
        await apiJson(`/api/jobs/${jid}/annotations?action=create`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            version: 0,
            tags: [],
            tracks: [],
            shapes: slice,
          }),
        });
      }

      return { method: 'job_patch_json', count: shapes.length };
    }

    // Case A: Push straight into existing Task / Job URL
    if (mode === 'existing') {
      if (!taskId) {
        throw new Error(
          'Link chưa chứa /tasks/{id} hoặc /jobs/{id}. Hãy mở một Task/Job CVAT hoặc chọn chế độ "Tạo Task mới".'
        );
      }

      // Ensure missing labels exist on the target Task
      const labelsRes = await apiJson(`/api/labels?task_id=${taskId}&page_size=200`);
      const existingSet = new Set(
        (labelsRes.data?.results || []).map((l) => String(l.name).toLowerCase())
      );
      const missing = parsedLabels.filter(
        (l) => !existingSet.has(String(l.name).toLowerCase())
      );
      if (missing.length > 0) {
        let postOk = true;
        for (const lbl of missing) {
          try {
            await apiJson('/api/labels', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                name: lbl.name,
                task_id: taskId,
                type: 'any',
                attributes: [],
              }),
            });
          } catch {
            postOk = false;
          }
        }
        if (!postOk) {
          await apiJson(`/api/tasks/${taskId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              labels: missing.map((lbl) => ({
                name: lbl.name,
                type: 'any',
                attributes: [],
              })),
            }),
          }).catch(() => {});
        }
      }

      const existingTaskInfo = await apiJson(`/api/tasks/${taskId}`).catch(() => null);
      const uploadResult = await uploadDatumaroAnnotations(
        taskId,
        jobId,
        existingTaskInfo?.data?.size || undefined
      );
      const navigateUrl = jobId
        ? `${window.location.origin}/tasks/${taskId}/jobs/${jobId}`
        : `${window.location.origin}/tasks/${taskId}`;

      return {
        ok: true,
        createdNewTask: false,
        taskId,
        jobId,
        uploadMethod: uploadResult.method,
        navigateUrl,
        message: `Đã nạp trực tiếp nhãn 3D vào ${jobId ? `Job #${jobId}` : `Task #${taskId}`} trên CVAT!`,
      };
    }

    // Case B: Create a brand-new CVAT 3D Task directly
    if (!mediaBytes) {
      throw new Error(
        'Chế độ "Tạo Task 3D mới" cần có tệp .PCD đi kèm. Hãy chọn file nuScenes ZIP hoặc chuyển đổi trên Web N1-03B có thư mục samples/LIDAR_TOP.'
      );
    }

    const orgSlug =
      parsedUrl.searchParams.get('org') ||
      new URLSearchParams(window.location.search).get('org') ||
      '';
    const createTaskEndpoint = orgSlug
      ? `/api/tasks?org=${encodeURIComponent(orgSlug)}`
      : '/api/tasks';

    const taskName = `N1-03B_${sceneName || 'scene'}_${new Date().toISOString().slice(11, 19).replace(/:/g, '')}`;
    const createdTask = await apiJson(createTaskEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: taskName,
        labels: parsedLabels,
        source_storage: { location: 'local', cloud_storage_id: null },
        target_storage: { location: 'local', cloud_storage_id: null },
      }),
    });
    const newTaskId = createdTask.data?.id;
    if (!newTaskId) {
      throw new Error('Không tạo được Task mới trên CVAT.');
    }

    try {
      const dataEndpoint = `/api/tasks/${newTaskId}/data`;

      const buildDataForm = () => {
        const fd = new FormData();
        fd.append('image_quality', '70');
        fd.append('use_zip_chunks', 'false');
        fd.append('use_cache', 'true');
        fd.append('sorting_method', 'lexicographical');
        fd.append(
          'client_files[0]',
          new File([mediaBytes], 'cvat_pointclouds.zip', { type: 'application/zip' })
        );
        return fd;
      };

      // Attempt 1: Single-request multipart with Upload-Start + Upload-Finish
      let dataRes = await fetch(dataEndpoint, {
        method: 'POST',
        credentials: 'include',
        headers: {
          ...baseHeaders,
          'Upload-Start': 'true',
          'Upload-Finish': 'true',
        },
        body: buildDataForm(),
      });

      // Attempt 2: Standard CVAT 2.x 3-step TUS Resumable Upload if server rejects single-shot
      if (!dataRes.ok) {
        const startRes = await fetch(dataEndpoint, {
          method: 'POST',
          credentials: 'include',
          headers: {
            ...baseHeaders,
            'Upload-Start': 'true',
          },
        });
        if (!startRes.ok) {
          const txt = await startRes.text().catch(() => '');
          throw new Error(`Lỗi khởi tạo upload .pcd vào Task #${newTaskId}: ${txt || startRes.status}`);
        }

        const fileNameB64 = btoa('cvat_pointclouds.zip');
        const fileTypeB64 = btoa('application/zip');
        const tusCreate = await fetch(dataEndpoint, {
          method: 'POST',
          credentials: 'include',
          headers: {
            ...baseHeaders,
            'Tus-Resumable': '1.0.0',
            'Upload-Length': String(mediaBytes.byteLength),
            'Upload-Metadata': `filename ${fileNameB64},filetype ${fileTypeB64}`,
          },
        });
        if (!tusCreate.ok) {
          const txt = await tusCreate.text().catch(() => '');
          throw new Error(`Lỗi TUS create Task #${newTaskId}: ${txt || tusCreate.status}`);
        }

        const rawLoc = tusCreate.headers.get('Location') || dataEndpoint;
        const tusLocation = new URL(rawLoc, window.location.origin).href;

        const CHUNK_BYTES = 8 * 1024 * 1024;
        let offset = 0;
        while (offset < mediaBytes.byteLength) {
          const end = Math.min(offset + CHUNK_BYTES, mediaBytes.byteLength);
          const chunk = mediaBytes.subarray(offset, end);
          const patchRes = await fetch(tusLocation, {
            method: 'PATCH',
            credentials: 'include',
            headers: {
              ...baseHeaders,
              'Tus-Resumable': '1.0.0',
              'Upload-Offset': String(offset),
              'Content-Type': 'application/offset+octet-stream',
            },
            body: chunk,
          });
          if (!patchRes.ok) {
            const txt = await patchRes.text().catch(() => '');
            throw new Error(`Lỗi TUS PATCH (${offset}/${mediaBytes.byteLength}): ${txt || patchRes.status}`);
          }
          offset = end;
        }

        dataRes = await fetch(dataEndpoint, {
          method: 'POST',
          credentials: 'include',
          headers: {
            ...baseHeaders,
            'Upload-Finish': 'true',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            image_quality: 70,
            use_zip_chunks: false,
            use_cache: true,
            sorting_method: 'lexicographical',
            client_files: ['cvat_pointclouds.zip'],
          }),
        });
      }

      if (!dataRes.ok) {
        const txt = await dataRes.text().catch(() => '');
        throw new Error(`Lỗi nạp Point Cloud .pcd vào Task #${newTaskId}: ${txt || dataRes.status}`);
      }
      const dataJson = await dataRes.json().catch(() => null);
      if (dataJson?.rq_id) {
        await pollRequest(dataJson.rq_id, 240);
      }

      // Wait briefly & verify task now has initialized data/size & Job before navigating
      let verifiedTask = null;
      let firstJobId = null;
      for (let attempt = 0; attempt < 10; attempt++) {
        const taskCheck = await apiJson(`/api/tasks/${newTaskId}`).catch(() => null);
        const jobsCheck = await apiJson(`/api/jobs?task_id=${newTaskId}`).catch(() => null);
        const jid = jobsCheck?.data?.results?.[0]?.id ?? null;
        if (taskCheck?.data?.size > 0 && jid) {
          verifiedTask = taskCheck.data;
          firstJobId = jid;
          break;
        }
        await new Promise((r) => setTimeout(r, 800));
      }

      if (!verifiedTask || !verifiedTask.size) {
        throw new Error(`CVAT chưa khởi tạo xong dữ liệu khung hình cho Task #${newTaskId}.`);
      }

      await uploadDatumaroAnnotations(newTaskId, firstJobId, verifiedTask.size);

      // Brief settle + verify job is queryable so 3D workspace renders annotations immediately without F5
      await apiJson(`/api/jobs/${firstJobId}/annotations`).catch(() => null);

      const jobPath = firstJobId
        ? `/tasks/${newTaskId}/jobs/${firstJobId}`
        : `/tasks/${newTaskId}`;
      const navigateUrl = orgSlug
        ? `${window.location.origin}${jobPath}?org=${encodeURIComponent(orgSlug)}`
        : `${window.location.origin}${jobPath}`;

      return {
        ok: true,
        createdNewTask: true,
        taskId: newTaskId,
        jobId: firstJobId,
        navigateUrl,
        message: `Đã tự tạo Task 3D #${newTaskId} với ${verifiedTask.size} frame và nhãn 3D.`,
      };
    } catch (createErr) {
      await fetch(`/api/tasks/${newTaskId}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: baseHeaders,
      }).catch(() => {});
      throw createErr;
    }
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err || 'Lỗi thực thi trên tab CVAT.'),
    };
  }
}

async function pullStudioPackageFromTab(tabId) {
  const metaResults = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    world: 'MAIN',
    func: () => {
      const pkg = window.__n103bLatestPackage;
      if (!pkg || typeof pkg !== 'object' || !pkg.sceneName) return null;
      const cvatLen =
        pkg.cvatMediaZipBytes instanceof Uint8Array
          ? pkg.cvatMediaZipBytes.byteLength
          : typeof pkg.cvatMediaZipBase64 === 'string'
            ? pkg.cvatMediaZipBase64.length
            : 0;
      const batLen =
        pkg.threeDBatZipBytes instanceof Uint8Array
          ? pkg.threeDBatZipBytes.byteLength
          : typeof pkg.threeDBatZipBase64 === 'string'
            ? pkg.threeDBatZipBase64.length
            : 0;

      const meta = { ...pkg };
      delete meta.cvatMediaZipBytes;
      delete meta.threeDBatZipBytes;
      if (cvatLen > 12 * 1024 * 1024) delete meta.cvatMediaZipBase64;
      if (batLen > 12 * 1024 * 1024) delete meta.threeDBatZipBase64;

      return {
        frameHref: window.location.href,
        meta,
        cvatIsBytes: pkg.cvatMediaZipBytes instanceof Uint8Array,
        cvatLen,
        batIsBytes: pkg.threeDBatZipBytes instanceof Uint8Array,
        batLen,
      };
    },
  });

  const hit = (metaResults || []).find((r) => r?.result?.meta?.sceneName);
  if (!hit) return null;

  const { frameHref, meta, cvatIsBytes, cvatLen, batIsBytes, batLen } = hit.result;
  const bundle = { ...meta };

  const pullFieldChunks = async (fieldName, totalLen, isBytes) => {
    const SLICE = 6 * 1024 * 1024;
    if (isBytes) {
      const parts = [];
      for (let off = 0; off < totalLen; off += SLICE) {
        const res = await chrome.scripting.executeScript({
          target: { tabId, frameIds: [hit.frameId] },
          world: 'MAIN',
          func: (f, s, e) => {
            const u8 = window.__n103bLatestPackage?.[f];
            if (!(u8 instanceof Uint8Array)) return '';
            const sub = u8.subarray(s, e);
            let bin = '';
            const step = 0x8000;
            for (let i = 0; i < sub.length; i += step) {
              bin += String.fromCharCode(...sub.subarray(i, i + step));
            }
            return btoa(bin);
          },
          args: [fieldName, off, Math.min(off + SLICE, totalLen)],
        });
        if (res?.[0]?.result) parts.push(base64ToUint8(res[0].result));
      }
      return concatUint8Chunks(parts);
    }

    let fullB64 = '';
    for (let off = 0; off < totalLen; off += SLICE) {
      const res = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [hit.frameId] },
        world: 'MAIN',
        func: (f, s, e) => {
          const str = window.__n103bLatestPackage?.[f];
          return typeof str === 'string' ? str.slice(s, e) : '';
        },
        args: [fieldName, off, Math.min(off + SLICE, totalLen)],
      });
      if (res?.[0]?.result) fullB64 += res[0].result;
    }
    return base64ToUint8(fullB64);
  };

  if (cvatLen > 12 * 1024 * 1024) {
    bundle.cvatMediaZipBytes = await pullFieldChunks('cvatMediaZipBytes', cvatLen, cvatIsBytes);
  } else if (cvatIsBytes && cvatLen > 0) {
    bundle.cvatMediaZipBytes = await pullFieldChunks('cvatMediaZipBytes', cvatLen, true);
  }

  if (batLen > 12 * 1024 * 1024) {
    bundle.threeDBatZipBytes = await pullFieldChunks('threeDBatZipBytes', batLen, batIsBytes);
  } else if (batIsBytes && batLen > 0) {
    bundle.threeDBatZipBytes = await pullFieldChunks('threeDBatZipBytes', batLen, true);
  }

  return { bundle, frameHref };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;

  if (message.type === 'N1_03B_STORE_BUNDLE') {
    saveLatestBundle(message.payload)
      .then(() => {
        notifyBundleUpdated();
        sendResponse({ ok: true });
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'N1_03B_STORE_BUNDLE_START') {
    pendingTransfers.set(message.transferId, {
      meta: message.meta || {},
      chunks: new Map(),
    });
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'N1_03B_STORE_BUNDLE_CHUNK') {
    const t = pendingTransfers.get(message.transferId);
    if (t) {
      let arr = t.chunks.get(message.field);
      if (!arr) {
        arr = [];
        t.chunks.set(message.field, arr);
      }
      arr.push(message.chunk);
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'N1_03B_STORE_BUNDLE_COMMIT') {
    (async () => {
      const t = pendingTransfers.get(message.transferId);
      pendingTransfers.delete(message.transferId);
      if (!t) throw new Error('Không tìm thấy phiên đồng bộ dữ liệu.');

      const bundle = { ...t.meta };
      for (const [field, parts] of t.chunks.entries()) {
        if (field === 'cvatMediaZipBytes' || field === 'threeDBatZipBytes') {
          bundle[field] = concatUint8Chunks(parts.map((p) => base64ToUint8(p)));
        } else {
          bundle[field] = parts.join('');
        }
      }
      await saveLatestBundle(bundle);
      notifyBundleUpdated();
      sendResponse({ ok: true });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'N1_03B_GET_BUNDLE') {
    loadLatestBundle()
      .then((bundle) => sendResponse({ ok: true, bundle }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'N1_03B_CLEAR_BUNDLE') {
    clearLatestBundle()
      .then(() => {
        notifyBundleUpdated();
        sendResponse({ ok: true });
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'N1_03B_PULL_FROM_STUDIO_TABS') {
    (async () => {
      const tabs = await chrome.tabs.query({});
      for (const tab of tabs) {
        if (!tab.id || !tab.url || (!tab.url.startsWith('http://') && !tab.url.startsWith('https://'))) {
          continue;
        }
        try {
          const pulled = await pullStudioPackageFromTab(tab.id);
          if (pulled?.bundle) {
            await saveLatestBundle(pulled.bundle);
            notifyBundleUpdated();
            sendResponse({ ok: true, bundle: pulled.bundle, tabUrl: tab.url });
            return;
          }
        } catch {
          // Tab might disallow scripting
        }

        try {
          const reply = await chrome.tabs.sendMessage(tab.id, {
            type: 'N1_03B_CHECK_STUDIO_TAB',
          });
          if (reply?.isStudio && reply.ok) {
            const saved = await loadLatestBundle();
            sendResponse({ ok: true, bundle: saved, tabUrl: tab.url });
            return;
          }
        } catch {
          // Tab has no content script or not Studio
        }
      }
      const cached = await loadLatestBundle();
      sendResponse({ ok: true, bundle: cached });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'N1_03B_INJECT_TO_TARGET') {
    (async () => {
      const { targetUrl, targetKind, cvatMode } = message;
      setProgress('Đang đọc gói dữ liệu từ Extension...', 10);
      const bundle = await loadLatestBundle();
      if (!bundle) {
        throw new Error(
          'Chưa có dữ liệu chuyển đổi nào. Hãy mở tab Web N1-03B hoặc chọn tệp .JSON / .ZIP trước.'
        );
      }

      setProgress('Đang kết nối tới tab trang đích...', 22);
      const tab = await findOrOpenTargetTab(targetUrl);
      if (!tab?.id) {
        throw new Error('Không mở được tab trang đích.');
      }

      if (targetKind === '3dbat') {
        if (!bundle.openlabelJson) {
          throw new Error(
            'Gói dữ liệu hiện tại chưa có nhãn 3D-BAT OpenLABEL. Hãy chọn định dạng đích là 3D-BAT ở Web N1-03B.'
          );
        }
        const batBytes = resolveBundleMediaBytes(bundle, '3dbat');
        const stagingKey = batBytes?.length ? `__n103bBatMedia_${crypto.randomUUID()}` : null;
        const filesToInject = [
          {
            name: `${bundle.sceneName || 'scene'}_openlabel.json`,
            text: bundle.openlabelJson,
            mimeType: 'application/json',
          },
        ];
        if (stagingKey) {
          filesToInject.push({
            name: `3dbat_${bundle.sceneName || 'scene'}.zip`,
            stagingKey,
            mimeType: 'application/zip',
          });
        }
        let res;
        try {
          if (stagingKey) await stageMediaBytesInTab(tab.id, batBytes, stagingKey, '3D-BAT');
          setProgress('Đang tiêm OpenLABEL JSON + .PCD vào 3D-BAT...', 78);
          const injection = {
            type: 'N1_03B_INJECT_FILES_TO_PAGE',
            sceneName: bundle.sceneName,
            openlabelJson: bundle.openlabelJson,
            files: filesToInject,
          };
          res = stagingKey
            ? await chrome.tabs.sendMessage(tab.id, injection, { frameId: 0 })
            : await chrome.tabs.sendMessage(tab.id, injection);
        } finally {
          if (stagingKey) {
            await chrome.scripting.executeScript({
              target: { tabId: tab.id },
              func: (key) => { delete window[key]; },
              args: [stagingKey],
            }).catch(() => {});
          }
        }
        if (!res?.ok) {
          throw new Error(res?.error || 'Không thể tiêm tệp vào trang 3D-BAT.');
        }
        setProgress('Hoàn tất nạp vào 3D-BAT!', 100);
        sendResponse({
          ok: true,
          message: `Đã nạp trực tiếp dữ liệu 3D-BAT (${res.fileCount} tệp, ${res.injectedInputs} vùng nhập liệu) vào trang đang mở!`,
        });
        return;
      }

      // CVAT 3D target
      if (!bundle.cvatDatumaroDefaultJson || !bundle.cvatLabelsRawJson) {
        throw new Error(
          'Gói dữ liệu hiện tại chưa có định dạng CVAT 3D. Hãy chuyển đổi sang "CVAT 3D (Datumaro)" trên Web N1-03B hoặc nạp file nuScenes ZIP.'
        );
      }

      setProgress('Đang đóng gói nhãn Datumaro 3D...', 38);
      const zipBytes = buildStoreZipBytes([
        {
          name: 'annotations/default.json',
          data: bundle.cvatDatumaroDefaultJson,
        },
      ]);
      const annotationsZipBase64 = uint8ToBase64(zipBytes);

      const mediaBytes = resolveBundleMediaBytes(bundle, 'cvat');
      await stageMediaBytesInTab(tab.id, mediaBytes);

      setProgress('Đang gửi dữ liệu & khởi tạo CVAT 3D Task (chờ xử lý toàn bộ frame)...', 78);
      const execResults = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: cvatPageInjector,
        args: [
          {
            targetUrl,
            mode: cvatMode === 'existing' ? 'existing' : 'new_task',
            sceneName: bundle.sceneName || 'scene',
            labelsRawJson: bundle.cvatLabelsRawJson,
            datumaroDefaultJson: bundle.cvatDatumaroDefaultJson,
            annotationsZipBase64,
          },
        ],
      });

      const outcome = execResults?.[0]?.result;
      if (!outcome?.ok) {
        throw new Error(outcome?.message || 'CVAT API không trả về kết quả thành công.');
      }

      if (outcome.navigateUrl) {
        setProgress('Đang tự động mở giao diện CVAT 3D vừa nạp...', 95);
        const currentNoHash = (tab.url || '').split('#')[0];
        const targetNoHash = outcome.navigateUrl.split('#')[0];
        if (currentNoHash === targetNoHash) {
          await chrome.tabs.reload(tab.id, { bypassCache: true });
        } else {
          await chrome.tabs.update(tab.id, { url: outcome.navigateUrl, active: true });
        }
      }

      setProgress(outcome.message || 'Đã nạp thành công vào CVAT 3D!', 100);
      sendResponse(outcome);
    })().catch((err) => {
      setProgress(`Lỗi: ${err.message}`, 0);
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi không xác định khi nạp.',
      });
    });
    return true;
  }

  return false;
});
