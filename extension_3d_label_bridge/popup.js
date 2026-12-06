import { loadLatestBundle, saveLatestBundle } from './idbStore.js';
import {
  buildExtensionBundleFromKittiSequence,
  buildExtensionBundleFromNuScenesScene,
  indexKittiTrackingZip,
  indexNuScenesZipForExtension,
} from './nuscenesDirect.js';
import { extractZip64EntryBytes, indexZip64File } from './zipReader.js';
import { buildStoreZipBytes } from './zipStore.js';

const bundleBox = document.getElementById('bundle-box');
const nuscenesControls = document.getElementById('nuscenes-controls');
const extSceneSelect = document.getElementById('ext-scene-select');
const targetUrlInput = document.getElementById('target-url');
const targetKindSelect = document.getElementById('target-kind');
const cvatModeWrap = document.getElementById('cvat-mode-wrap');
const cvatModeSelect = document.getElementById('cvat-mode');
const btnCurrentTab = document.getElementById('btn-current-tab');
const btnRefreshSync = document.getElementById('btn-refresh-sync');
const btnInject = document.getElementById('btn-inject');
const manualFileInput = document.getElementById('manual-file-input');
const statusBox = document.getElementById('status-box');

let activeRawZip = null;
let userPinnedUrl = false;

function showStatus(text, kind = 'info') {
  statusBox.textContent = text;
  statusBox.className = `status ${kind}`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function uint8ToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function renderBundle(bundle) {
  if (!bundle) {
    bundleBox.className = 'bundle-empty';
    bundleBox.textContent =
      'Chưa có dữ liệu. Hãy chuyển đổi trên tab Web N1-03B hoặc chọn tệp .JSON/.ZIP trực tiếp.';
    return;
  }

  const fmtLabel = bundle.targetFormat || 'Đã chuyển đổi';
  const hasCvatMedia = Boolean(bundle.cvatMediaZipBytes || bundle.cvatMediaZipBase64);
  const hasBatMedia = Boolean(bundle.threeDBatZipBytes || bundle.threeDBatZipBase64);
  const mediaText = hasCvatMedia
    ? bundle.sourceFormat === 'kitti_tracking'
      ? ' · Đã kèm .PCD và ảnh camera có trong ZIP'
      : ' · Đã kèm đủ .PCD + Ảnh 6-Cam'
    : hasBatMedia
      ? ' · Đã kèm gói 3D-BAT ZIP'
      : ' · Chỉ tệp nhãn JSON';

  bundleBox.className = 'bundle-ready';
  bundleBox.innerHTML = `
    <div><strong>Sẵn sàng:</strong> ${escapeHtml(bundle.sceneName || 'scene')} → <strong>${escapeHtml(fmtLabel)}</strong></div>
    <div class="bundle-meta">${bundle.frameCount || 0} frame · ${bundle.cuboidCount || 0} cuboid${escapeHtml(mediaText)}</div>
  `;

  if (bundle.targetFormat === '3dbat_openlabel') {
    targetKindSelect.value = '3dbat';
  } else if (bundle.targetFormat === 'cvat_datumaro' && !(bundle.sourceFormat === 'kitti_tracking' && hasBatMedia)) {
    targetKindSelect.value = 'cvat';
  }
  syncModeVisibility();
}

function syncModeVisibility() {
  cvatModeWrap.style.display = targetKindSelect.value === 'cvat' ? 'block' : 'none';
}

function isTargetPlatformUrl(url) {
  const lower = (url || '').toLowerCase();
  return (
    lower.includes('app.cvat.ai') ||
    lower.includes(':8080') ||
    lower.includes('/tasks') ||
    lower.includes('/jobs') ||
    lower.includes('cvat') ||
    lower.includes('3dbat') ||
    lower.includes(':3001')
  );
}

function isStudioTab(tab) {
  const url = (tab?.url || '').toLowerCase();
  const title = (tab?.title || '').toLowerCase();
  return (
    title.includes('n1-03b') ||
    url.includes('ais-dev-') ||
    url.includes('ais-pre-')
  );
}

function detectTargetFromUrl(url) {
  const lower = (url || '').toLowerCase();
  if (lower.includes('3dbat') || lower.includes(':3001')) {
    targetKindSelect.value = '3dbat';
  } else if (lower.includes('cvat') || lower.includes(':8080') || lower.includes('/tasks') || lower.includes('/jobs')) {
    targetKindSelect.value = 'cvat';
  }
  syncModeVisibility();
}

async function detectTargetTabCandidate(preferActiveTabFirst = true) {
  const selfUrl = chrome.runtime.getURL('');
  const allTabs = await chrome.tabs.query({});
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });

  const isWebTab = (t) =>
    t &&
    t.url &&
    (t.url.startsWith('http://') || t.url.startsWith('https://')) &&
    !t.url.startsWith(selfUrl) &&
    !isStudioTab(t);

  // 1. If the currently active tab is CVAT or 3D-BAT, always pick it immediately
  if (isWebTab(activeTab) && isTargetPlatformUrl(activeTab.url)) {
    return activeTab;
  }

  // 2. Otherwise look for any open CVAT / 3D-BAT tab (prioritizing currentWindow & most recently used)
  const platformTabs = allTabs
    .filter((t) => isWebTab(t) && isTargetPlatformUrl(t.url))
    .sort((a, b) => {
      if (a.windowId === activeTab?.windowId && b.windowId !== activeTab?.windowId) return -1;
      if (b.windowId === activeTab?.windowId && a.windowId !== activeTab?.windowId) return 1;
      return (b.lastAccessed || 0) - (a.lastAccessed || 0);
    });

  if (platformTabs.length > 0) {
    return platformTabs[0];
  }

  // 3. Fall back to the active tab in the current window if user manually clicked "Lấy tab" on a custom URL
  if (preferActiveTabFirst && isWebTab(activeTab)) {
    return activeTab;
  }

  return null;
}

