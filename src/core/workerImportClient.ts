import { hasNuScenesSplitTables, NuScenesSceneSummary } from '../core/nuscenesDirectoryLoader';
import { FormatId, KittiTrackingMedia, RoundTripReport } from '../core/types';
import {
  extractSingleZipEntryBytes,
  extractSingleZipEntryText,
  indexLargeZipFile,
  ZipIndexEntry,
} from '../core/zipStreamReader';
import type { ArchiveWorkerResponse, PcdFrameSpec } from '../workers/archiveWorker';

export interface WorkerImportResult {
  kind: 'single_payload' | 'nuscenes_multi_scene' | 'kitti_tracking_sequences';
  rawText: string;
  sidecarJson?: string;
  detectedFormat?: FormatId;
  summaryMessage: string;
  scenes?: NuScenesSceneSummary[];
  hasPcdSources: boolean;
  hasCameraSources: boolean;
  kittiTrackingMedia?: KittiTrackingMedia;
}

const LARGE_ZIP_MAIN_THREAD_BYTES = 150 * 1024 * 1024;
const MAX_SINGLE_TEXT_BYTES = 500 * 1024 * 1024;
const ANNOTATION_EXT_RE = /\.(json|txt)$/i;
const CAM_IMG_EXT_RE = /\.(jpg|jpeg|png)$/i;
const CAM_CHANNEL_RE = /(^|[\\/])cam_(front|front_left|front_right|back|back_left|back_right)([\\/]|_)/i;
const KITTI_LABEL_PATH = /^(.*\/)?label_02\/([^/]+)\.txt$/i;
const KITTI_CAMERA_PATH = /^(.*\/)?image_0?([0-3])\/([^/]+)\/(\d+)\.(png|jpe?g)$/i;
const KITTI_LIDAR_PATH = /^(.*\/)?velodyne\/([^/]+)\/(\d+)\.bin$/i;
const TRACKING_ARCHIVE_DIR = /(^|\/)data_tracking_(?:label_2|calib|image_[0-3]|velodyne)\//g;

interface KittiSequenceInput {
  media: KittiTrackingMedia;
  readLabels: () => Promise<string>;
  readCalibration?: () => Promise<string>;
}

let kittiSequences = new Map<string, KittiSequenceInput>();
let kittiImages = new Map<string, () => Promise<Blob>>();
let kittiLidar = new Map<string, () => Promise<Uint8Array>>();

function indexKittiTracking<T>(
  entries: T[],
  pathOf: (entry: T) => string,
  readText: (entry: T) => Promise<string>,
  readImage: (entry: T) => Promise<Blob>,
  readLidar: (entry: T) => Promise<Uint8Array>
): NuScenesSceneSummary[] {
  const byPath = new Map<string, T>();
  for (const entry of entries) {
    const path = normalizePathKey(pathOf(entry)).replace(TRACKING_ARCHIVE_DIR, '$1');
    if (!byPath.has(path)) byPath.set(path, entry);
  }
  const sequences = new Map<string, KittiSequenceInput>();
  const imageReaders = new Map<string, () => Promise<Blob>>();
  const lidarReaders = new Map<string, () => Promise<Uint8Array>>();
  const tokensBySequence = new Map<string, string>();
  const importId = nextRequestId++;

  const addSequence = (root: string, sequenceId: string, label?: T) => {
    const key = `${root}${sequenceId}`;
    const token = `kitti-tracking:${importId}:${key}`;
    const calib = byPath.get(`${root}calib/${sequenceId}.txt`);
    const sequence: KittiSequenceInput = {
      media: { sequenceId, camerasByFrame: {} },
      readLabels: () => label === undefined ? Promise.resolve('') : readText(label),
      readCalibration: calib === undefined ? undefined : () => readText(calib),
    };
    tokensBySequence.set(key, token);
    sequences.set(token, sequence);
    return sequence;
  };

  const getMediaSequence = (root: string, sequenceId: string) => {
    const token = tokensBySequence.get(`${root}${sequenceId}`);
    return token
      ? sequences.get(token)
      : /^\d{4}$/.test(sequenceId) ? addSequence(root, sequenceId) : undefined;
  };

  for (const [path, entry] of byPath) {
    const match = path.match(KITTI_LABEL_PATH);
    if (!match) continue;
    const [, root = '', sequenceId] = match;
    addSequence(root, sequenceId, entry);
  }

  for (const [path, entry] of byPath) {
    const match = path.match(KITTI_LIDAR_PATH);
    if (!match) continue;
    const [, root = '', sequenceId, frame] = match;
    const frameNumber = Number(frame);
    if (!Number.isSafeInteger(frameNumber)) continue;
    const sequence = getMediaSequence(root, sequenceId);
    if (!sequence) continue;
    const lidarByFrame = (sequence.media.lidarByFrame ??= {});
    if (lidarByFrame[frameNumber]) continue;
    const filename = `kitti-tracking:${importId}:${path}`;
    lidarByFrame[frameNumber] = filename;
    lidarReaders.set(filename, () => readLidar(entry));
  }

  for (const [path, entry] of byPath) {
    const match = path.match(KITTI_CAMERA_PATH);
    if (!match) continue;
    const [, root = '', channelId, sequenceId, frame] = match;
    const frameNumber = Number(frame);
    if (!Number.isSafeInteger(frameNumber)) continue;
    const sequence = getMediaSequence(root, sequenceId);
    if (!sequence) continue;
    const channel = `image_0${channelId}`;
    const frameCameras = (sequence.media.camerasByFrame[frameNumber] ??= []);
    if (frameCameras.some((camera) => camera.channel === channel)) continue;
    const filename = `kitti-tracking:${importId}:${path}`;
    frameCameras.push({ channel, filename });
    imageReaders.set(filename, () => readImage(entry));
  }
  if (!sequences.size) return [];

  kittiSequences = sequences;
  kittiImages = imageReaders;
  kittiLidar = lidarReaders;
  return [...sequences].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([token, { media }]) => ({
      token,
      name: media.sequenceId,
      nbrSamples: new Set([...Object.keys(media.camerasByFrame), ...Object.keys(media.lidarByFrame ?? {})]).size,
      description: '',
    }));
}

