import JSZip from 'jszip';
import { runRoundTrip } from '../core/converter';
import {
  buildNuScenesSceneBundleFromIndex,
  hasNuScenesSplitTables,
  IndexedNuScenesTables,
  indexNuScenesTables,
  NuScenesSceneSummary,
  parseNuScenesSplitTables,
} from '../core/nuscenesDirectoryLoader';
import { convertPcdBinToPcd } from '../core/pcdConverter';
import { NUSCENES_MINI_CALIBRATION } from '../core/sampleData';
import { detectFormatFromText } from '../core/simulatorLoader';
import { FormatId, RoundTripReport } from '../core/types';
import {
  extractSingleZipEntryBytes,
  extractSingleZipEntryText,
  indexLargeZipFile,
  ZipIndexEntry,
} from '../core/zipStreamReader';

const MAX_SINGLE_TEXT_BYTES = 500 * 1024 * 1024;
const ANNOTATION_EXT_RE = /\.(json|txt)$/i;
const CAM_IMG_EXT_RE = /\.(jpg|jpeg|png)$/i;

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

const CAM_CHANNEL_RE = /(^|[\\/])cam_(front|front_left|front_right|back|back_left|back_right)([\\/]|_)/i;

function isCameraImageFilename(name: string): boolean {
  const lower = name.toLowerCase();
  const base = lower.split('/').pop() ?? '';
  if (!base || base.startsWith('.')) return false;
  return CAM_IMG_EXT_RE.test(base) && CAM_CHANNEL_RE.test(lower);
}

function normalizePathKey(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
}

let cachedIndexedNuScenes: IndexedNuScenesTables | null = null;
let cachedZipFile: File | null = null;
let cachedZipPcdByPath = new Map<string, ZipIndexEntry>();
let cachedZipPcdByBase = new Map<string, ZipIndexEntry>();
let cachedZipImgByPath = new Map<string, ZipIndexEntry>();
let cachedZipImgByBase = new Map<string, ZipIndexEntry>();
let cachedFolderPcdByPath = new Map<string, File>();
let cachedFolderPcdByBase = new Map<string, File>();
let cachedFolderImgByPath = new Map<string, File>();
let cachedFolderImgByBase = new Map<string, File>();