async function syncTargetUrlFromBrowser(forceNotify = false) {
  const candidate = await detectTargetTabCandidate(forceNotify);
  if (candidate?.url) {
    targetUrlInput.value = candidate.url;
    detectTargetFromUrl(candidate.url);
    await chrome.storage.local.set({
      n103b_last_target_url: candidate.url,
      n103b_last_kind: targetKindSelect.value,
    });
    if (forceNotify) {
      showStatus(`Đã lấy link tab đang mở: ${candidate.url}`, 'info');
    }
    return true;
  }
  if (forceNotify) {
    showStatus('Chưa tìm thấy tab CVAT hoặc 3D-BAT nào đang mở.', 'err');
  }
  return false;
}

function parseJsonIntoBundle(text, filename, baseBundle) {
  const json = JSON.parse(text);
  const next = { ...(baseBundle || {}) };

  if (json.openlabel) {
    next.sceneName = json.openlabel.metadata?.scene_id || filename.replace(/\.json$/i, '');
    next.targetFormat = '3dbat_openlabel';
    next.frameCount = Object.keys(json.openlabel.frames || {}).length;
    next.cuboidCount = Object.keys(json.openlabel.objects || {}).length;
    next.openlabelJson = text;
    return { kind: 'openlabel', bundle: next };
  }

  if (Array.isArray(json.items) && json.categories?.label?.labels) {
    const labelNames = json.categories.label.labels.map((l) => l.name);
    const labelsRaw = labelNames.map((name) => ({ name, type: 'any', attributes: [] }));
    next.sceneName = next.sceneName || filename.replace(/\.json$/i, '');
    next.targetFormat = 'cvat_datumaro';
    next.frameCount = json.items.length;
    next.cuboidCount = json.items.reduce((s, it) => s + (it.annotations?.length || 0), 0);
    next.cvatLabelsRawJson = JSON.stringify(labelsRaw);
    next.cvatDatumaroDefaultJson = text;
    return { kind: 'cvat_datumaro', bundle: next };
  }

  return null;
}