export async function selectKittiTrackingSequence(token: string): Promise<{
  rawText: string;
  media: KittiTrackingMedia;
}> {
  const sequence = kittiSequences.get(token);
  if (!sequence) throw new Error('Hãy nạp lại bộ dữ liệu KITTI Tracking để chọn sequence.');
  const [rawText, calibrationText] = await Promise.all([
    sequence.readLabels(),
    sequence.readCalibration?.(),
  ]);
  return { rawText, media: { ...sequence.media, calibrationText } };
}

async function importKittiTracking(scenes: NuScenesSceneSummary[]): Promise<WorkerImportResult> {
  const { rawText, media } = await selectKittiTrackingSequence(scenes[0].token);
  return {
    kind: 'kitti_tracking_sequences',
    rawText,
    detectedFormat: 'kitti_tracking',
    scenes,
    hasPcdSources: Object.keys(media.lidarByFrame ?? {}).length > 0,
    hasCameraSources: Object.keys(media.camerasByFrame).length > 0,
    summaryMessage: `Đã nạp KITTI Tracking (${scenes.length} sequence), đang xem ${media.sequenceId}${rawText.trim() ? '.' : ' (không có nhãn).'}`,
    kittiTrackingMedia: media,
  };
}

let sharedWorker: Worker | null = null;
let nextRequestId = 1;

// Keep >150MB / >4GB ZIP handles on the main thread so Chromium never revokes cloned File permissions inside a Web Worker.
let mainThreadZipFile: File | null = null;
const mainThreadZipPcdByPath = new Map<string, ZipIndexEntry>();
const mainThreadZipPcdByBase = new Map<string, ZipIndexEntry>();
const mainThreadZipImgByPath = new Map<string, ZipIndexEntry>();
const mainThreadZipImgByBase = new Map<string, ZipIndexEntry>();

function clearMainThreadZipCache() {
  mainThreadZipFile = null;
  mainThreadZipPcdByPath.clear();
  mainThreadZipPcdByBase.clear();
  mainThreadZipImgByPath.clear();
  mainThreadZipImgByBase.clear();
}

function normalizePathKey(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
}

function isRelevantAnnotationFilename(name: string): boolean {
  const base = name.split('/').pop() ?? '';
  if (!base || base.startsWith('.')) return false;
  return ANNOTATION_EXT_RE.test(base);
}

function isLidarBinFilename(name: string): boolean {
  const lower = name.toLowerCase();
  const base = lower.split('/').pop() ?? '';
  if (!base || base.startsWith('.')) return false;
  return lower.endsWith('.pcd.bin');
}