function clearPcdSourceCaches() {
  cachedZipFile = null;
  cachedZipPcdByPath.clear();
  cachedZipPcdByBase.clear();
  cachedZipImgByPath.clear();
  cachedZipImgByBase.clear();
  cachedFolderPcdByPath.clear();
  cachedFolderPcdByBase.clear();
  cachedFolderImgByPath.clear();
  cachedFolderImgByBase.clear();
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

function findFolderFile(
  sourcePath: string,
  byPath: Map<string, File>,
  byBase: Map<string, File>
): File | undefined {
  const norm = normalizePathKey(sourcePath);
  const direct = byPath.get(norm);
  if (direct) return direct;
  for (const [k, f] of byPath) {
    if (k.endsWith(`/${norm}`) || k === norm) return f;
  }
  const base = norm.split('/').pop() ?? '';
  return byBase.get(base);
}

async function readBinaryAssetBytes(
  sourcePath: string,
  zipMapPath: Map<string, ZipIndexEntry>,
  zipMapBase: Map<string, ZipIndexEntry>,
  folderMapPath: Map<string, File>,
  folderMapBase: Map<string, File>
): Promise<Uint8Array | null> {
  if (cachedZipFile && zipMapPath.size > 0) {
    const entry = findZipEntry(sourcePath, zipMapPath, zipMapBase);
    if (entry) {
      return extractSingleZipEntryBytes(cachedZipFile, entry, 100 * 1024 * 1024);
    }
  }
  if (folderMapPath.size > 0) {
    const file = findFolderFile(sourcePath, folderMapPath, folderMapBase);
    if (file) {
      return new Uint8Array(await file.arrayBuffer());
    }
  }
  return null;
}

export interface PcdFrameSpec {
  pcdFilename: string;
  sourceLidarPath?: string;
  sourceCameraPath?: string;
  cameraSources?: { channel: string; path: string }[];
  binBytes?: Uint8Array;
  pointStride?: 4 | 5;
  cameraImages?: { channel: string; ext: 'jpg' | 'png'; bytes: Uint8Array }[];
}

export type ArchiveWorkerRequest =
  | {
      type: 'CLEAR_ZIP_CACHE';
      requestId: number;
    }
  | {
      type: 'IMPORT_NUSCENES_TABLES';
      requestId: number;
      filesByName: Record<string, string>;
      summaryMessage: string;
      hasPcdSources: boolean;
      hasCameraSources: boolean;
    }
  | {
      type: 'IMPORT_SINGLE_TEXT';
      requestId: number;
      rawText: string;
      sidecarJson?: string;
      summaryMessage: string;
      hasPcdSources: boolean;
      hasCameraSources: boolean;
    }
  | {
      type: 'IMPORT_FILES';
      requestId: number;
      files: File[];
    }
  | {
      type: 'SELECT_NUSCENES_SCENE';
      requestId: number;
      sceneToken: string;
    }
  | {
      type: 'BUILD_CVAT_POINTCLOUDS_ZIP';
      requestId: number;
      specs: PcdFrameSpec[];
    }
  | {
      type: 'BUILD_3DBAT_BUNDLE_ZIP';
      requestId: number;
      sceneName: string;
      openlabelJson: string;
      specs: PcdFrameSpec[];
    }
  | {
      type: 'EXTRACT_CAMERA_IMAGE';
      requestId: number;
      sourceCameraPath: string;
    }
  | {
      type: 'ATTACH_MEDIA_SOURCES';
      requestId: number;
      files: File[];
    }
  | {
      type: 'RUN_ROUNDTRIP';
      requestId: number;
      rawInput: string;
      sourceFormat: FormatId;
      targetFormat: FormatId;
      decimalPrecision: number;
      useMetadataForReverse: boolean;
      tamperMetadata: boolean;
    };

export type ArchiveWorkerResponse =
  | {
      type: 'PROGRESS';
      requestId: number;
      message: string;
      percent?: number;
    }
  | {
      type: 'IMPORT_SUCCESS';
      requestId: number;
      kind: 'single_payload' | 'nuscenes_multi_scene';
      rawText: string;
      sidecarJson?: string;
      detectedFormat?: FormatId;
      summaryMessage: string;
      scenes?: NuScenesSceneSummary[];
      hasPcdSources: boolean;
      hasCameraSources: boolean;
    }
  | {
      type: 'SCENE_BUNDLE_SUCCESS';
      requestId: number;
      rawText: string;
      sceneToken: string;
    }
  | {
      type: 'CVAT_POINTCLOUDS_SUCCESS';
      requestId: number;
      zipBuffer: ArrayBuffer;
      convertedCount: number;
      cameraCount: number;
    }
  | {
      type: 'THREE_DBAT_BUNDLE_SUCCESS';
      requestId: number;
      zipBuffer: ArrayBuffer;
      convertedCount: number;
      cameraCount: number;
    }
  | {
      type: 'CAMERA_IMAGE_SUCCESS';
      requestId: number;
      imageBuffer: ArrayBuffer;
      mimeType: string;
    }
  | {
      type: 'MEDIA_ATTACHED_SUCCESS';
      requestId: number;
      pcdCount: number;
      cameraCount: number;
    }
  | {
      type: 'ROUNDTRIP_SUCCESS';
      requestId: number;
      report: RoundTripReport;
    }
  | {
      type: 'ERROR';
      requestId: number;
      message: string;
    };

function post(msg: ArchiveWorkerResponse, transfer?: Transferable[]) {
  if (transfer && transfer.length > 0) {
    (self as unknown as { postMessage: (m: unknown, t: Transferable[]) => void }).postMessage(
      msg,
      transfer
    );
  } else {
    self.postMessage(msg);
  }
}

self.onmessage = async (event: MessageEvent<ArchiveWorkerRequest>) => {
  const req = event.data;

  if (req.type === 'CLEAR_ZIP_CACHE') {
    clearPcdSourceCaches();
    return;
  }

  if (req.type === 'IMPORT_NUSCENES_TABLES') {
    try {
      clearPcdSourceCaches();
      post({
        type: 'PROGRESS',
        requestId: req.requestId,
        percent: 88,
        message: 'Đang lập chỉ mục scene và đối tượng nuScenes...',
      });

      const tables = parseNuScenesSplitTables(req.filesByName);
      for (const k of Object.keys(req.filesByName)) delete req.filesByName[k];
      cachedIndexedNuScenes = indexNuScenesTables(tables);

      post({
        type: 'PROGRESS',
        requestId: req.requestId,
        percent: 94,
        message: `Đã lập chỉ mục ${tables.scenes.length} scene, đang dựng dữ liệu scene đầu tiên...`,
      });

      const scenes: NuScenesSceneSummary[] = tables.scenes.map((s) => ({
        token: s.token,
        name: s.name,
        nbrSamples: s.nbr_samples,
        description: s.description,
      }));

      const firstBundle = buildNuScenesSceneBundleFromIndex(
        cachedIndexedNuScenes,
        scenes[0].token
      );

      post({
        type: 'IMPORT_SUCCESS',
        requestId: req.requestId,
        kind: 'nuscenes_multi_scene',
        rawText: JSON.stringify(firstBundle),
        detectedFormat: 'nuscenes',
        scenes,
        hasPcdSources: req.hasPcdSources,
        hasCameraSources: req.hasCameraSources,
        summaryMessage: `${req.summaryMessage} · ${scenes.length} scene.`,
      });
    } catch (err) {
      post({
        type: 'ERROR',
        requestId: req.requestId,
        message: err instanceof Error ? err.message : 'Lỗi lập chỉ mục bảng nuScenes.',
      });
    }
    return;
  }

  if (req.type === 'IMPORT_SINGLE_TEXT') {
    try {
      clearPcdSourceCaches();
      post({
        type: 'PROGRESS',
        requestId: req.requestId,
        percent: 88,
        message: 'Đang phân tích cấu trúc và nhận diện định dạng...',
      });
      const detectedFormat = detectFormatFromText(req.rawText) ?? undefined;
      cachedIndexedNuScenes = null;
      post({
        type: 'IMPORT_SUCCESS',
        requestId: req.requestId,
        kind: 'single_payload',
        rawText: req.rawText,
        sidecarJson: req.sidecarJson,
        detectedFormat,
        hasPcdSources: req.hasPcdSources,
        hasCameraSources: req.hasCameraSources,
        summaryMessage: req.summaryMessage,
      });
    } catch (err) {
      post({
        type: 'ERROR',
        requestId: req.requestId,
        message: err instanceof Error ? err.message : 'Không thể phân tích dữ liệu.',
      });
    }
    return;
  }

  if (req.type === 'RUN_ROUNDTRIP') {
    try {
      const fullReport = runRoundTrip(req.rawInput, req.sourceFormat, req.targetFormat, {
        decimalPrecision: req.decimalPrecision,
        calibrationProfile: NUSCENES_MINI_CALIBRATION,
        useMetadataForReverse: req.useMetadataForReverse,
        tamperMetadata: req.tamperMetadata,
      });
      const lightweightReport: RoundTripReport = {
        ok: fullReport.ok,
        forward: {
          ...fullReport.forward,
          files: [],
          sourceIr: undefined,
          targetIr: undefined,
          metadata: undefined,
        },
        comparisons: fullReport.comparisons,
        summary: fullReport.summary,
        errors: fullReport.errors,
      };
      post({
        type: 'ROUNDTRIP_SUCCESS',
        requestId: req.requestId,
        report: lightweightReport,
      });
    } catch (err) {
      post({
        type: 'ERROR',
        requestId: req.requestId,
        message: err instanceof Error ? err.message : 'Lỗi khi kiểm chứng vòng lặp.',
      });
    }
    return;
  }

  if (req.type === 'SELECT_NUSCENES_SCENE') {
    try {
      if (!cachedIndexedNuScenes) {
        throw new Error('Dữ liệu nuScenes chưa được nạp trong worker.');
      }
      const bundle = buildNuScenesSceneBundleFromIndex(
        cachedIndexedNuScenes,
        req.sceneToken
      );
      post({
        type: 'SCENE_BUNDLE_SUCCESS',
        requestId: req.requestId,
        rawText: JSON.stringify(bundle),
        sceneToken: req.sceneToken,
      });
    } catch (err) {
      post({
        type: 'ERROR',
        requestId: req.requestId,
        message: err instanceof Error ? err.message : 'Không thể chuyển scene.',
      });
    }
    return;
  }

  if (req.type === 'EXTRACT_CAMERA_IMAGE') {
    try {
      const imgBytes = await readBinaryAssetBytes(
        req.sourceCameraPath,
        cachedZipImgByPath,
        cachedZipImgByBase,
        cachedFolderImgByPath,
        cachedFolderImgByBase
      );
      if (!imgBytes) {
        throw new Error(`Không tìm thấy ảnh "${req.sourceCameraPath}".`);
      }
      const exactBytes = new Uint8Array(imgBytes.byteLength);
      exactBytes.set(imgBytes);
      const mimeType = req.sourceCameraPath.toLowerCase().endsWith('.png')
        ? 'image/png'
        : 'image/jpeg';
      post(
        {
          type: 'CAMERA_IMAGE_SUCCESS',
          requestId: req.requestId,
          imageBuffer: exactBytes.buffer,
          mimeType,
        },
        [exactBytes.buffer]
      );
    } catch (err) {
      post({
        type: 'ERROR',
        requestId: req.requestId,
        message: err instanceof Error ? err.message : 'Không thể đọc ảnh camera.',
      });
    }
    return;
  }

  if (req.type === 'ATTACH_MEDIA_SOURCES') {
    try {
      const fileArr = req.files;
      if (!fileArr || fileArr.length === 0) {
        throw new Error('Không có tệp nào được chọn.');
      }
      clearPcdSourceCaches();

      if (fileArr.length === 1 && fileArr[0].name.toLowerCase().endsWith('.zip')) {
        const zipFile = fileArr[0];
        post({
          type: 'PROGRESS',
          requestId: req.requestId,
          percent: 20,
          message: `Đang lập chỉ mục .pcd.bin và ảnh trong ZIP (${(zipFile.size / 1e9).toFixed(2)} GB)...`,
        });
        const index = await indexLargeZipFile(zipFile, {
          onlyExtensions: ['.pcd.bin', '.jpg', '.jpeg', '.png'],
        });
        const pcdEntries = index.entries.filter((e) => isLidarBinFilename(e.filename));
        const imgEntries = index.entries.filter((e) => isCameraImageFilename(e.filename));
        if (pcdEntries.length > 0 || imgEntries.length > 0) {
          cachedZipFile = zipFile;
          for (const e of pcdEntries) {
            const norm = normalizePathKey(e.filename);
            cachedZipPcdByPath.set(norm, e);
            const base = norm.split('/').pop() ?? '';
            if (base) cachedZipPcdByBase.set(base, e);
          }
          for (const e of imgEntries) {
            const norm = normalizePathKey(e.filename);
            cachedZipImgByPath.set(norm, e);
            const base = norm.split('/').pop() ?? '';
            if (base) cachedZipImgByBase.set(base, e);
          }
        }
        post({
          type: 'MEDIA_ATTACHED_SUCCESS',
          requestId: req.requestId,
          pcdCount: pcdEntries.length,
          cameraCount: imgEntries.length,
        });
        return;
      }

      const pcdFiles = fileArr.filter((f) => isLidarBinFilename(f.name));
      const imgFiles = fileArr.filter((f) => {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        return isCameraImageFilename(rel);
      });
      for (const f of pcdFiles) {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        const norm = normalizePathKey(rel);
        cachedFolderPcdByPath.set(norm, f);
        const base = norm.split('/').pop() ?? '';
        if (base) cachedFolderPcdByBase.set(base, f);
      }
      for (const f of imgFiles) {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        const norm = normalizePathKey(rel);
        cachedFolderImgByPath.set(norm, f);
        const base = norm.split('/').pop() ?? '';
        if (base) cachedFolderImgByBase.set(base, f);
      }

      post({
        type: 'MEDIA_ATTACHED_SUCCESS',
        requestId: req.requestId,
        pcdCount: pcdFiles.length,
        cameraCount: imgFiles.length,
      });
    } catch (err) {
      post({
        type: 'ERROR',
        requestId: req.requestId,
        message: err instanceof Error ? err.message : 'Không thể nạp thêm thư mục LIDAR/Camera.',
      });
    }
    return;
  }

  if (req.type === 'BUILD_CVAT_POINTCLOUDS_ZIP') {
    try {
      const specs = req.specs;
      if (!specs || specs.length === 0) {
        throw new Error('Không có frame nào để đóng gói point cloud.');
      }

      const hasInlineMedia = specs.some((s) => Boolean(s.binBytes));
      const hasZip = Boolean(cachedZipFile && cachedZipPcdByPath.size > 0);
      const hasFolder = cachedFolderPcdByPath.size > 0;
      if (!hasInlineMedia && !hasZip && !hasFolder) {
        throw new Error(
          'Chưa có tệp .pcd.bin trong phiên nạp hiện tại. Hãy dùng "Chọn thư mục" hoặc tải tệp ".zip" nuScenes đầy đủ chứa samples/LIDAR_TOP.'
        );
      }

      const outZip = new JSZip();
      let convertedCount = 0;
      let cameraCount = 0;

      for (let i = 0; i < specs.length; i++) {
        const spec = specs[i];
        if (!spec.binBytes && !spec.sourceLidarPath) {
          throw new Error(
            `Frame "${spec.pcdFilename}" thiếu đường dẫn LIDAR_TOP trong sample_data. Hãy nạp lại bộ nuScenes bằng Chọn thư mục hoặc ZIP.`
          );
        }

        post({
          type: 'PROGRESS',
          requestId: req.requestId,
          percent: Math.round(((i + 0.5) / specs.length) * 85),
          message: `Đang chuyển đổi & đóng gói Point Cloud + Camera ${i + 1}/${specs.length}: ${spec.pcdFilename}...`,
        });

        const binBytes =
          spec.binBytes ||
          (spec.sourceLidarPath
            ? await readBinaryAssetBytes(
                spec.sourceLidarPath,
                cachedZipPcdByPath,
                cachedZipPcdByBase,
                cachedFolderPcdByPath,
                cachedFolderPcdByBase
              )
            : null);

        if (!binBytes) {
          throw new Error(
            `Không tìm thấy tệp "${spec.sourceLidarPath ?? spec.pcdFilename}" trong thư mục/ZIP đã nạp.`
          );
        }

        const pcdBytes = convertPcdBinToPcd(binBytes, 'binary', spec.pointStride);
        const inlineCams = spec.cameraImages ?? [];
        const camList =
          spec.cameraSources && spec.cameraSources.length > 0
            ? spec.cameraSources
            : spec.sourceCameraPath
              ? [{ channel: 'CAM_FRONT', path: spec.sourceCameraPath }]
              : [];

        if (inlineCams.length > 0 || camList.length > 0) {
          outZip.file(`pointcloud/${spec.pcdFilename}`, pcdBytes, {
            compression: 'DEFLATE',
            compressionOptions: { level: 1 },
          });
          const stem = spec.pcdFilename.replace(/\.pcd$/i, '');
          if (inlineCams.length > 0) {
            for (const cam of inlineCams) {
              outZip.file(`related_images/${stem}_pcd/${cam.channel}.${cam.ext}`, cam.bytes, {
                compression: 'STORE',
              });
              cameraCount++;
            }
          } else {
            for (const cam of camList) {
              const camBytes = await readBinaryAssetBytes(
                cam.path,
                cachedZipImgByPath,
                cachedZipImgByBase,
                cachedFolderImgByPath,
                cachedFolderImgByBase
              );
              if (camBytes) {
                const ext = cam.path.toLowerCase().endsWith('.png') ? 'png' : 'jpg';
                outZip.file(`related_images/${stem}_pcd/${cam.channel}.${ext}`, camBytes, {
                  compression: 'STORE',
                });
                cameraCount++;
              }
            }
          }
        } else {
          outZip.file(spec.pcdFilename, pcdBytes, {
            compression: 'DEFLATE',
            compressionOptions: { level: 1 },
          });
        }
        convertedCount++;
      }

      post({
        type: 'PROGRESS',
        requestId: req.requestId,
        percent: 92,
        message: 'Đang nén gói cvat_pointclouds.zip...',
      });

      const zipBuffer = await outZip.generateAsync({
        type: 'arraybuffer',
      });

      post(
        {
          type: 'CVAT_POINTCLOUDS_SUCCESS',
          requestId: req.requestId,
          zipBuffer,
          convertedCount,
          cameraCount,
        },
        [zipBuffer]
      );
    } catch (err) {
      post({
        type: 'ERROR',
        requestId: req.requestId,
        message: err instanceof Error ? err.message : 'Không thể đóng gói point cloud .pcd.',
      });
    }
    return;
  }

  if (req.type === 'BUILD_3DBAT_BUNDLE_ZIP') {
    try {
      const specs = req.specs;
      if (!specs || specs.length === 0) {
        throw new Error('Không có frame nào để đóng gói cho 3D-BAT.');
      }

      const hasInlineMedia = specs.some((s) => Boolean(s.binBytes));
      const hasZip = Boolean(cachedZipFile && cachedZipPcdByPath.size > 0);
      const hasFolder = cachedFolderPcdByPath.size > 0;
      if (!hasInlineMedia && !hasZip && !hasFolder) {
        throw new Error(
          'Chưa có tệp .pcd.bin trong phiên nạp hiện tại. Hãy chọn thư mục "samples" hoặc tải tệp ".zip" nuScenes chứa LIDAR_TOP.'
        );
      }

      const outZip = new JSZip();
      const baseDir = `input/nuscenes/${req.sceneName}`;
      outZip.file(`${baseDir}/annotations/${req.sceneName}.json`, req.openlabelJson);

      let convertedCount = 0;
      let cameraCount = 0;

      for (let i = 0; i < specs.length; i++) {
        const spec = specs[i];
        if (!spec.binBytes && !spec.sourceLidarPath) {
          throw new Error(
            `Frame "${spec.pcdFilename}" thiếu đường dẫn LIDAR_TOP trong sample_data.`
          );
        }

        post({
          type: 'PROGRESS',
          requestId: req.requestId,
          percent: Math.round(((i + 0.5) / specs.length) * 85),
          message: `Đang chuyển đổi ASCII .pcd + ảnh camera cho 3D-BAT (${i + 1}/${specs.length})...`,
        });

        const binBytes =
          spec.binBytes ||
          (spec.sourceLidarPath
            ? await readBinaryAssetBytes(
                spec.sourceLidarPath,
                cachedZipPcdByPath,
                cachedZipPcdByBase,
                cachedFolderPcdByPath,
                cachedFolderPcdByBase
              )
            : null);
        if (!binBytes) {
          throw new Error(
            `Không tìm thấy tệp "${spec.sourceLidarPath ?? spec.pcdFilename}" trong thư mục/ZIP đã nạp.`
          );
        }

        const asciiPcdBytes = convertPcdBinToPcd(binBytes, 'ascii', spec.pointStride);
        outZip.file(`${baseDir}/pointclouds/${spec.pcdFilename}`, asciiPcdBytes, {
          compression: 'DEFLATE',
          compressionOptions: { level: 1 },
        });

        const stem = spec.pcdFilename.replace(/\.pcd$/i, '');
        const inlineCams = spec.cameraImages ?? [];
        if (inlineCams.length > 0) {
          for (const cam of inlineCams) {
            const channel = cam.channel === 'image_02' ? 'CAM_FRONT' : cam.channel;
            outZip.file(`${baseDir}/images/${channel}/${stem}.${cam.ext}`, cam.bytes, {
              compression: 'STORE',
            });
            cameraCount++;
          }
        } else {
          const camList =
            spec.cameraSources && spec.cameraSources.length > 0
              ? spec.cameraSources
              : spec.sourceCameraPath
                ? [{ channel: 'CAM_FRONT', path: spec.sourceCameraPath }]
                : [];

          for (const cam of camList) {
            const camBytes = await readBinaryAssetBytes(
              cam.path,
              cachedZipImgByPath,
              cachedZipImgByBase,
              cachedFolderImgByPath,
              cachedFolderImgByBase
            );
            if (camBytes) {
              const ext = cam.path.toLowerCase().endsWith('.png') ? 'png' : 'jpg';
              outZip.file(`${baseDir}/images/${cam.channel}/${stem}.${ext}`, camBytes, {
                compression: 'STORE',
              });
              cameraCount++;
            }
          }
        }
        convertedCount++;
      }

      post({
        type: 'PROGRESS',
        requestId: req.requestId,
        percent: 92,
        message: 'Đang nén gói 3D-BAT (.zip)...',
      });

      const zipBuffer = await outZip.generateAsync({ type: 'arraybuffer' });
      post(
        {
          type: 'THREE_DBAT_BUNDLE_SUCCESS',
          requestId: req.requestId,
          zipBuffer,
          convertedCount,
          cameraCount,
        },
        [zipBuffer]
      );
    } catch (err) {
      post({
        type: 'ERROR',
        requestId: req.requestId,
        message: err instanceof Error ? err.message : 'Không thể đóng gói bộ dữ liệu 3D-BAT.',
      });
    }
    return;
  }

  if (req.type === 'IMPORT_FILES') {
    const fileArr = req.files;
    try {
      if (!fileArr || fileArr.length === 0) {
        throw new Error('Không có tệp nào được chọn.');
      }

      clearPcdSourceCaches();

      // Case A: Single .zip file
      if (fileArr.length === 1 && fileArr[0].name.toLowerCase().endsWith('.zip')) {
        let zipFile = fileArr[0];
        if (zipFile.size <= 150 * 1024 * 1024) {
          const ab = await zipFile.arrayBuffer();
          zipFile = new File([ab], zipFile.name, {
            type: zipFile.type || 'application/zip',
          });
        }
        post({
          type: 'PROGRESS',
          requestId: req.requestId,
          percent: 12,
          message: `Đang đọc mục lục ZIP (${(zipFile.size / 1e9).toFixed(2)} GB)...`,
        });

        const index = await indexLargeZipFile(zipFile, {
          onlyExtensions: ['.json', '.txt', '.pcd.bin', '.jpg', '.jpeg', '.png'],
        });
        post({
          type: 'PROGRESS',
          requestId: req.requestId,
          percent: 25,
          message: `Đã quét ${index.entries.length.toLocaleString()} mục trong ZIP, đang phân loại tệp...`,
        });
        const annotationEntries = index.entries.filter((e) =>
          isRelevantAnnotationFilename(e.filename)
        );
        const pcdEntries = index.entries.filter((e) => isLidarBinFilename(e.filename));
        const imgEntries = index.entries.filter((e) => isCameraImageFilename(e.filename));

        if (pcdEntries.length > 0 || imgEntries.length > 0) {
          cachedZipFile = zipFile;
          for (const e of pcdEntries) {
            const norm = normalizePathKey(e.filename);
            cachedZipPcdByPath.set(norm, e);
            const base = norm.split('/').pop() ?? '';
            if (base) cachedZipPcdByBase.set(base, e);
          }
          for (const e of imgEntries) {
            const norm = normalizePathKey(e.filename);
            cachedZipImgByPath.set(norm, e);
            const base = norm.split('/').pop() ?? '';
            if (base) cachedZipImgByBase.set(base, e);
          }
        }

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
            post({
              type: 'PROGRESS',
              requestId: req.requestId,
              percent: 30 + Math.round(((i + 1) / Math.max(1, selectedEntries.length)) * 50),
              message: `Đang giải nén bảng ${i + 1}/${selectedEntries.length}: ${entry.filename.split('/').pop()}...`,
            });
            filesByName[entry.filename] = await extractSingleZipEntryText(
              zipFile,
              entry,
              MAX_SINGLE_TEXT_BYTES
            );
          }

          post({
            type: 'PROGRESS',
            requestId: req.requestId,
            percent: 88,
            message: 'Đang lập chỉ mục scene và đối tượng nuScenes...',
          });

          const tables = parseNuScenesSplitTables(filesByName);
          for (const k of Object.keys(filesByName)) delete filesByName[k];
          cachedIndexedNuScenes = indexNuScenesTables(tables);

          post({
            type: 'PROGRESS',
            requestId: req.requestId,
            percent: 94,
            message: `Đã lập chỉ mục ${tables.scenes.length} scene, đang dựng dữ liệu scene đầu tiên...`,
          });

          const scenes: NuScenesSceneSummary[] = tables.scenes.map((s) => ({
            token: s.token,
            name: s.name,
            nbrSamples: s.nbr_samples,
            description: s.description,
          }));

          const firstBundle = buildNuScenesSceneBundleFromIndex(
            cachedIndexedNuScenes,
            scenes[0].token
          );

          post({
            type: 'IMPORT_SUCCESS',
            requestId: req.requestId,
            kind: 'nuscenes_multi_scene',
            rawText: JSON.stringify(firstBundle),
            detectedFormat: 'nuscenes',
            scenes,
            hasPcdSources: pcdEntries.length > 0,
            hasCameraSources: imgEntries.length > 0,
            summaryMessage: `Đã đọc ZIP ${(zipFile.size / 1e9).toFixed(2)} GB (${index.isZip64 ? 'ZIP64' : 'ZIP'}) · Nạp ${selectedEntries.length} bảng nuScenes${pcdEntries.length > 0 ? ` + ${pcdEntries.length} LiDAR` : ''}${imgEntries.length > 0 ? ` + ${imgEntries.length} ảnh 6-Cam` : ''} · ${scenes.length} scene.`,
          });
          return;
        }

        // Standard ZIP / converter bundle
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

        post({
          type: 'PROGRESS',
          requestId: req.requestId,
          percent: 55,
          message: `Đang giải nén ${primaryEntry.filename}...`,
        });

        const rawText = await extractSingleZipEntryText(
          zipFile,
          primaryEntry,
          MAX_SINGLE_TEXT_BYTES
        );
        const sidecarJson = metaEntry
          ? await extractSingleZipEntryText(zipFile, metaEntry, MAX_SINGLE_TEXT_BYTES)
          : undefined;
        post({
          type: 'PROGRESS',
          requestId: req.requestId,
          percent: 88,
          message: 'Đang phân tích cấu trúc và nhận diện định dạng...',
        });
        const detectedFormat = detectFormatFromText(rawText) ?? undefined;
        cachedIndexedNuScenes = null;

        post({
          type: 'IMPORT_SUCCESS',
          requestId: req.requestId,
          kind: 'single_payload',
          rawText,
          sidecarJson,
          detectedFormat,
          hasPcdSources: pcdEntries.length > 0,
          hasCameraSources: imgEntries.length > 0,
          summaryMessage: `Đã trích xuất "${primaryEntry.filename}" từ ZIP ${(zipFile.size / 1e9).toFixed(2)} GB (bỏ qua ${skippedBinaryCount} tệp ảnh/point cloud).`,
        });
        return;
      }

      // Case B: Single .json / .txt file
      if (fileArr.length === 1) {
        const file = fileArr[0];
        if (file.size > MAX_SINGLE_TEXT_BYTES) {
          throw new Error(
            `Tệp "${file.name}" (${(file.size / (1024 * 1024)).toFixed(1)} MB) vượt quá giới hạn 250 MB.`
          );
        }
        post({
          type: 'PROGRESS',
          requestId: req.requestId,
          percent: 35,
          message: `Đang đọc tệp "${file.name}"...`,
        });
        const rawText = await file.text();
        post({
          type: 'PROGRESS',
          requestId: req.requestId,
          percent: 85,
          message: 'Đang nhận diện định dạng & phân tích dữ liệu...',
        });
        const detectedFormat = detectFormatFromText(rawText) ?? undefined;
        cachedIndexedNuScenes = null;
        post({
          type: 'IMPORT_SUCCESS',
          requestId: req.requestId,
          kind: 'single_payload',
          rawText,
          detectedFormat,
          hasPcdSources: false,
          hasCameraSources: false,
          summaryMessage: `Đã nạp tệp "${file.name}" (${(file.size / 1024).toFixed(1)} KB).`,
        });
        return;
      }

      // Case C: Folder / multi-file
      post({
        type: 'PROGRESS',
        requestId: req.requestId,
        percent: 12,
        message: `Đang quét ${fileArr.length.toLocaleString()} tệp trong thư mục...`,
      });
      const annotFiles = fileArr.filter((f) => isRelevantAnnotationFilename(f.name));
      const pcdFiles = fileArr.filter((f) => isLidarBinFilename(f.name));
      const imgFiles = fileArr.filter((f) => {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        return isCameraImageFilename(rel);
      });
      post({
        type: 'PROGRESS',
        requestId: req.requestId,
        percent: 24,
        message: `Đang lập chỉ mục ${annotFiles.length} tệp nhãn, ${pcdFiles.length} LiDAR, ${imgFiles.length} ảnh...`,
      });

      for (const f of pcdFiles) {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        const norm = normalizePathKey(rel);
        cachedFolderPcdByPath.set(norm, f);
        const base = norm.split('/').pop() ?? '';
        if (base) cachedFolderPcdByBase.set(base, f);
      }
      for (const f of imgFiles) {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        const norm = normalizePathKey(rel);
        cachedFolderImgByPath.set(norm, f);
        const base = norm.split('/').pop() ?? '';
        if (base) cachedFolderImgByBase.set(base, f);
      }

      const skippedBinaryCount = fileArr.length - annotFiles.length;
      const annotNames = annotFiles.map((f) => f.name);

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
        const filesByName: Record<string, string> = {};
        const seenBase = new Set<string>();

        const selectedTableFiles: { file: File; base: string }[] = [];
        for (const f of annotFiles) {
          const base = f.name.split('/').pop()?.toLowerCase() ?? '';
          if (targetNames.has(base) && !seenBase.has(base)) {
            seenBase.add(base);
            if (f.size > MAX_SINGLE_TEXT_BYTES) {
              throw new Error(`Bảng "${f.name}" quá lớn.`);
            }
            selectedTableFiles.push({ file: f, base });
          }
        }

        for (let i = 0; i < selectedTableFiles.length; i++) {
          const { file: f, base } = selectedTableFiles[i];
          post({
            type: 'PROGRESS',
            requestId: req.requestId,
            percent: 30 + Math.round(((i + 1) / Math.max(1, selectedTableFiles.length)) * 50),
            message: `Đang đọc bảng ${i + 1}/${selectedTableFiles.length}: ${base}...`,
          });
          filesByName[f.name] = await f.text();
        }

        post({
          type: 'PROGRESS',
          requestId: req.requestId,
          percent: 88,
          message: 'Đang lập chỉ mục scene và đối tượng nuScenes...',
        });
        const tables = parseNuScenesSplitTables(filesByName);
        for (const k of Object.keys(filesByName)) delete filesByName[k];
        cachedIndexedNuScenes = indexNuScenesTables(tables);
        post({
          type: 'PROGRESS',
          requestId: req.requestId,
          percent: 94,
          message: `Đã lập chỉ mục ${tables.scenes.length} scene, đang dựng dữ liệu scene đầu tiên...`,
        });
        const scenes: NuScenesSceneSummary[] = tables.scenes.map((s) => ({
          token: s.token,
          name: s.name,
          nbrSamples: s.nbr_samples,
          description: s.description,
        }));
        const firstBundle = buildNuScenesSceneBundleFromIndex(
          cachedIndexedNuScenes,
          scenes[0].token
        );

        post({
          type: 'IMPORT_SUCCESS',
          requestId: req.requestId,
          kind: 'nuscenes_multi_scene',
          rawText: JSON.stringify(firstBundle),
          detectedFormat: 'nuscenes',
          scenes,
          hasPcdSources: pcdFiles.length > 0,
          hasCameraSources: imgFiles.length > 0,
          summaryMessage: `Đã nạp thư mục nuScenes (${scenes.length} scene${pcdFiles.length > 0 ? ` + ${pcdFiles.length} LiDAR` : ''}${imgFiles.length > 0 ? ` + ${imgFiles.length} ảnh 6-Cam` : `, bỏ qua ${skippedBinaryCount} tệp nhị phân`}).`,
        });
        return;
      }

      const metaFile = annotFiles.find((f) => f.name.toLowerCase().endsWith('metadata.json'));
      const primaryFile = annotFiles.find((f) => f !== metaFile) ?? annotFiles[0];
      if (!primaryFile) {
        throw new Error('Không tìm thấy tệp nhãn .json hoặc .txt trong các tệp đã chọn.');
      }

      post({
        type: 'PROGRESS',
        requestId: req.requestId,
        percent: 65,
        message: `Đang đọc tệp nhãn "${primaryFile.name}"...`,
      });
      const rawText = await primaryFile.text();
      const sidecarJson = metaFile ? await metaFile.text() : undefined;
      post({
        type: 'PROGRESS',
        requestId: req.requestId,
        percent: 90,
        message: 'Đang nhận diện định dạng dữ liệu...',
      });
      cachedIndexedNuScenes = null;

      post({
        type: 'IMPORT_SUCCESS',
        requestId: req.requestId,
        kind: 'single_payload',
        rawText,
        sidecarJson,
        detectedFormat: detectFormatFromText(rawText) ?? undefined,
        hasPcdSources: pcdFiles.length > 0,
        hasCameraSources: imgFiles.length > 0,
        summaryMessage: `Đã nạp "${primaryFile.name}".`,
      });
    } catch (err) {
      post({
        type: 'ERROR',
        requestId: req.requestId,
        message: err instanceof Error ? err.message : 'Không thể đọc tệp tải lên.',
      });
    }
  }
};