async function init() {
  syncModeVisibility();

  // Prioritize active CVAT/3D-BAT tab automatically before falling back to saved URL
  const autoPicked = await syncTargetUrlFromBrowser(false);
  if (!autoPicked) {
    const saved = await chrome.storage.local.get(['n103b_last_target_url', 'n103b_last_kind']);
    if (saved.n103b_last_target_url && isTargetPlatformUrl(saved.n103b_last_target_url)) {
      targetUrlInput.value = saved.n103b_last_target_url;
    }
    if (saved.n103b_last_kind) {
      targetKindSelect.value = saved.n103b_last_kind;
      syncModeVisibility();
    }
  }

  const cached = await loadLatestBundle();
  if (cached) renderBundle(cached);

  const resp = await chrome.runtime.sendMessage({ type: 'N1_03B_PULL_FROM_STUDIO_TABS' });
  if (resp?.ok) {
    renderBundle(resp.bundle);
  }
}

// Auto-update bundle & live injection status without ever requiring F5
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.n103b_bundle_updated_at) {
    loadLatestBundle().then((b) => renderBundle(b)).catch(() => {});
  }
  if (changes.n103b_inject_status?.newValue?.stage) {
    const st = changes.n103b_inject_status.newValue;
    const isErr = String(st.stage).startsWith('Lỗi:');
    showStatus(st.stage, isErr ? 'err' : st.percent >= 100 ? 'ok' : 'info');
  }
});

// Auto-follow active tab when user switches to/within a CVAT or 3D-BAT tab
if (chrome.tabs?.onActivated) {
  chrome.tabs.onActivated.addListener(async () => {
    if (userPinnedUrl) return;
    await syncTargetUrlFromBrowser(false);
  });
}
if (chrome.tabs?.onUpdated) {
  chrome.tabs.onUpdated.addListener(async (_tabId, changeInfo, tab) => {
    if (userPinnedUrl || !tab?.active) return;
    if (changeInfo.url || changeInfo.status === 'complete') {
      if (isTargetPlatformUrl(tab.url)) {
        targetUrlInput.value = tab.url;
        detectTargetFromUrl(tab.url);
      }
    }
  });
}

targetKindSelect.addEventListener('change', syncModeVisibility);
targetUrlInput.addEventListener('input', () => {
  userPinnedUrl = targetUrlInput.value.trim().length > 0;
  detectTargetFromUrl(targetUrlInput.value);
});

document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    const url = chip.getAttribute('data-url');
    const kind = chip.getAttribute('data-kind');
    userPinnedUrl = true;
    if (url) targetUrlInput.value = url;
    if (kind) targetKindSelect.value = kind;
    syncModeVisibility();
  });
});

btnCurrentTab.addEventListener('click', async () => {
  userPinnedUrl = false;
  await syncTargetUrlFromBrowser(true);
});

btnRefreshSync.addEventListener('click', async () => {
  showStatus('Đang quét tab Web N1-03B đang mở...', 'info');
  const resp = await chrome.runtime.sendMessage({ type: 'N1_03B_PULL_FROM_STUDIO_TABS' });
  if (resp?.ok && resp.bundle) {
    renderBundle(resp.bundle);
    showStatus('Đã đồng bộ toàn bộ dữ liệu mới nhất từ Web N1-03B!', 'ok');
  } else {
    showStatus('Chưa thấy dữ liệu chuyển đổi mới trên các tab đang mở.', 'err');
  }
});

function setRawZipSelection(rawZip) {
  activeRawZip = rawZip;
  if (!nuscenesControls || !extSceneSelect) return;
  nuscenesControls.style.display = rawZip ? 'flex' : 'none';
  extSceneSelect.innerHTML = rawZip?.options.map(({ token, label }) =>
    `<option value="${escapeHtml(token)}">${escapeHtml(label)}</option>`
  ).join('') ?? '';
  const fieldLabel = nuscenesControls.querySelector('label');
  if (fieldLabel && rawZip) fieldLabel.textContent = rawZip.label;
}

async function rebuildActiveRawZip() {
  if (!activeRawZip) return;
  const { options, build } = activeRawZip;
  const selection = extSceneSelect.value;
  extSceneSelect.disabled = true;
  manualFileInput.disabled = true;
  try {
    const bundle = await build(options.find(({ token }) => token === selection) ?? options[0]);
    await saveLatestBundle(bundle);
    renderBundle(bundle);
    showStatus(
      `Đã chuyển đổi "${bundle.sceneName}" (${bundle.frameCount} frame, ${bundle.cuboidCount} cuboid). Bấm "Nạp trực tiếp vào trang web" để gửi.`,
      'ok'
    );
  } catch (err) {
    showStatus(err instanceof Error ? err.message : 'Lỗi chuyển đổi dữ liệu ZIP.', 'err');
  } finally {
    extSceneSelect.disabled = false;
    manualFileInput.disabled = false;
  }
}