function isCameraImageFilename(name: string): boolean {
  const lower = name.toLowerCase();
  const base = lower.split('/').pop() ?? '';
  if (!base || base.startsWith('.')) return false;
  return CAM_IMG_EXT_RE.test(base) && CAM_CHANNEL_RE.test(lower);
}

function findZipEntry(
  sourcePath: string,
  byPath: Map<string, ZipIndexEntry>,
  byBase: Map<string, ZipIndexEntry>
): ZipIndexEntry | undefined {
  const norm = normalizePathKey(sourcePath);
  const direct = byPath.get(norm);
  if (direct) return direct;
  for (const [k, entry] of byPath) {
    if (k.endsWith(`/${norm}`) || k === norm) return entry;
  }
  const base = norm.split('/').pop() ?? '';
  return byBase.get(base);
}

function populateMainThreadZipMediaMaps(
  zipFile: File,
  pcdEntries: ZipIndexEntry[],
  imgEntries: ZipIndexEntry[]
) {
  clearMainThreadZipCache();
  if (pcdEntries.length > 0 || imgEntries.length > 0) {
    mainThreadZipFile = zipFile;
    for (const e of pcdEntries) {
      const norm = normalizePathKey(e.filename);
      mainThreadZipPcdByPath.set(norm, e);
      const base = norm.split('/').pop() ?? '';
      if (base) mainThreadZipPcdByBase.set(base, e);
    }
    for (const e of imgEntries) {
      const norm = normalizePathKey(e.filename);
      mainThreadZipImgByPath.set(norm, e);
      const base = norm.split('/').pop() ?? '';
      if (base) mainThreadZipImgByBase.set(base, e);
    }
  }
}

function getArchiveWorker(): Worker {
  if (!sharedWorker) {
    sharedWorker = new Worker(new URL('../workers/archiveWorker.ts', import.meta.url), {
      type: 'module',
    });
  }
  return sharedWorker;
}

function yieldToPaint(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => setTimeout(resolve, 0));
    } else {
      setTimeout(resolve, 16);
    }
  });
}

const RELEVANT_FOLDER_EXT_RE = /\.(json|txt|pcd\.bin|jpg|jpeg|png)$/i;

async function prepareFilesForWorker(
  files: FileList | File[],
  onProgress?: (msg: string, percent?: number) => void
): Promise<File[]> {
  // Snapshot live FileList synchronously before React disables/updates the <input>
  const snapshot = Array.from(files);
  await yieldToPaint();

  const total = snapshot.length;
  if (total <= 2000) {
    return snapshot;
  }

  const kept: File[] = [];
  const CHUNK = 4000;
  for (let i = 0; i < total; i++) {
    const f = snapshot[i];
    if (RELEVANT_FOLDER_EXT_RE.test(f.name)) {
      kept.push(f);
    }
    if ((i + 1) % CHUNK === 0) {
      const pct = 5 + Math.round(((i + 1) / total) * 7);
      onProgress?.(
        `Đang lọc danh sách tệp (${(i + 1).toLocaleString()}/${total.toLocaleString()})...`,
        pct
      );
      await yieldToPaint();
    }
  }
  onProgress?.(
    `Đang chuyển ${kept.length.toLocaleString()} tệp hợp lệ sang luồng xử lý nền...`,
    12
  );
  await yieldToPaint();
  return kept;
}

function runWorkerImportRequest(
  payload:
    | { type: 'IMPORT_FILES'; files: File[] }
    | {
        type: 'IMPORT_NUSCENES_TABLES';
        filesByName: Record<string, string>;
        summaryMessage: string;
        hasPcdSources: boolean;
        hasCameraSources: boolean;
      }
    | {
        type: 'IMPORT_SINGLE_TEXT';
        rawText: string;
        sidecarJson?: string;
        summaryMessage: string;
        hasPcdSources: boolean;
        hasCameraSources: boolean;
      },
  onProgress?: (msg: string, percent?: number) => void
): Promise<WorkerImportResult> {
  const requestId = nextRequestId++;
  const worker = getArchiveWorker();

  return new Promise((resolve, reject) => {
    const handleMessage = (e: MessageEvent<ArchiveWorkerResponse>) => {
      const msg = e.data;
      if (msg.requestId !== requestId) return;

      if (msg.type === 'PROGRESS') {
        onProgress?.(msg.message, msg.percent);
        return;
      }

      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);

      if (msg.type === 'ERROR') {
        reject(new Error(msg.message));
      } else if (msg.type === 'IMPORT_SUCCESS') {
        resolve({
          kind: msg.kind,
          rawText: msg.rawText,
          sidecarJson: msg.sidecarJson,
          detectedFormat: msg.detectedFormat,
          summaryMessage: msg.summaryMessage,
          scenes: msg.scenes,
          hasPcdSources: msg.hasPcdSources,
          hasCameraSources: msg.hasCameraSources,
        });
      }
    };

    const handleError = (err: ErrorEvent) => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      reject(new Error(err.message || 'Lỗi Web Worker khi đọc tệp.'));
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);
    worker.postMessage({ ...payload, requestId });
  });
}

export async function importFilesInWorker(
  files: FileList | File[],
  onProgress?: (msg: string, percent?: number) => void
): Promise<WorkerImportResult> {
  const fileArr = await prepareFilesForWorker(files, onProgress);
  if (fileArr.length > 1 && fileArr.every((file) => /\.zip$/i.test(file.name))) {
    const entries: { file: File; entry: ZipIndexEntry }[] = [];
    for (const file of fileArr) {
      onProgress?.(`Đang đọc mục lục ${file.name}...`, 20);
      const index = await indexLargeZipFile(file, { onlyExtensions: ['.txt', '.jpg', '.jpeg', '.png', '.bin'] });
      for (const entry of index.entries) entries.push({ file, entry });
    }
    const scenes = indexKittiTracking(
      entries, ({ entry }) => entry.filename,
      ({ file, entry }) => extractSingleZipEntryText(file, entry, MAX_SINGLE_TEXT_BYTES),
      ({ file, entry }) => readKittiZipImage(file, entry),
      ({ file, entry }) => extractSingleZipEntryBytes(file, entry, 100 * 1024 * 1024)
    );
    if (scenes.length) return importKittiTracking(scenes);
    throw new Error('Nạp nhiều ZIP cùng lúc cần dữ liệu KITTI Tracking có thư mục label_02 hoặc image_0*. Hãy nạp riêng từng ZIP nếu dùng định dạng khác.');
  }
  const zipFile = fileArr.length === 1 && /\.zip$/i.test(fileArr[0].name) ? fileArr[0] : undefined;
  if (!zipFile) {
    const scenes = indexKittiTracking(
      fileArr, (file) => file.webkitRelativePath || file.name,
      (file) => file.text(), async (file) => file,
      async (file) => new Uint8Array(await file.arrayBuffer())
    );
    if (scenes.length) return importKittiTracking(scenes);
  }

  // Huge ZIP / ZIP64 (>150 MB, including >4 GB): slice Central Directory & JSON tables on main thread
  if (zipFile) {
    onProgress?.(
      `Đang đọc mục lục ZIP ${(zipFile.size / 1e9).toFixed(2)} GB (chế độ streaming ZIP64)...`,
      12
    );
    await yieldToPaint();

    const index = await indexLargeZipFile(zipFile, {
      onlyExtensions: ['.json', '.txt', '.bin', '.jpg', '.jpeg', '.png'],
    });
    const kittiScenes = indexKittiTracking(
      index.entries,
      (entry) => entry.filename,
      (entry) => extractSingleZipEntryText(zipFile, entry, MAX_SINGLE_TEXT_BYTES),
      (entry) => readKittiZipImage(zipFile, entry),
      (entry) => extractSingleZipEntryBytes(zipFile, entry, 100 * 1024 * 1024)
    );
    if (kittiScenes.length) return importKittiTracking(kittiScenes);
    if (zipFile.size <= LARGE_ZIP_MAIN_THREAD_BYTES) {
      clearMainThreadZipCache();
      return runWorkerImportRequest({ type: 'IMPORT_FILES', files: fileArr }, onProgress);
    }

    onProgress?.(
      `Đã quét ${index.entries.length.toLocaleString()} mục trong ZIP, đang phân loại tệp...`,
      25
    );
    await yieldToPaint();

    const annotationEntries = index.entries.filter((e) =>
      isRelevantAnnotationFilename(e.filename)
    );
    const pcdEntries = index.entries.filter((e) => isLidarBinFilename(e.filename));
    const imgEntries = index.entries.filter((e) => isCameraImageFilename(e.filename));

    populateMainThreadZipMediaMaps(zipFile, pcdEntries, imgEntries);

    const skippedBinaryCount =
      index.skippedFileCount + (index.entries.length - annotationEntries.length);

    if (annotationEntries.length === 0) {
      throw new Error(
        `Đã đọc mục lục ZIP (${index.scannedFileCount} tệp, bỏ qua ${skippedBinaryCount} tệp nhị phân/ảnh), nhưng không tìm thấy tệp nhãn .json hoặc .txt.`
      );
    }

    const annotNames = annotationEntries.map((e) => e.filename);

    if (hasNuScenesSplitTables(annotNames)) {
      const targetNames = new Set([
        'scene.json',
        'sample.json',
        'sample_data.json',
        'ego_pose.json',
        'calibrated_sensor.json',
        'sensor.json',
        'category.json',
        'instance.json',
        'sample_annotation.json',
      ]);

      const selectedEntries: ZipIndexEntry[] = [];
      const seenBase = new Set<string>();
      for (const entry of annotationEntries) {
        const base = entry.filename.split('/').pop()?.toLowerCase() ?? '';
        if (targetNames.has(base) && !seenBase.has(base)) {
          seenBase.add(base);
          selectedEntries.push(entry);
        }
      }

      const filesByName: Record<string, string> = {};
      for (let i = 0; i < selectedEntries.length; i++) {
        const entry = selectedEntries[i];
        onProgress?.(
          `Đang giải nén bảng ${i + 1}/${selectedEntries.length}: ${entry.filename.split('/').pop()}...`,
          30 + Math.round(((i + 1) / Math.max(1, selectedEntries.length)) * 50)
        );
        await yieldToPaint();
        filesByName[entry.filename] = await extractSingleZipEntryText(
          zipFile,
          entry,
          MAX_SINGLE_TEXT_BYTES
        );
      }

      return runWorkerImportRequest(
        {
          type: 'IMPORT_NUSCENES_TABLES',
          filesByName,
          hasPcdSources: pcdEntries.length > 0,
          hasCameraSources: imgEntries.length > 0,
          summaryMessage: `Đã đọc ZIP ${(zipFile.size / 1e9).toFixed(2)} GB (${index.isZip64 ? 'ZIP64' : 'ZIP'}) · Nạp ${selectedEntries.length} bảng nuScenes${pcdEntries.length > 0 ? ` + ${pcdEntries.length} LiDAR` : ''}${imgEntries.length > 0 ? ` + ${imgEntries.length} ảnh 6-Cam` : ''}`,
        },
        onProgress
      );
    }

    const metaEntry = annotationEntries.find((e) =>
      e.filename.toLowerCase().endsWith('metadata.json')
    );
    const labelEntries = annotationEntries
      .filter((e) => e !== metaEntry)
      .sort((a, b) => b.uncompressedSize - a.uncompressedSize);
    const primaryEntry = labelEntries[0];
    if (!primaryEntry) {
      throw new Error('Không tìm thấy tệp nhãn chính bên trong gói ZIP.');
    }

    onProgress?.(`Đang giải nén ${primaryEntry.filename}...`, 55);
    await yieldToPaint();

    const rawText = await extractSingleZipEntryText(
      zipFile,
      primaryEntry,
      MAX_SINGLE_TEXT_BYTES
    );
    const sidecarJson = metaEntry
      ? await extractSingleZipEntryText(zipFile, metaEntry, MAX_SINGLE_TEXT_BYTES)
      : undefined;

    return runWorkerImportRequest(
      {
        type: 'IMPORT_SINGLE_TEXT',
        rawText,
        sidecarJson,
        hasPcdSources: pcdEntries.length > 0,
        hasCameraSources: imgEntries.length > 0,
        summaryMessage: `Đã trích xuất "${primaryEntry.filename}" từ ZIP ${(zipFile.size / 1e9).toFixed(2)} GB (bỏ qua ${skippedBinaryCount} tệp ảnh/point cloud).`,
      },
      onProgress
    );
  }

  clearMainThreadZipCache();
  return runWorkerImportRequest({ type: 'IMPORT_FILES', files: fileArr }, onProgress);
}