if (extSceneSelect) {
  extSceneSelect.addEventListener('change', rebuildActiveRawZip);
}

if (manualFileInput) {
  manualFileInput.addEventListener('click', () => {
    manualFileInput.value = '';
  });
}

const NUSCENES_RAW_TABLE_SET = new Set([
  'scene.json',
  'sample.json',
  'sample_data.json',
  'sample_annotation.json',
  'ego_pose.json',
  'calibrated_sensor.json',
  'sensor.json',
  'category.json',
  'instance.json',
  'attribute.json',
  'visibility.json',
  'log.json',
  'map.json',
]);

manualFileInput.addEventListener('change', async (e) => {
  const fileList = Array.from(e.target.files || []);
  if (fileList.length === 0) return;

  manualFileInput.disabled = true;
  if (extSceneSelect) extSceneSelect.disabled = true;
  showStatus(`Đang đọc ${fileList.length} tệp đã chọn...`, 'info');
  try {
    let workingBundle = (await loadLatestBundle()) || {
      sceneName: 'manual_import',
      frameCount: 0,
      cuboidCount: 0,
    };
    const summaries = [];
    const warnings = [];
    const decoder = new TextDecoder('utf-8');
    let rawZipSelection = null;

    for (const file of fileList) {
      const lower = file.name.toLowerCase();

      if (lower.endsWith('.json')) {
        if (NUSCENES_RAW_TABLE_SET.has(lower)) {
          throw new Error(
            `Tệp "${file.name}" là bảng nuScenes gốc. Hãy chọn cả file .ZIP nuScenes hoặc chuyển đổi trên Web N1-03B.`
          );
        }
        if (file.size > 300 * 1024 * 1024) {
          throw new Error(
            `Tệp JSON "${file.name}" quá lớn (${(file.size / 1e6).toFixed(1)} MB).`
          );
        }
        const text = await file.text();
        const parsed = parseJsonIntoBundle(text, file.name, workingBundle);
        if (!parsed) {
          throw new Error(
            `Tệp "${file.name}" không đúng định dạng CVAT Datumaro 3D hoặc 3D-BAT OpenLABEL.`
          );
        }
        workingBundle = parsed.bundle;
        summaries.push(
          `nhãn ${parsed.kind === 'openlabel' ? '3D-BAT' : 'CVAT 3D'} (${file.name})`
        );
      } else if (lower.endsWith('.zip')) {
        const sizeLabel =
          file.size >= 1e9
            ? `${(file.size / 1e9).toFixed(2)} GB`
            : `${(file.size / 1e6).toFixed(1)} MB`;
        showStatus(`Đang đọc mục lục ZIP "${file.name}" (${sizeLabel})...`, 'info');

        const { entries, isZip64 } = await indexZip64File(file);

        let matchedAny = false;
        let hasNuScenesRaw = false;
        const candidateJsonEntries = [];
        const pcdEntries = [];
        const mediaEntries = [];

        for (const entry of entries) {
          const entryLower = entry.filename.toLowerCase();
          if (entryLower.startsWith('__macosx/')) continue;
          const base = entryLower.split('/').pop() || '';

          if (base === 'sample_annotation.json' || base === 'sample_data.json') {
            hasNuScenesRaw = true;
          }

          if (entryLower.endsWith('.pcd')) {
            pcdEntries.push(entry);
            mediaEntries.push(entry);
            continue;
          }
          if (
            entryLower.endsWith('.jpg') ||
            entryLower.endsWith('.jpeg') ||
            entryLower.endsWith('.png')
          ) {
            mediaEntries.push(entry);
            continue;
          }

          if (
            (entryLower === 'annotations/default.json' ||
              entryLower.endsWith('cvat_datumaro.json') ||
              entryLower.endsWith('3dbat_openlabel.json') ||
              (entryLower.endsWith('.json') &&
                !entryLower.endsWith('metadata.json') &&
                !NUSCENES_RAW_TABLE_SET.has(base))) &&
            entry.uncompressedSize <= 300 * 1024 * 1024
          ) {
            candidateJsonEntries.push(entry);
          }
        }

        for (let i = 0; i < candidateJsonEntries.length; i++) {
          const entry = candidateJsonEntries[i];
          showStatus(
            `Đang giải nén nhãn ${i + 1}/${candidateJsonEntries.length}: ${entry.filename}...`,
            'info'
          );
          const bytes = await extractZip64EntryBytes(file, entry, 300 * 1024 * 1024);
          try {
            const jsonText = decoder.decode(bytes);
            const parsed = parseJsonIntoBundle(jsonText, entry.filename, workingBundle);
            if (parsed) {
              workingBundle = parsed.bundle;
              matchedAny = true;
              summaries.push(
                `nhãn ${parsed.kind === 'openlabel' ? '3D-BAT' : 'CVAT 3D'} từ ${entry.filename}`
              );
            }
          } catch {
            // Skip non-annotation JSON files
          }
        }

        if (hasNuScenesRaw && !matchedAny) {
          showStatus(
            `Đang chuyển đổi trực tiếp nuScenes từ "${file.name}" (${isZip64 ? 'ZIP64 ' : ''}${sizeLabel})...`,
            'info'
          );
          const nuScenesIndex = await indexNuScenesZipForExtension(
            file,
            entries,
            extractZip64EntryBytes,
            (msg) => showStatus(msg, 'info')
          );

          rawZipSelection = {
            label: 'Scene nuScenes',
            options: nuScenesIndex.scenes.map((scene) => ({
              token: scene.token,
              label: `${scene.name} (${scene.nbr_samples} frame)`,
            })),
            build: (option) => buildExtensionBundleFromNuScenesScene(
              nuScenesIndex,
              option?.token,
              0,
              extractZip64EntryBytes,
              uint8ToBase64,
              showStatus
            ),
          };
          workingBundle = await rawZipSelection.build(rawZipSelection.options[0]);
          summaries.push(
            `nuScenes (${workingBundle.frameCount} frame của ${workingBundle.sceneName})`
          );
          break;
        }

        if (!matchedAny && pcdEntries.length === 0) {
          const sequences = indexKittiTrackingZip(entries);
          if (sequences.length > 0) {
            rawZipSelection = {
              label: 'Sequence KITTI Tracking',
              options: sequences.map((sequence) => ({
                token: sequence.token,
                label: `${sequence.name} (${sequence.lidar.size} frame)`,
                sequence,
              })),
              build: ({ sequence }) => buildExtensionBundleFromKittiSequence(
                file, sequence, extractZip64EntryBytes, showStatus
              ),
            };
            const firstComplete = rawZipSelection.options.findIndex(
              ({ sequence }) => sequence.calib && sequence.lidar.size > 0
            );
            if (firstComplete > 0) {
              rawZipSelection.options.unshift(...rawZipSelection.options.splice(firstComplete, 1));
            }
            workingBundle = await rawZipSelection.build(rawZipSelection.options[0]);
            summaries.push(
              `KITTI Tracking ${workingBundle.sceneName} (${workingBundle.frameCount} frame, ${workingBundle.cuboidCount} cuboid)`
            );
            break;
          }
        }

        if (pcdEntries.length > 0) {
          const isThreeDBatZip = entries.some((en) => {
            const k = en.filename.toLowerCase();
            return k.includes('/pointclouds/') || k.startsWith('input/');
          });

          const totalMediaBytes = mediaEntries.reduce(
            (sum, en) => sum + (en.uncompressedSize || 0),
            0
          );
          const MAX_EXT_MEDIA_BYTES = 500 * 1024 * 1024;

          if (totalMediaBytes <= MAX_EXT_MEDIA_BYTES) {
            const zipEntries = [];
            for (let i = 0; i < mediaEntries.length; i++) {
              const entry = mediaEntries[i];
              if (i === 0 || (i + 1) % 10 === 0 || i + 1 === mediaEntries.length) {
                showStatus(
                  `Đang trích xuất .PCD & ảnh (${i + 1}/${mediaEntries.length})...`,
                  'info'
                );
              }
              const bytes = await extractZip64EntryBytes(file, entry, MAX_EXT_MEDIA_BYTES);
              zipEntries.push({ name: entry.filename, data: bytes });
            }
            if (isThreeDBatZip) {
              for (const jsonEntry of candidateJsonEntries) {
                const jBytes = await extractZip64EntryBytes(file, jsonEntry, 50 * 1024 * 1024);
                zipEntries.push({ name: jsonEntry.filename, data: jBytes });
              }
            }
            const repackagedBytes = buildStoreZipBytes(zipEntries);
            if (isThreeDBatZip) {
              workingBundle.threeDBatZipBytes = repackagedBytes;
              delete workingBundle.threeDBatZipBase64;
              workingBundle.targetFormat = '3dbat_openlabel';
              summaries.push(`gói 3D-BAT (.pcd + ảnh) từ ${file.name}`);
            } else {
              workingBundle.cvatMediaZipBytes = repackagedBytes;
              delete workingBundle.cvatMediaZipBase64;
              if (!workingBundle.targetFormat) workingBundle.targetFormat = 'cvat_datumaro';
              summaries.push(`gói Point Cloud .pcd từ ${file.name}`);
            }
            matchedAny = true;
          } else {
            warnings.push(
              `.PCD + ảnh trong "${file.name}" nặng ${(totalMediaBytes / 1e6).toFixed(0)} MB (>500 MB).`
            );
          }
        }

        if (!matchedAny) {
          throw new Error(
            warnings[0] ||
              `Trong tệp ZIP "${file.name}" chưa thấy tệp nhãn CVAT Datumaro 3D, OpenLABEL hoặc .pcd.`
          );
        }
      }
    }

    workingBundle.syncedAt = new Date().toISOString();
    await saveLatestBundle(workingBundle);
    renderBundle(workingBundle);
    setRawZipSelection(rawZipSelection);
    const note = warnings.length > 0 ? ` (${warnings.join(' ')})` : '';
    showStatus(`Đã nạp trực tiếp từ tệp: ${summaries.join(' + ')}.${note}`, 'ok');
  } catch (err) {
    showStatus(err instanceof Error ? err.message : 'Lỗi đọc tệp tải lên.', 'err');
  } finally {
    manualFileInput.disabled = false;
    if (extSceneSelect) extSceneSelect.disabled = false;
  }
});