async function readKittiZipImage(file: File, entry: ZipIndexEntry): Promise<Blob> {
  const bytes = await extractSingleZipEntryBytes(file, entry, 50 * 1024 * 1024);
  return new Blob([new Uint8Array(bytes)], {
    type: /\.png$/i.test(entry.filename) ? 'image/png' : 'image/jpeg',
  });
}

async function hydrateMediaSpecs(
  specs: PcdFrameSpec[],
  onProgress?: (msg: string, percent?: number) => void
): Promise<{ specs: PcdFrameSpec[]; transferables: Transferable[] }> {
  const zipFile = mainThreadZipFile;
  const usesKittiLidar = specs.some((spec) => spec.sourceLidarPath?.startsWith('kitti-tracking:'));
  if (!zipFile && !usesKittiLidar) {
    return { specs, transferables: [] };
  }

  const enriched: PcdFrameSpec[] = [];
  const transferSet = new Set<ArrayBuffer>();

  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    const sourcePath = spec.sourceLidarPath;
    if (!sourcePath) {
      if (usesKittiLidar) throw new Error(`Thiếu LiDAR KITTI cho frame "${spec.pcdFilename}".`);
      enriched.push(spec);
      continue;
    }

    onProgress?.(
      `Đang đọc LiDAR và ảnh camera (${i + 1}/${specs.length})...`,
      Math.round(((i + 0.3) / Math.max(1, specs.length)) * 35)
    );
    await yieldToPaint();

    const isKitti = sourcePath.startsWith('kitti-tracking:');
    let binBytes: Uint8Array;
    if (isKitti) {
      const readLidar = kittiLidar.get(sourcePath);
      if (!readLidar) throw new Error('Không tìm thấy LiDAR KITTI đã nạp. Hãy chọn lại sequence KITTI.');
      binBytes = await readLidar();
    } else {
      const pcdEntry = findZipEntry(sourcePath, mainThreadZipPcdByPath, mainThreadZipPcdByBase);
      if (!zipFile || !pcdEntry) {
        throw new Error(`Không tìm thấy tệp "${sourcePath}" trong tệp ZIP đã nạp.`);
      }
      binBytes = await extractSingleZipEntryBytes(zipFile, pcdEntry, 100 * 1024 * 1024);
    }
    transferSet.add(binBytes.buffer as ArrayBuffer);

    const camList =
      spec.cameraSources && spec.cameraSources.length > 0
        ? spec.cameraSources
        : spec.sourceCameraPath
          ? [{ channel: 'CAM_FRONT', path: spec.sourceCameraPath }]
          : [];

    const cameraImages: { channel: string; ext: 'jpg' | 'png'; bytes: Uint8Array }[] = [];
    for (const cam of camList) {
      let bytes: Uint8Array;
      if (isKitti) {
        const readImage = kittiImages.get(cam.path);
        if (!readImage) throw new Error(`Không tìm thấy ảnh camera "${cam.channel}" cho frame "${spec.pcdFilename}".`);
        bytes = new Uint8Array(await (await readImage()).arrayBuffer());
      } else {
        const imgEntry = findZipEntry(cam.path, mainThreadZipImgByPath, mainThreadZipImgByBase);
        if (!zipFile || !imgEntry) continue;
        bytes = await extractSingleZipEntryBytes(zipFile, imgEntry, 50 * 1024 * 1024);
      }
      transferSet.add(bytes.buffer as ArrayBuffer);
      cameraImages.push({
        channel: cam.channel,
        ext: cam.path.toLowerCase().endsWith('.png') ? 'png' : 'jpg',
        bytes,
      });
    }

    enriched.push({
      ...spec,
      binBytes,
      cameraImages,
      ...(isKitti ? { pointStride: 4 as const } : {}),
    });
  }

  return { specs: enriched, transferables: Array.from(transferSet) };
}

export function selectNuScenesSceneInWorker(sceneToken: string): Promise<string> {
  const requestId = nextRequestId++;
  const worker = getArchiveWorker();

  return new Promise((resolve, reject) => {
    const handleMessage = (e: MessageEvent<ArchiveWorkerResponse>) => {
      const msg = e.data;
      if (msg.requestId !== requestId) return;
      if (msg.type === 'PROGRESS') return;

      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);

      if (msg.type === 'ERROR') {
        reject(new Error(msg.message));
      } else if (msg.type === 'SCENE_BUNDLE_SUCCESS') {
        resolve(msg.rawText);
      }
    };

    const handleError = (err: ErrorEvent) => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      reject(new Error(err.message || 'Lỗi Web Worker khi chọn scene.'));
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);
    worker.postMessage({ type: 'SELECT_NUSCENES_SCENE', requestId, sceneToken });
  });
}

export async function buildCvatPointCloudsZipInWorker(
  specs: PcdFrameSpec[],
  onProgress?: (msg: string, percent?: number) => void
): Promise<{ zipBlob: Blob; convertedCount: number; cameraCount: number }> {
  const { specs: finalSpecs, transferables } = await hydrateMediaSpecs(
    specs,
    onProgress
  );
  const requestId = nextRequestId++;
  const worker = getArchiveWorker();

  return new Promise((resolve, reject) => {
    const handleMessage = (e: MessageEvent<ArchiveWorkerResponse>) => {
      const msg = e.data;
      if (msg.requestId !== requestId) return;

      if (msg.type === 'PROGRESS') {
        onProgress?.(msg.message, msg.percent);
        return;
      }

      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);

      if (msg.type === 'ERROR') {
        reject(new Error(msg.message));
      } else if (msg.type === 'CVAT_POINTCLOUDS_SUCCESS') {
        resolve({
          zipBlob: new Blob([msg.zipBuffer], { type: 'application/zip' }),
          convertedCount: msg.convertedCount,
          cameraCount: msg.cameraCount,
        });
      }
    };

    const handleError = (err: ErrorEvent) => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      reject(new Error(err.message || 'Lỗi Web Worker khi đóng gói .pcd.'));
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);
    worker.postMessage(
      { type: 'BUILD_CVAT_POINTCLOUDS_ZIP', requestId, specs: finalSpecs },
      transferables
    );
  });
}