btnInject.addEventListener('click', async () => {
  let targetUrl = targetUrlInput.value.trim();
  if (!targetUrl) {
    await syncTargetUrlFromBrowser(false);
    targetUrl = targetUrlInput.value.trim();
  }
  if (!targetUrl) {
    showStatus('Vui lòng nhập link CVAT 3D hoặc 3D-BAT (hoặc bấm "Lấy tab CVAT").', 'err');
    return;
  }
  try {
    new URL(targetUrl);
  } catch {
    showStatus('Link không hợp lệ. Cần bắt đầu bằng https:// hoặc http://', 'err');
    return;
  }

  const targetKind = targetKindSelect.value;
  const cvatMode = cvatModeSelect.value;

  await chrome.storage.local.set({
    n103b_last_target_url: targetUrl,
    n103b_last_kind: targetKind,
  });

  btnInject.disabled = true;
  btnInject.textContent = 'Đang nạp trực tiếp toàn bộ scene...';
  showStatus('Đang kết nối và gửi toàn bộ scene tới trang web đích...', 'info');

  try {
    const resp = await chrome.runtime.sendMessage({
      type: 'N1_03B_INJECT_TO_TARGET',
      targetUrl,
      targetKind,
      cvatMode,
    });
    if (resp?.ok) {
      showStatus(resp.message || 'Nạp trực tiếp thành công!', 'ok');
    } else {
      showStatus(resp?.error || 'Không thể nạp trực tiếp vào trang đích.', 'err');
    }
  } catch (err) {
    showStatus(err instanceof Error ? err.message : 'Lỗi kết nối extension.', 'err');
  } finally {
    btnInject.disabled = false;
    btnInject.textContent = 'Nạp trực tiếp vào trang web';
  }
});

init().catch((err) => {
  showStatus(err instanceof Error ? err.message : 'Lỗi khởi tạo extension.', 'err');
});