export async function build3dBatBundleZipInWorker(
  sceneName: string,
  openlabelJson: string,
  specs: PcdFrameSpec[],
  onProgress?: (msg: string, percent?: number) => void
): Promise<{ zipBlob: Blob; convertedCount: number; cameraCount: number }> {
  const { specs: finalSpecs, transferables } = await hydrateMediaSpecs(
    specs,
    onProgress
  );
  const requestId = nextRequestId++;
  const worker = getArchiveWorker();

  return new Promise((resolve, reject) => {
    const handleMessage = (e: MessageEvent<ArchiveWorkerResponse>) => {
      const msg = e.data;
      if (msg.requestId !== requestId) return;

      if (msg.type === 'PROGRESS') {
        onProgress?.(msg.message, msg.percent);
        return;
      }

      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);

      if (msg.type === 'ERROR') {
        reject(new Error(msg.message));
      } else if (msg.type === 'THREE_DBAT_BUNDLE_SUCCESS') {
        resolve({
          zipBlob: new Blob([msg.zipBuffer], { type: 'application/zip' }),
          convertedCount: msg.convertedCount,
          cameraCount: msg.cameraCount,
        });
      }
    };

    const handleError = (err: ErrorEvent) => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      reject(new Error(err.message || 'Lỗi Web Worker khi đóng gói 3D-BAT.'));
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);
    worker.postMessage(
      {
        type: 'BUILD_3DBAT_BUNDLE_ZIP',
        requestId,
        sceneName,
        openlabelJson,
        specs: finalSpecs,
      },
      transferables
    );
  });
}

export async function extractCameraImageInWorker(sourceCameraPath: string): Promise<string> {
  if (sourceCameraPath.startsWith('kitti-tracking:')) {
    const readImage = kittiImages.get(sourceCameraPath);
    if (!readImage) throw new Error('Không tìm thấy ảnh trong bộ KITTI Tracking đã nạp.');
    return URL.createObjectURL(await readImage());
  }
  if (mainThreadZipFile && mainThreadZipImgByPath.size > 0) {
    const entry = findZipEntry(
      sourceCameraPath,
      mainThreadZipImgByPath,
      mainThreadZipImgByBase
    );
    if (entry) {
      const imgBytes = await extractSingleZipEntryBytes(
        mainThreadZipFile,
        entry,
        50 * 1024 * 1024
      );
      const mimeType = sourceCameraPath.toLowerCase().endsWith('.png')
        ? 'image/png'
        : 'image/jpeg';
      const exactBytes = new Uint8Array(imgBytes.byteLength);
      exactBytes.set(imgBytes);
      return URL.createObjectURL(new Blob([exactBytes.buffer], { type: mimeType }));
    }
  }

  const requestId = nextRequestId++;
  const worker = getArchiveWorker();

  return new Promise((resolve, reject) => {
    const handleMessage = (e: MessageEvent<ArchiveWorkerResponse>) => {
      const msg = e.data;
      if (msg.requestId !== requestId) return;
      if (msg.type === 'PROGRESS') return;

      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);

      if (msg.type === 'ERROR') {
        reject(new Error(msg.message));
      } else if (msg.type === 'CAMERA_IMAGE_SUCCESS') {
        const blob = new Blob([msg.imageBuffer], { type: msg.mimeType });
        resolve(URL.createObjectURL(blob));
      }
    };

    const handleError = (err: ErrorEvent) => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      reject(new Error(err.message || 'Lỗi Web Worker khi đọc ảnh camera.'));
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);
    worker.postMessage({ type: 'EXTRACT_CAMERA_IMAGE', requestId, sourceCameraPath });
  });
}

export async function attachMediaSourcesInWorker(
  files: FileList | File[],
  onProgress?: (msg: string, percent?: number) => void
): Promise<{ pcdCount: number; cameraCount: number }> {
  const fileArr = await prepareFilesForWorker(files, onProgress);

  if (
    fileArr.length === 1 &&
    fileArr[0].name.toLowerCase().endsWith('.zip') &&
    fileArr[0].size > LARGE_ZIP_MAIN_THREAD_BYTES
  ) {
    const zipFile = fileArr[0];
    onProgress?.(
      `Đang lập chỉ mục .pcd.bin và ảnh trong ZIP (${(zipFile.size / 1e9).toFixed(2)} GB)...`,
      20
    );
    await yieldToPaint();
    const index = await indexLargeZipFile(zipFile, {
      onlyExtensions: ['.pcd.bin', '.jpg', '.jpeg', '.png'],
    });
    const pcdEntries = index.entries.filter((e) => isLidarBinFilename(e.filename));
    const imgEntries = index.entries.filter((e) => isCameraImageFilename(e.filename));
    populateMainThreadZipMediaMaps(zipFile, pcdEntries, imgEntries);
    const worker = getArchiveWorker();
    worker.postMessage({ type: 'CLEAR_ZIP_CACHE', requestId: nextRequestId++ });
    return { pcdCount: pcdEntries.length, cameraCount: imgEntries.length };
  }

  clearMainThreadZipCache();
  const requestId = nextRequestId++;
  const worker = getArchiveWorker();

  return new Promise((resolve, reject) => {
    const handleMessage = (e: MessageEvent<ArchiveWorkerResponse>) => {
      const msg = e.data;
      if (msg.requestId !== requestId) return;
      if (msg.type === 'PROGRESS') {
        onProgress?.(msg.message, msg.percent);
        return;
      }

      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);

      if (msg.type === 'ERROR') {
        reject(new Error(msg.message));
      } else if (msg.type === 'MEDIA_ATTACHED_SUCCESS') {
        resolve({ pcdCount: msg.pcdCount, cameraCount: msg.cameraCount });
      }
    };

    const handleError = (err: ErrorEvent) => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      reject(new Error(err.message || 'Lỗi Web Worker khi nạp thư mục LIDAR/Camera.'));
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);
    worker.postMessage({ type: 'ATTACH_MEDIA_SOURCES', requestId, files: fileArr });
  });
}

export function runRoundTripInWorker(
  rawInput: string,
  sourceFormat: FormatId,
  targetFormat: FormatId,
  options: {
    decimalPrecision: number;
    useMetadataForReverse: boolean;
    tamperMetadata: boolean;
  }
): Promise<RoundTripReport> {
  const requestId = nextRequestId++;
  const worker = getArchiveWorker();

  return new Promise((resolve, reject) => {
    const handleMessage = (e: MessageEvent<ArchiveWorkerResponse>) => {
      const msg = e.data;
      if (msg.requestId !== requestId) return;
      if (msg.type === 'PROGRESS') return;

      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);

      if (msg.type === 'ERROR') {
        reject(new Error(msg.message));
      } else if (msg.type === 'ROUNDTRIP_SUCCESS') {
        resolve(msg.report);
      }
    };

    const handleError = (err: ErrorEvent) => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      reject(new Error(err.message || 'Lỗi Web Worker khi kiểm chứng vòng lặp.'));
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);
    worker.postMessage({
      type: 'RUN_ROUNDTRIP',
      requestId,
      rawInput,
      sourceFormat,
      targetFormat,
      decimalPrecision: options.decimalPrecision,
      useMetadataForReverse: options.useMetadataForReverse,
      tamperMetadata: options.tamperMetadata,
    });
  });
}

