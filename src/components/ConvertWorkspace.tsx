import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Download,
  FileUp,
  FolderOpen,
  AlertCircle,
  CheckCircle2,
  AlertTriangle,
  Archive,
  Copy,
  Check,
  Box,
  ChevronDown,
  ChevronUp,
  Loader2,
  Send,
} from 'lucide-react';
import { UploadProgressBar } from './UploadProgressBar';
import {
  ConversionResult,
  FormatId,
  KittiTrackingMedia,
} from '../core/types';
import {
  convertDataset,
  exportCvatDatumaroZip,
  exportResultAsZip,
  FORMAT_LABELS,
} from '../core/converter';
import { buildCvatUploadPackage } from '../core/formats/cvatDatumaro';
import { build3dBatUploadPackage } from '../core/formats/openlabel3dbat';
import { NUSCENES_MINI_CALIBRATION } from '../core/sampleData';
import { NuScenesSceneSummary } from '../core/nuscenesDirectoryLoader';
import {
  broadcastPayloadToExtension,
  ensureExtensionBridgeListener,
} from '../core/extensionBridge';
import {
  attachMediaSourcesInWorker,
  build3dBatBundleZipInWorker,
  buildCvatPointCloudsZipInWorker,
  importFilesInWorker,
  selectKittiTrackingSequence,
  selectNuScenesSceneInWorker,
} from '../core/workerImportClient';
import { Viewport3D } from './Viewport3D';

export interface ConvertFeedbackState {
  ok: boolean;
  text: string;
  at: string;
}

interface ConvertWorkspaceProps {
  sourceFormat: FormatId;
  targetFormat: FormatId;
  rawInput: string;
  sidecarInput: string;
  onSourceFormatChange: (fmt: FormatId) => void;
  onTargetFormatChange: (fmt: FormatId) => void;
  onRawInputChange: (val: string) => void;
  kittiTrackingMedia?: KittiTrackingMedia;
  onKittiTrackingMediaChange: (media?: KittiTrackingMedia) => void;
  onSidecarInputChange: (val: string) => void;
  result: ConversionResult | null;
  onConvertResult: (res: ConversionResult) => void;
  nuScenesList: NuScenesSceneSummary[];
  onNuScenesListChange: (scenes: NuScenesSceneSummary[]) => void;
  selectedSceneToken: string;
  onSelectedSceneTokenChange: (token: string) => void;
  hasPcdSources: boolean;
  onHasPcdSourcesChange: (val: boolean) => void;
  uploadStatus: string | null;
  onUploadStatusChange: (val: string | null) => void;
  convertFeedback: ConvertFeedbackState | null;
  onConvertFeedbackChange: (val: ConvertFeedbackState | null) => void;
}

const FORMAT_OPTIONS: FormatId[] = [
  'nuscenes',
  'cvat_datumaro',
  '3dbat_openlabel',
  'kitti_tracking',
];

const TEXT_PREVIEW_CAP = 60_000;

export const ConvertWorkspace: React.FC<ConvertWorkspaceProps> = ({
  sourceFormat,
  targetFormat,
  rawInput,
  sidecarInput,
  onSourceFormatChange,
  onTargetFormatChange,
  onRawInputChange,
  kittiTrackingMedia,
  onKittiTrackingMediaChange,
  onSidecarInputChange,
  result,
  onConvertResult,
  nuScenesList,
  onNuScenesListChange: setNuScenesList,
  selectedSceneToken,
  onSelectedSceneTokenChange: setSelectedSceneToken,
  hasPcdSources,
  onHasPcdSourcesChange: setHasPcdSources,
  uploadStatus,
  onUploadStatusChange: setUploadStatus,
  convertFeedback,
  onConvertFeedbackChange: setConvertFeedback,
}) => {
  const [precision, setPrecision] = useState<number>(6);
  const [calibMode, setCalibMode] = useState<'nuscenes_profile' | 'none'>('nuscenes_profile');
  const [cameraPoseSync, setCameraPoseSync] = useState<'camera_timestamp' | 'lidar_timestamp'>(
    'lidar_timestamp'
  );
  const [outputTab, setOutputTab] = useState<'target' | 'metadata' | 'disposition'>('target');
  const [selectedObjId, setSelectedObjId] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isReadingArchive, setIsReadingArchive] = useState<boolean>(false);
  const [archiveProgress, setArchiveProgress] = useState<string>('');
  const [archivePercent, setArchivePercent] = useState<number>(0);
  const [isSwitchingScene, setIsSwitchingScene] = useState<boolean>(false);
  const [copiedLabels, setCopiedLabels] = useState<boolean>(false);
  const [isBuildingPcdZip, setIsBuildingPcdZip] = useState<boolean>(false);
  const [pcdBuildStatus, setPcdBuildStatus] = useState<string | null>(null);
  const [pcdBuildError, setPcdBuildError] = useState<string | null>(null);
  const [lastPcdDownload, setLastPcdDownload] = useState<{
    url: string;
    filename: string;
    sizeMb: string;
  } | null>(null);
  const [showRawPayloads, setShowRawPayloads] = useState<boolean>(false);
  const [showAdvancedOptions, setShowAdvancedOptions] = useState<boolean>(false);
  const autoSyncedMediaKeyRef = useRef<string>('');

  useEffect(() => {
    return () => {
      if (lastPcdDownload) URL.revokeObjectURL(lastPcdDownload.url);
    };
  }, [lastPcdDownload]);

  const cvatUploadPkg = useMemo(() => {
    if (!result?.ok || result.targetFormat !== 'cvat_datumaro' || !result.files[0]) {
      return null;
    }
    return buildCvatUploadPackage(
      result.files[0].content,
      result.targetIr?.frames ?? []
    );
  }, [result]);

  const threeDBatUploadPkg = useMemo(() => {
    if (!result?.ok || result.targetFormat !== '3dbat_openlabel' || !result.files[0]) {
      return null;
    }
    return build3dBatUploadPackage(
      result.files[0].content,
      result.targetIr?.frames ?? []
    );
  }, [result]);

  useEffect(() => {
    ensureExtensionBridgeListener();
  }, []);

  useEffect(() => {
    if (!result?.ok || !result.targetIr) return;
    const frameCount = result.targetIr.frames.length;
    const cuboidCount = result.targetIr.frames.reduce((s, f) => s + f.cuboids.length, 0);
    const metaJson = result.files[1]?.content;
    broadcastPayloadToExtension({
      sceneName: result.targetIr.sceneId || 'scene',
      sourceFormat: result.sourceFormat,
      targetFormat: result.targetFormat,
      frameCount,
      cuboidCount,
      cvatLabelsRawJson: cvatUploadPkg?.labelsRawJson,
      cvatDatumaroDefaultJson: cvatUploadPkg?.datumaroDefaultJson,
      openlabelJson: threeDBatUploadPkg?.openlabelJson,
      metadataJson: metaJson,
      syncedAt: new Date().toISOString(),
    });
  }, [result, cvatUploadPkg, threeDBatUploadPkg]);

  // Automatically attach .PCD + 6-Cam ZIP to Extension bridge whenever source media is loaded
  useEffect(() => {
    if (!hasPcdSources) {
      autoSyncedMediaKeyRef.current = '';
      return;
    }
    if (!result?.ok || !result.targetIr) return;

    const sceneName = result.targetIr.sceneId || 'scene';
    const cuboidCount = result.targetIr.frames.reduce((s, f) => s + f.cuboids.length, 0);
    const metaJson = result.files[1]?.content;

    let syncKey = '';
    if (result.targetFormat === 'cvat_datumaro' && cvatUploadPkg) {
      syncKey = `cvat:${sceneName}:${cvatUploadPkg.includedFrames}:${cvatUploadPkg.datumaroDefaultJson.length}`;
    } else if (result.targetFormat === '3dbat_openlabel' && threeDBatUploadPkg) {
      syncKey = `3dbat:${threeDBatUploadPkg.sceneName}:${threeDBatUploadPkg.includedFrames}:${threeDBatUploadPkg.openlabelJson.length}`;
    } else {
      return;
    }

    if (autoSyncedMediaKeyRef.current === syncKey) return;
    autoSyncedMediaKeyRef.current = syncKey;

    let cancelled = false;
    (async () => {
      setIsBuildingPcdZip(true);
      setPcdBuildError(null);
      setPcdBuildStatus('Đang tự động đóng gói .PCD + ảnh 6-Cam đồng bộ sang Extension...');
      try {
        if (result.targetFormat === 'cvat_datumaro' && cvatUploadPkg) {
          const specs = cvatUploadPkg.frameSpecs;
          const { zipBlob, convertedCount, cameraCount } = await buildCvatPointCloudsZipInWorker(
            specs,
            (msg) => {
              if (!cancelled) setPcdBuildStatus(msg);
            }
          );
          if (cancelled) return;
          const ab = await zipBlob.arrayBuffer();
          if (cancelled) return;
          broadcastPayloadToExtension({
            sceneName,
            sourceFormat: result.sourceFormat,
            targetFormat: result.targetFormat,
            frameCount: cvatUploadPkg.includedFrames,
            cuboidCount,
            cvatLabelsRawJson: cvatUploadPkg.labelsRawJson,
            cvatDatumaroDefaultJson: cvatUploadPkg.datumaroDefaultJson,
            cvatMediaZipBytes: new Uint8Array(ab),
            metadataJson: metaJson,
            syncedAt: new Date().toISOString(),
          });
          setPcdBuildStatus(
            `Đã tự động kèm toàn bộ ${convertedCount} .pcd${cameraCount > 0 ? ` + ${cameraCount} ảnh 6-Cam` : ''} + nhãn sang Extension — mở Side Panel Extension ở tab CVAT và bấm "Nạp trực tiếp" để tự tạo Task 3D!`
          );
        } else if (result.targetFormat === '3dbat_openlabel' && threeDBatUploadPkg) {
          const specs = threeDBatUploadPkg.frameSpecs;
          const { zipBlob, convertedCount, cameraCount } = await build3dBatBundleZipInWorker(
            threeDBatUploadPkg.sceneName,
            threeDBatUploadPkg.openlabelJson,
            specs,
            (msg) => {
              if (!cancelled) setPcdBuildStatus(msg);
            }
          );
          if (cancelled) return;
          const ab = await zipBlob.arrayBuffer();
          if (cancelled) return;
          broadcastPayloadToExtension({
            sceneName: threeDBatUploadPkg.sceneName,
            sourceFormat: result.sourceFormat,
            targetFormat: result.targetFormat,
            frameCount: threeDBatUploadPkg.includedFrames,
            cuboidCount,
            openlabelJson: threeDBatUploadPkg.openlabelJson,
            threeDBatZipBytes: new Uint8Array(ab),
            metadataJson: metaJson,
            syncedAt: new Date().toISOString(),
          });
          setPcdBuildStatus(
            `Đã tự động kèm trọn bộ 3D-BAT (${convertedCount} ASCII .pcd${cameraCount > 0 ? ` + ${cameraCount} ảnh` : ''}) sang Extension!`
          );
        }
      } catch (err) {
        if (!cancelled) {
          setPcdBuildError(err instanceof Error ? err.message : 'Không thể tự động đóng gói .PCD sang Extension.');
        }
      } finally {
        if (!cancelled) setIsBuildingPcdZip(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [result, hasPcdSources, cvatUploadPkg, threeDBatUploadPkg]);

  const handleRunConvert = () => {
    const timeStr = new Date().toLocaleTimeString('vi-VN');
    if (!rawInput.trim() && !(sourceFormat === 'kitti_tracking' && kittiTrackingMedia)) {
      setConvertFeedback({
        ok: false,
        text: 'Chưa có dữ liệu đầu vào. Hãy tải tệp hoặc chọn thư mục dữ liệu trước.',
        at: timeStr,
      });
      return;
    }
    const res = convertDataset(rawInput, sourceFormat, targetFormat, {
      kittiTrackingMedia,
      decimalPrecision: precision,
      calibrationProfile: calibMode === 'nuscenes_profile' ? NUSCENES_MINI_CALIBRATION : undefined,
      sidecarMetadataJson: sidecarInput.trim().length > 0 ? sidecarInput : undefined,
      cameraPoseSync,
    });
    onConvertResult(res);
    if (res.ok) {
      setConvertFeedback({
        ok: true,
        text: `Chuyển đổi thành công! Đã quy đổi ${res.accounting.converted}/${res.accounting.totalInput} đối tượng sang ${FORMAT_LABELS[targetFormat]} (${res.durationMs.toFixed(1)} ms).`,
        at: timeStr,
      });
    } else {
      setConvertFeedback({
        ok: false,
        text: `Chuyển đổi thất bại: ${res.accounting.errors[0]?.message ?? 'Kiểm tra lại dữ liệu đầu vào.'}`,
        at: timeStr,
      });
    }
  };

  const handleSwap = () => {
    const prevSource = sourceFormat;
    const prevTarget = targetFormat;
    onSourceFormatChange(prevTarget);
    onTargetFormatChange(prevSource);

    if (result?.ok && result.files.length >= 2) {
      onRawInputChange(result.files[0].content);
      onSidecarInputChange(result.files[1].content);
    } else {
      onSidecarInputChange('');
    }
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setUploadError(null);
    setUploadStatus(null);
    setConvertFeedback(null);
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsReadingArchive(true);
    setArchivePercent(5);
    setArchiveProgress(`Đang tiếp nhận ${files.length.toLocaleString()} tệp vào luồng đọc nền...`);
    try {
      const imported = await importFilesInWorker(files, (msg, pct) => {
        setArchiveProgress(msg);
        if (typeof pct === 'number') setArchivePercent(pct);
      });
      setArchivePercent(98);
      setArchiveProgress('Đang chuyển đổi & dựng xem trước...');
      await new Promise((r) => setTimeout(r, 16));
      setUploadStatus(`Đã tải lên hoàn tất (100%) — ${imported.summaryMessage}`);

      const nextSource = imported.detectedFormat ?? sourceFormat;
      if (imported.detectedFormat) {
        onSourceFormatChange(imported.detectedFormat);
      }
      const nextTarget =
        targetFormat === nextSource
          ? nextSource === 'nuscenes'
            ? 'kitti_tracking'
            : 'nuscenes'
          : targetFormat;
      if (nextTarget !== targetFormat) {
        onTargetFormatChange(nextTarget);
      }

      if (imported.scenes?.length) {
        setNuScenesList(imported.scenes);
        setSelectedSceneToken(imported.scenes[0]?.token ?? '');
      } else {
        setNuScenesList([]);
        setSelectedSceneToken('');
      }
      setHasPcdSources(imported.hasPcdSources);
      setPcdBuildStatus(null);
      setPcdBuildError(null);

      const nextSidecar = imported.sidecarJson ?? '';
      if (imported.rawText || imported.kittiTrackingMedia) {
        onRawInputChange(imported.rawText);
        onKittiTrackingMediaChange(imported.kittiTrackingMedia);
        onSidecarInputChange(nextSidecar);
        const autoRes = convertDataset(imported.rawText, nextSource, nextTarget, {
          kittiTrackingMedia: imported.kittiTrackingMedia,
          decimalPrecision: precision,
          calibrationProfile: calibMode === 'nuscenes_profile' ? NUSCENES_MINI_CALIBRATION : undefined,
          sidecarMetadataJson: nextSidecar.trim().length > 0 ? nextSidecar : undefined,
          cameraPoseSync,
        });
        onConvertResult(autoRes);
        if (autoRes.ok) {
          setConvertFeedback({
            ok: true,
            text: `Chuyển đổi thành công! Đã quy đổi ${autoRes.accounting.converted}/${autoRes.accounting.totalInput} đối tượng sang ${FORMAT_LABELS[nextTarget]} (${autoRes.durationMs.toFixed(1)} ms).`,
            at: new Date().toLocaleTimeString('vi-VN'),
          });
        }
      } else {
        onSidecarInputChange(nextSidecar);
      }
    } catch (err) {
      setUploadError(
        err instanceof Error
          ? err.message
          : 'Không thể đọc tệp tải lên. Kiểm tra định dạng JSON/TXT/ZIP.'
      );
    } finally {
      setIsReadingArchive(false);
      setArchiveProgress('');
      setArchivePercent(0);
    }
  };

  const handleNuSceneChange = async (token: string) => {
    setIsSwitchingScene(true);
    setUploadError(null);
    try {
      const isKitti = token.startsWith('kitti-tracking:');
      const nextSource = isKitti ? 'kitti_tracking' : 'nuscenes';
      const selected = isKitti
        ? await selectKittiTrackingSequence(token)
        : { rawText: await selectNuScenesSceneInWorker(token), media: undefined };
      const nextTarget = targetFormat === nextSource
        ? isKitti ? 'nuscenes' : 'kitti_tracking'
        : targetFormat;
      if (nextTarget !== targetFormat) {
        onTargetFormatChange(nextTarget);
      }
      setSelectedSceneToken(token);
      onRawInputChange(selected.rawText);
      onKittiTrackingMediaChange(selected.media);
      onSourceFormatChange(nextSource);
      onSidecarInputChange('');
      const autoRes = convertDataset(selected.rawText, nextSource, nextTarget, {
        kittiTrackingMedia: selected.media,
        decimalPrecision: precision,
        calibrationProfile: calibMode === 'nuscenes_profile' ? NUSCENES_MINI_CALIBRATION : undefined,
        cameraPoseSync,
      });
      onConvertResult(autoRes);
      if (autoRes.ok) {
        setConvertFeedback({
          ok: true,
          text: `Chuyển đổi thành công! Đã quy đổi ${autoRes.accounting.converted}/${autoRes.accounting.totalInput} đối tượng sang ${FORMAT_LABELS[nextTarget]} (${autoRes.durationMs.toFixed(1)} ms).`,
          at: new Date().toLocaleTimeString('vi-VN'),
        });
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Không thể chuyển scene.');
    } finally {
      setIsSwitchingScene(false);
    }
  };

  const handleSidecarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    onSidecarInputChange(text);
    e.target.value = '';
  };

  const triggerBlobDownload = (blob: Blob, filename: string, keepObjectUrl = false): string => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    if (!keepObjectUrl) {
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
    return url;
  };

  const downloadFile = (filename: string, content: string, mime: string) => {
    triggerBlobDownload(new Blob([content], { type: mime }), filename);
  };

  const handleDownloadZip = async () => {
    if (!result || !result.ok) return;
    const blob = await exportResultAsZip(result);
    triggerBlobDownload(blob, `${sourceFormat}_to_${targetFormat}_bundle.zip`);
  };

  const handleCopyCvatLabels = async () => {
    if (!cvatUploadPkg) return;
    await navigator.clipboard.writeText(cvatUploadPkg.labelsRawJson);
    setCopiedLabels(true);
    setTimeout(() => setCopiedLabels(false), 2000);
  };

  const handleDownloadCvatAnnotationsZip = async () => {
    if (!cvatUploadPkg) return;
    const blob = await exportCvatDatumaroZip(cvatUploadPkg.datumaroDefaultJson);
    triggerBlobDownload(blob, `cvat_annotations_${cvatUploadPkg.includedFrames}frames.zip`);
  };

  const handleDownloadCvatPointCloudsZip = async () => {
    if (!cvatUploadPkg) return;
    setPcdBuildError(null);
    setPcdBuildStatus('Đang chuẩn bị đóng gói .pcd...');
    setIsBuildingPcdZip(true);
    try {
      const { zipBlob, convertedCount, cameraCount } = await buildCvatPointCloudsZipInWorker(
        cvatUploadPkg.frameSpecs,
        (msg) => setPcdBuildStatus(msg)
      );
      const filename = `cvat_pointclouds_${convertedCount}frames.zip`;
      const url = triggerBlobDownload(zipBlob, filename, true);
      setLastPcdDownload({
        url,
        filename,
        sizeMb: (zipBlob.size / (1024 * 1024)).toFixed(1),
      });
      setPcdBuildStatus(
        `Đã tạo xong ${filename} (${convertedCount} .pcd${cameraCount > 0 ? ` + ${cameraCount} ảnh 6-Cam` : ''} · ${(zipBlob.size / (1024 * 1024)).toFixed(1)} MB).`
      );
    } catch (err) {
      setPcdBuildError(err instanceof Error ? err.message : 'Lỗi khi đóng gói point cloud.');
      setPcdBuildStatus(null);
    } finally {
      setIsBuildingPcdZip(false);
    }
  };

  const handleDownload3dBatBundleZip = async () => {
    if (!threeDBatUploadPkg) return;
    setPcdBuildError(null);
    setPcdBuildStatus('Đang chuyển đổi ASCII .pcd + 6-Cam + OpenLABEL cho 3D-BAT...');
    setIsBuildingPcdZip(true);
    try {
      const { zipBlob, convertedCount, cameraCount } = await build3dBatBundleZipInWorker(
        threeDBatUploadPkg.sceneName,
        threeDBatUploadPkg.openlabelJson,
        threeDBatUploadPkg.frameSpecs,
        (msg) => setPcdBuildStatus(msg)
      );
      const filename = `3dbat_${threeDBatUploadPkg.sceneName}_${convertedCount}frames.zip`;
      const url = triggerBlobDownload(zipBlob, filename, true);
      setLastPcdDownload({
        url,
        filename,
        sizeMb: (zipBlob.size / (1024 * 1024)).toFixed(1),
      });
      setPcdBuildStatus(
        `Đã tạo xong ${filename} (${convertedCount} ASCII .pcd${cameraCount > 0 ? ` + ${cameraCount} ảnh 6-Cam` : ''} + OpenLABEL JSON · ${(zipBlob.size / (1024 * 1024)).toFixed(1)} MB).`
      );
    } catch (err) {
      setPcdBuildError(err instanceof Error ? err.message : 'Lỗi khi đóng gói 3D-BAT.');
      setPcdBuildStatus(null);
    } finally {
      setIsBuildingPcdZip(false);
    }
  };

  const handleSyncToExtensionWithMedia = async (kind: 'cvat' | '3dbat') => {
    if (!result?.ok || !result.targetIr) return;
    const frameCount = result.targetIr.frames.length;
    const cuboidCount = result.targetIr.frames.reduce((s, f) => s + f.cuboids.length, 0);
    setPcdBuildError(null);

    if (kind === 'cvat' && cvatUploadPkg) {
      if (!hasPcdSources) {
        broadcastPayloadToExtension({
          sceneName: result.targetIr.sceneId || 'scene',
          sourceFormat: result.sourceFormat,
          targetFormat: result.targetFormat,
          frameCount,
          cuboidCount,
          cvatLabelsRawJson: cvatUploadPkg.labelsRawJson,
          cvatDatumaroDefaultJson: cvatUploadPkg.datumaroDefaultJson,
          metadataJson: result.files[1]?.content,
          syncedAt: new Date().toISOString(),
        });
        setPcdBuildStatus(
          'Đã đồng bộ nhãn CVAT 3D sang Extension! Mở biểu tượng Extension trên thanh trình duyệt để nạp trực tiếp vào Task/Job.'
        );
        return;
      }

      setIsBuildingPcdZip(true);
      setPcdBuildStatus('Đang chuẩn bị gói .PCD + ảnh 6-Cam để gửi sang Extension...');
      try {
        const { zipBlob, convertedCount, cameraCount } = await buildCvatPointCloudsZipInWorker(
          cvatUploadPkg.frameSpecs,
          (msg) => setPcdBuildStatus(msg)
        );
        const ab = await zipBlob.arrayBuffer();
        broadcastPayloadToExtension({
          sceneName: result.targetIr.sceneId || 'scene',
          sourceFormat: result.sourceFormat,
          targetFormat: result.targetFormat,
          frameCount: cvatUploadPkg.includedFrames,
          cuboidCount,
          cvatLabelsRawJson: cvatUploadPkg.labelsRawJson,
          cvatDatumaroDefaultJson: cvatUploadPkg.datumaroDefaultJson,
          cvatMediaZipBytes: new Uint8Array(ab),
          metadataJson: result.files[1]?.content,
          syncedAt: new Date().toISOString(),
        });
        setPcdBuildStatus(
          `Đã gửi xong toàn bộ ${convertedCount} .pcd${cameraCount > 0 ? ` + ${cameraCount} ảnh` : ''} + nhãn CVAT sang Extension! Hãy mở Side Panel Extension để nạp thẳng vào CVAT 3D.`
        );
      } catch (err) {
        setPcdBuildError(err instanceof Error ? err.message : 'Lỗi gửi dữ liệu sang Extension.');
        setPcdBuildStatus(null);
      } finally {
        setIsBuildingPcdZip(false);
      }
      return;
    }

    if (kind === '3dbat' && threeDBatUploadPkg) {
      if (!hasPcdSources) {
        broadcastPayloadToExtension({
          sceneName: threeDBatUploadPkg.sceneName,
          sourceFormat: result.sourceFormat,
          targetFormat: result.targetFormat,
          frameCount: threeDBatUploadPkg.includedFrames,
          cuboidCount,
          openlabelJson: threeDBatUploadPkg.openlabelJson,
          metadataJson: result.files[1]?.content,
          syncedAt: new Date().toISOString(),
        });
        setPcdBuildStatus(
          'Đã đồng bộ nhãn OpenLABEL sang Extension! Mở biểu tượng Extension trên trang 3D-BAT để tiêm thẳng.'
        );
        return;
      }

      setIsBuildingPcdZip(true);
      setPcdBuildStatus('Đang chuẩn bị gói 3D-BAT (.pcd + 6-Cam) để gửi sang Extension...');
      try {
        const { zipBlob, convertedCount, cameraCount } = await build3dBatBundleZipInWorker(
          threeDBatUploadPkg.sceneName,
          threeDBatUploadPkg.openlabelJson,
          threeDBatUploadPkg.frameSpecs,
          (msg) => setPcdBuildStatus(msg)
        );
        const ab = await zipBlob.arrayBuffer();
        broadcastPayloadToExtension({
          sceneName: threeDBatUploadPkg.sceneName,
          sourceFormat: result.sourceFormat,
          targetFormat: result.targetFormat,
          frameCount: threeDBatUploadPkg.includedFrames,
          cuboidCount,
          openlabelJson: threeDBatUploadPkg.openlabelJson,
          threeDBatZipBytes: new Uint8Array(ab),
          metadataJson: result.files[1]?.content,
          syncedAt: new Date().toISOString(),
        });
        setPcdBuildStatus(
          `Đã gửi xong gói 3D-BAT (${convertedCount} ASCII .pcd${cameraCount > 0 ? ` + ${cameraCount} ảnh` : ''}) sang Extension!`
        );
      } catch (err) {
        setPcdBuildError(err instanceof Error ? err.message : 'Lỗi gửi gói 3D-BAT sang Extension.');
        setPcdBuildStatus(null);
      } finally {
        setIsBuildingPcdZip(false);
      }
    }
  };

  const handleAttachMediaAndDownload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0 || (!cvatUploadPkg && !threeDBatUploadPkg)) return;
    setPcdBuildError(null);
    setIsBuildingPcdZip(true);
    setPcdBuildStatus('Đang lập chỉ mục thư mục LIDAR_TOP & CAM...');
    try {
      const attached = await attachMediaSourcesInWorker(files, (msg) => setPcdBuildStatus(msg));
      if (attached.pcdCount === 0) {
        throw new Error(
          'Không tìm thấy tệp .pcd.bin nào trong thư mục/ZIP vừa chọn. Hãy chọn thư mục "nuscenes" hoặc "samples".'
        );
      }
      setHasPcdSources(true);

      if (threeDBatUploadPkg) {
        const { zipBlob, convertedCount, cameraCount } = await build3dBatBundleZipInWorker(
          threeDBatUploadPkg.sceneName,
          threeDBatUploadPkg.openlabelJson,
          threeDBatUploadPkg.frameSpecs,
          (msg) => setPcdBuildStatus(msg)
        );
        const filename = `3dbat_${threeDBatUploadPkg.sceneName}_${convertedCount}frames.zip`;
        const url = triggerBlobDownload(zipBlob, filename, true);
        setLastPcdDownload({
          url,
          filename,
          sizeMb: (zipBlob.size / (1024 * 1024)).toFixed(1),
        });
        setPcdBuildStatus(
          `Đã tạo xong ${filename} (${convertedCount} ASCII .pcd${cameraCount > 0 ? ` + ${cameraCount} ảnh 6-Cam` : ''} + OpenLABEL JSON · ${(zipBlob.size / (1024 * 1024)).toFixed(1)} MB).`
        );
        return;
      }

      if (cvatUploadPkg) {
        const { zipBlob, convertedCount, cameraCount } = await buildCvatPointCloudsZipInWorker(
          cvatUploadPkg.frameSpecs,
          (msg) => setPcdBuildStatus(msg)
        );
        const filename = `cvat_pointclouds_${convertedCount}frames.zip`;
        const url = triggerBlobDownload(zipBlob, filename, true);
        setLastPcdDownload({
          url,
          filename,
          sizeMb: (zipBlob.size / (1024 * 1024)).toFixed(1),
        });
        setPcdBuildStatus(
          `Đã tạo xong ${filename} (${convertedCount} .pcd${cameraCount > 0 ? ` + ${cameraCount} ảnh 6-Cam` : ''} · ${(zipBlob.size / (1024 * 1024)).toFixed(1)} MB).`
        );
      }
    } catch (err) {
      setPcdBuildError(err instanceof Error ? err.message : 'Không thể nạp và đóng gói .pcd.');
      setPcdBuildStatus(null);
    } finally {
      setIsBuildingPcdZip(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-slate-900">
          Chuyển đổi nhãn 3D hai chiều
        </h1>
        <p className="text-[13.5px] text-slate-600">
          Đi qua trạm trung gian Canonical IR · Giữ nguyên hình học 3D, góc xoay, ID và phần thiếu qua metadata
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Control Rail */}
        <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div>
            <h2 className="text-base font-bold text-slate-900">Thiết lập chuyển đổi</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Chọn định dạng nguồn, định dạng đích và nạp dữ liệu.
            </p>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Định dạng nguồn (Đầu vào)
              </label>
              <select
                value={sourceFormat}
                onChange={(e) => {
                  const next = e.target.value as FormatId;
                  onSourceFormatChange(next);
                  setNuScenesList([]);
                  setHasPcdSources(false);
                }}
                className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2 bg-slate-50 text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
              >
                {FORMAT_OPTIONS.map((fmt) => (
                  <option key={fmt} value={fmt}>
                    {FORMAT_LABELS[fmt]}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex justify-center">
              <button
                type="button"
                onClick={handleSwap}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-blue-700 bg-slate-50 border border-slate-200 hover:border-blue-300 rounded-lg transition-colors cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 text-blue-600" />
                <span>Đảo chiều nguồn ↔ đích</span>
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Định dạng đích (Đầu ra)
              </label>
              <select
                value={targetFormat}
                onChange={(e) => onTargetFormatChange(e.target.value as FormatId)}
                className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2 bg-slate-50 text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
              >
                {FORMAT_OPTIONS.map((fmt) => (
                  <option key={fmt} value={fmt}>
                    {FORMAT_LABELS[fmt]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Data Import Section */}
          <div className="space-y-3 pt-4 border-t border-slate-200">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-800">Nạp dữ liệu thực tế</span>
              {rawInput.trim().length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onRawInputChange('');
                    onSidecarInputChange('');
                    setNuScenesList([]);
                    setSelectedSceneToken('');
                    setHasPcdSources(false);
                    setUploadStatus(null);
                    setUploadError(null);
                    setConvertFeedback(null);
                  }}
                  className="text-slate-500 hover:text-rose-600 font-medium cursor-pointer"
                >
                  Xóa dữ liệu
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <label
                className={`flex flex-col items-center justify-center gap-1.5 py-3 px-3 rounded-lg border border-dashed border-slate-300 text-slate-700 font-medium transition-colors text-center ${
                  isReadingArchive
                    ? 'opacity-60 pointer-events-none bg-slate-50'
                    : 'hover:border-blue-500 hover:bg-blue-50/40 cursor-pointer'
                }`}
              >
                {isReadingArchive ? (
                  <Loader2 className="w-4 h-4 text-blue-600 animate-spin" />
                ) : (
                  <FileUp className="w-4 h-4 text-blue-600" />
                )}
                <span>{isReadingArchive ? `Đang tải ${archivePercent}%` : 'Tải tệp / .ZIP'}</span>
                <input
                  type="file"
                  accept=".json,.txt,.zip"
                  multiple
                  disabled={isReadingArchive}
                  onClick={(e) => {
                    e.currentTarget.value = '';
                  }}
                  onChange={handleFilesSelected}
                  className="hidden"
                />
              </label>

              <label
                className={`flex flex-col items-center justify-center gap-1.5 py-3 px-3 rounded-lg border border-dashed border-slate-300 text-slate-700 font-medium transition-colors text-center ${
                  isReadingArchive
                    ? 'opacity-60 pointer-events-none bg-slate-50'
                    : 'hover:border-blue-500 hover:bg-blue-50/40 cursor-pointer'
                }`}
              >
                {isReadingArchive ? (
                  <Loader2 className="w-4 h-4 text-blue-600 animate-spin" />
                ) : (
                  <FolderOpen className="w-4 h-4 text-blue-600" />
                )}
                <span>{isReadingArchive ? `Đang tải ${archivePercent}%` : 'Chọn thư mục'}</span>
                <input
                  type="file"
                  webkitdirectory=""
                  disabled={isReadingArchive}
                  onClick={(e) => {
                    e.currentTarget.value = '';
                  }}
                  onChange={handleFilesSelected}
                  className="hidden"
                />
              </label>
            </div>

            {isReadingArchive && (
              <UploadProgressBar
                percent={archivePercent}
                message={archiveProgress || 'Đang xử lý dữ liệu trong luồng nền...'}
              />
            )}
            {uploadStatus && (
              <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>{uploadStatus}</span>
              </p>
            )}
            {uploadError && (
              <p className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-3.5 py-2.5">
                {uploadError}
              </p>
            )}

            {nuScenesList.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-xs">
                  <label className="font-semibold text-slate-700">
                    {nuScenesList[0].token.startsWith('kitti-tracking:') ? 'Chọn sequence KITTI' : 'Chọn Scene nuScenes'} ({nuScenesList.length})
                  </label>
                  {isSwitchingScene && (
                    <span className="text-[11px] text-blue-600 font-medium">Đang tải...</span>
                  )}
                </div>
                <select
                  value={selectedSceneToken}
                  disabled={isSwitchingScene}
                  onChange={(e) => handleNuSceneChange(e.target.value)}
                  className="w-full text-xs font-mono border border-slate-200 rounded-lg px-3 py-2 bg-slate-50 text-slate-900 disabled:opacity-60"
                >
                  {nuScenesList.map((s) => (
                    <option key={s.token} value={s.token}>
                      {s.name}{s.nbrSamples > 0 ? ` (${s.nbrSamples} frame)` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Collapsible Calibration Options */}
          <div className="pt-3 border-t border-slate-200 space-y-3">
            <button
              type="button"
              onClick={() => setShowAdvancedOptions((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-semibold text-slate-700 hover:text-slate-950 cursor-pointer"
            >
              <span>Tùy chọn hiệu chuẩn &amp; độ chính xác</span>
              {showAdvancedOptions ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
            </button>

            {showAdvancedOptions && (
              <div className="space-y-3 pt-1">
                <div>
                  <label className="block text-xs text-slate-600 mb-1">
                    Nguồn Calibration &amp; Pose
                  </label>
                  <select
                    value={calibMode}
                    onChange={(e) =>
                      setCalibMode(e.target.value as 'nuscenes_profile' | 'none')
                    }
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 bg-slate-50 text-slate-900"
                  >
                    <option value="nuscenes_profile">Profile nuScenes Mini (khi tệp thiếu)</option>
                    <option value="none">Chỉ dùng trong tệp (từ chối nếu thiếu)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-slate-600 mb-1">
                    Số chữ số thập phân xuất ra
                  </label>
                  <select
                    value={precision}
                    onChange={(e) => setPrecision(Number(e.target.value))}
                    className="w-full text-xs font-mono border border-slate-200 rounded-lg px-3 py-2 bg-slate-50 text-slate-900"
                  >
                    <option value={6}>6 chữ số thập phân (Khuyên dùng)</option>
                    <option value={4}>4 chữ số thập phân</option>
                    <option value={2}>2 chữ số (giới hạn devkit cũ)</option>
                  </select>
                </div>

                {targetFormat === 'kitti_tracking' && (
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">
                      Mốc thời gian quy đổi sang KITTI
                    </label>
                    <select
                      value={cameraPoseSync}
                      onChange={(e) =>
                        setCameraPoseSync(e.target.value as 'camera_timestamp' | 'lidar_timestamp')
                      }
                      className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 bg-slate-50 text-slate-900"
                    >
                      <option value="lidar_timestamp">
                        1 mốc chuẩn LiDAR duy nhất (Mặc định)
                      </option>
                      <option value="camera_timestamp">
                        Đồng bộ thêm mốc thời gian Camera (khớp ảnh 2D)
                      </option>
                    </select>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Collapsible Raw Data Editor */}
          <div className="pt-3 border-t border-slate-200 space-y-2.5">
            <button
              type="button"
              onClick={() => setShowRawPayloads((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-semibold text-slate-700 hover:text-slate-950 cursor-pointer"
            >
              <span>
                Xem / dán dữ liệu thô{' '}
                <span className="font-mono text-slate-500 font-normal">
                  ({(rawInput.length / 1024).toFixed(1)} KB)
                </span>
              </span>
              {showRawPayloads ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
            </button>

            {showRawPayloads && (
              <div className="space-y-3 pt-1">
                {rawInput.length > TEXT_PREVIEW_CAP ? (
                  <textarea
                    readOnly
                    value={`${rawInput.slice(0, TEXT_PREVIEW_CAP)}\n\n... [Đã rút gọn bản xem trước để giữ mượt trình duyệt]`}
                    rows={6}
                    spellCheck={false}
                    className="w-full text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-700 focus:outline-none"
                  />
                ) : (
                  <textarea
                    value={rawInput}
                    onChange={(e) => onRawInputChange(e.target.value)}
                    rows={6}
                    spellCheck={false}
                    placeholder="Dán nội dung JSON hoặc TXT..."
                    className="w-full text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
                  />
                )}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-600">Metadata đi kèm (chuyển ngược)</span>
                    <label className="text-blue-600 hover:text-blue-700 font-semibold cursor-pointer">
                      Tải file
                      <input
                        type="file"
                        accept=".json"
                        onChange={handleSidecarUpload}
                        className="hidden"
                      />
                    </label>
                  </div>
                  <textarea
                    value={
                      sidecarInput.length > TEXT_PREVIEW_CAP
                        ? `${sidecarInput.slice(0, TEXT_PREVIEW_CAP)}\n... [Đã rút gọn]`
                        : sidecarInput
                    }
                    readOnly={sidecarInput.length > TEXT_PREVIEW_CAP}
                    onChange={(e) => onSidecarInputChange(e.target.value)}
                    rows={3}
                    spellCheck={false}
                    placeholder="Để trống khi chuyển xuôi lần đầu..."
                    className="w-full text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-900"
                  />
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleRunConvert}
            className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
          >
            Thực hiện chuyển đổi
          </button>

          {convertFeedback && (
            <div
              className={`rounded-lg px-3.5 py-2.5 text-xs border flex items-start gap-2 ${
                convertFeedback.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
              role="status"
            >
              {convertFeedback.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              )}
              <div className="space-y-0.5">
                <p className="font-medium leading-snug">{convertFeedback.text}</p>
                <p className="text-[11px] opacity-75 font-mono">Cập nhật lúc {convertFeedback.at}</p>
              </div>
            </div>
          )}
        </aside>

        {/* Right Content Column */}
        <div className="lg:col-span-8 space-y-6">
          {!result ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 sm:p-14 text-center space-y-5">
              <div className="space-y-2 max-w-lg mx-auto">
                <h3 className="text-lg font-bold text-slate-900">
                  Nạp bộ dữ liệu thực tế để bắt đầu chuyển đổi
                </h3>
                <p className="text-[13.5px] text-slate-600 leading-relaxed">
                  Hỗ trợ thư mục <code className="font-mono text-slate-800">nuScenes (v1.0-mini / full)</code>, tệp nén <code className="font-mono text-slate-800">.zip / .tar</code>, nhãn <code className="font-mono text-slate-800">KITTI Tracking (.txt + calib)</code>, <code className="font-mono text-slate-800">CVAT 3D</code> hoặc <code className="font-mono text-slate-800">3D-BAT</code>.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3">
                <label
                  className={`inline-flex items-center gap-2 px-5 py-2.5 bg-blue-600 text-white text-[13.5px] font-semibold rounded-lg transition-colors ${
                    isReadingArchive ? 'opacity-70 pointer-events-none' : 'hover:bg-blue-700 cursor-pointer'
                  }`}
                >
                  {isReadingArchive ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <FileUp className="w-4 h-4" />
                  )}
                  <span>{isReadingArchive ? `Đang tải ${archivePercent}%...` : 'Tải tệp / .ZIP'}</span>
                  <input
                    type="file"
                    accept=".json,.txt,.zip"
                    multiple
                    disabled={isReadingArchive}
                    onClick={(e) => {
                      e.currentTarget.value = '';
                    }}
                    onChange={handleFilesSelected}
                    className="hidden"
                  />
                </label>

                <label
                  className={`inline-flex items-center gap-2 px-5 py-2.5 bg-white border border-slate-200 text-slate-800 text-[13.5px] font-semibold rounded-lg transition-colors ${
                    isReadingArchive ? 'opacity-70 pointer-events-none' : 'hover:border-blue-500 hover:bg-slate-50 cursor-pointer'
                  }`}
                >
                  {isReadingArchive ? (
                    <Loader2 className="w-4 h-4 text-blue-600 animate-spin" />
                  ) : (
                    <FolderOpen className="w-4 h-4 text-blue-600" />
                  )}
                  <span>{isReadingArchive ? `Đang tải ${archivePercent}%...` : 'Chọn thư mục dữ liệu'}</span>
                  <input
                    type="file"
                    webkitdirectory=""
                    disabled={isReadingArchive}
                    onClick={(e) => {
                      e.currentTarget.value = '';
                    }}
                    onChange={handleFilesSelected}
                    className="hidden"
                  />
                </label>
              </div>

              {isReadingArchive && (
                <div className="max-w-md mx-auto">
                  <UploadProgressBar
                    percent={archivePercent}
                    message={archiveProgress || 'Đang đọc và phân tích dữ liệu...'}
                  />
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Summary Metrics Card */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    {result.ok ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
                    )}
                    <span className="text-base font-bold text-slate-900">
                      {result.ok
                        ? `Chuyển đổi thành công: ${FORMAT_LABELS[result.sourceFormat]} → ${FORMAT_LABELS[result.targetFormat]}`
                        : 'Chuyển đổi bị từ chối do lỗi dữ liệu'}
                    </span>
                  </div>
                  <span className="text-xs font-mono text-slate-500 tabular-nums">
                    {result.durationMs.toFixed(1)} ms
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 pt-3.5 border-t border-slate-200">
                  <div>
                    <div className="text-xs text-slate-500">Đầu vào</div>
                    <div className="text-xl font-bold font-mono text-slate-900 tabular-nums mt-0.5">
                      {result.accounting.totalInput}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Đã chuyển</div>
                    <div className="text-xl font-bold font-mono text-emerald-600 tabular-nums mt-0.5">
                      {result.accounting.converted}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Giản lược đích</div>
                    <div className="text-xl font-bold font-mono text-amber-600 tabular-nums mt-0.5">
                      {result.accounting.simplified}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Giữ qua metadata</div>
                    <div className="text-xl font-bold font-mono text-blue-600 tabular-nums mt-0.5">
                      {result.accounting.preservedViaMetadata}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Lỗi / Từ chối</div>
                    <div className="text-xl font-bold font-mono text-rose-600 tabular-nums mt-0.5">
                      {result.accounting.rejected + result.accounting.errors.length}
                    </div>
                  </div>
                </div>

                {result.accounting.errors.length > 0 && (
                  <div className="pt-3 border-t border-slate-200 space-y-2">
                    {result.accounting.errors.map((err, i) => (
                      <div
                        key={i}
                        className="flex items-start gap-2.5 text-[13px] text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-4 py-2.5"
                      >
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                        <div>
                          <span className="font-mono font-semibold mr-1.5 text-rose-700">[{err.code}]</span>
                          <span>{err.message}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {result.accounting.warnings.length > 0 && (
                  <div className="pt-3 border-t border-slate-200 space-y-2 max-h-[160px] overflow-y-auto">
                    {Array.from(
                      result.accounting.warnings
                        .reduce((acc, w) => {
                          const key = `${w.code}::${w.message}`;
                          const existing = acc.get(key);
                          if (existing) existing.count += 1;
                          else acc.set(key, { code: w.code, message: w.message, count: 1 });
                          return acc;
                        }, new Map<string, { code: string; message: string; count: number }>())
                        .values()
                    ).map((w, i) => (
                      <div
                        key={i}
                        className="flex items-start justify-between gap-2 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2"
                      >
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                          <div>
                            <span className="font-mono font-semibold mr-1.5 text-amber-800">[{w.code}]</span>
                            <span>{w.message}</span>
                          </div>
                        </div>
                        {w.count > 1 && (
                          <span className="font-mono font-semibold shrink-0 text-amber-700">×{w.count}</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Geometry Preview Viewport */}
              {result.ok && (
                <Viewport3D
                  sourceIr={result.sourceIr}
                  targetIr={result.targetIr}
                  selectedObjectId={selectedObjId}
                  onSelectObject={setSelectedObjId}
                />
              )}

              {/* Export Bundle for CVAT 3D */}
              {result.ok && cvatUploadPkg && (
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-[15px] font-bold text-slate-900">
                        <Box className="w-4 h-4 text-blue-600" />
                        <span>Xuất bộ tệp nạp thẳng lên CVAT 3D thật (app.cvat.ai)</span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Tự chuyển .pcd.bin → .pcd, đính kèm đủ 6 góc ảnh camera và đóng gói Datumaro 3D ZIP.
                      </p>
                    </div>

                    <span className="text-xs font-mono bg-blue-50 border border-blue-200 text-blue-700 rounded-lg px-3 py-1.5">
                      Toàn bộ scene ({cvatUploadPkg.totalFrames} frame)
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleCopyCvatLabels}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-800 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      {copiedLabels ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-slate-500" />
                      )}
                      <span>{copiedLabels ? 'Đã copy Labels Raw' : '1. Copy Labels Raw JSON'}</span>
                    </button>

                    {hasPcdSources ? (
                      <button
                        type="button"
                        disabled={isBuildingPcdZip}
                        onClick={handleDownloadCvatPointCloudsZip}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-500 text-white rounded-lg cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                      >
                        <Archive className="w-3.5 h-3.5" />
                        <span>
                          {isBuildingPcdZip
                            ? 'Đang đóng gói .pcd + ảnh...'
                            : `2. Tải .PCD + Ảnh Camera (${cvatUploadPkg.includedFrames}f .zip)`}
                        </span>
                      </button>
                    ) : (
                      <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg cursor-pointer whitespace-nowrap">
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>
                          {isBuildingPcdZip
                            ? 'Đang đóng gói .pcd + ảnh...'
                            : '2. Chọn samples/ để tải .PCD + Ảnh'}
                        </span>
                        <input
                          type="file"
                          webkitdirectory=""
                          onClick={(e) => {
                            e.currentTarget.value = '';
                          }}
                          onChange={handleAttachMediaAndDownload}
                          className="hidden"
                        />
                      </label>
                    )}

                    <button
                      type="button"
                      onClick={handleDownloadCvatAnnotationsZip}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>3. Tải Annotations Datumaro (.zip)</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBuildingPcdZip}
                      onClick={() => handleSyncToExtensionWithMedia('cvat')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-500 text-white rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>
                        {hasPcdSources
                          ? 'Gửi .PCD + Nhãn sang Extension'
                          : 'Gửi nhãn sang Extension'}
                      </span>
                    </button>
                  </div>

                  {!hasPcdSources && (
                    <p className="text-xs text-amber-700">
                      Bấm nút (2) để chọn thư mục &quot;samples&quot; (hoặc &quot;nuscenes&quot;), hệ thống tự đóng gói .pcd và ảnh.
                    </p>
                  )}
                  {pcdBuildStatus && (
                    <p className="text-xs text-blue-700">{pcdBuildStatus}</p>
                  )}
                  {lastPcdDownload && (
                    <div className="flex items-center gap-2 text-xs bg-blue-50 border border-blue-200 rounded-lg px-3.5 py-2">
                      <Download className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      <a
                        href={lastPcdDownload.url}
                        download={lastPcdDownload.filename}
                        className="text-blue-700 hover:text-blue-900 underline font-medium"
                      >
                        Lưu {lastPcdDownload.filename} ({lastPcdDownload.sizeMb} MB)
                      </a>
                    </div>
                  )}
                  {pcdBuildError && (
                    <p className="text-xs text-rose-700">{pcdBuildError}</p>
                  )}
                </div>
              )}

              {/* Export Bundle for 3D-BAT */}
              {result.ok && threeDBatUploadPkg && (
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-[15px] font-bold text-slate-900">
                        <Box className="w-4 h-4 text-emerald-600" />
                        <span>Xuất bộ tệp nạp vào 3D-BAT (OpenLABEL)</span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Tự chuyển .pcd.bin → ASCII .pcd, gom 6 góc camera và nhãn OpenLABEL vào cấu trúc input/.
                      </p>
                    </div>

                    <span className="text-xs font-mono bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-lg px-3 py-1.5">
                      Toàn bộ scene ({threeDBatUploadPkg.totalFrames} frame)
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        downloadFile(
                          `${threeDBatUploadPkg.sceneName}_openlabel.json`,
                          threeDBatUploadPkg.openlabelJson,
                          'application/json'
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-800 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5 text-slate-500" />
                      <span>1. Tải Nhãn OpenLABEL ({threeDBatUploadPkg.includedFrames}f .json)</span>
                    </button>

                    {hasPcdSources ? (
                      <button
                        type="button"
                        disabled={isBuildingPcdZip}
                        onClick={handleDownload3dBatBundleZip}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-500 text-white rounded-lg cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                      >
                        <Archive className="w-3.5 h-3.5" />
                        <span>
                          {isBuildingPcdZip
                            ? 'Đang đóng gói ASCII .pcd + 6-Cam...'
                            : `2. Tải Gói 3D-BAT Đầy Đủ (${threeDBatUploadPkg.includedFrames}f .zip)`}
                        </span>
                      </button>
                    ) : (
                      <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg cursor-pointer whitespace-nowrap">
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>
                          {isBuildingPcdZip
                            ? 'Đang đóng gói ASCII .pcd + 6-Cam...'
                            : '2. Chọn samples/ để tải gói 3D-BAT (.zip)'}
                        </span>
                        <input
                          type="file"
                          webkitdirectory=""
                          onClick={(e) => {
                            e.currentTarget.value = '';
                          }}
                          onChange={handleAttachMediaAndDownload}
                          className="hidden"
                        />
                      </label>
                    )}
                    <button
                      type="button"
                      disabled={isBuildingPcdZip}
                      onClick={() => handleSyncToExtensionWithMedia('3dbat')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-500 text-white rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>
                        {hasPcdSources
                          ? 'Gửi Gói 3D-BAT sang Extension'
                          : 'Gửi OpenLABEL sang Extension'}
                      </span>
                    </button>
                  </div>

                  {pcdBuildStatus && (
                    <p className="text-xs text-blue-700">{pcdBuildStatus}</p>
                  )}
                  {lastPcdDownload && (
                    <div className="flex items-center gap-2 text-xs bg-blue-50 border border-blue-200 rounded-lg px-3.5 py-2">
                      <Download className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      <a
                        href={lastPcdDownload.url}
                        download={lastPcdDownload.filename}
                        className="text-blue-700 hover:text-blue-900 underline font-medium"
                      >
                        Lưu {lastPcdDownload.filename} ({lastPcdDownload.sizeMb} MB)
                      </a>
                    </div>
                  )}
                  {pcdBuildError && (
                    <p className="text-xs text-rose-700">{pcdBuildError}</p>
                  )}
                </div>
              )}

              {/* Output Payloads & Field Disposition Table */}
              {result.ok && result.files.length >= 2 && (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center p-0.5 bg-slate-100 rounded-lg text-xs">
                      <button
                        type="button"
                        onClick={() => setOutputTab('target')}
                        className={`px-3 py-1.5 rounded-md font-medium whitespace-nowrap cursor-pointer transition-colors ${
                          outputTab === 'target'
                            ? 'bg-white text-slate-900 font-semibold shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Nhãn chuẩn ({result.files[0].filename})
                      </button>
                      <button
                        type="button"
                        onClick={() => setOutputTab('metadata')}
                        className={`px-3 py-1.5 rounded-md font-medium whitespace-nowrap cursor-pointer transition-colors ${
                          outputTab === 'metadata'
                            ? 'bg-white text-slate-900 font-semibold shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Metadata phần thiếu
                      </button>
                      <button
                        type="button"
                        onClick={() => setOutputTab('disposition')}
                        className={`px-3 py-1.5 rounded-md font-medium whitespace-nowrap cursor-pointer transition-colors ${
                          outputTab === 'disposition'
                            ? 'bg-white text-slate-900 font-semibold shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Chính sách trường
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          downloadFile(
                            result.files[0].filename,
                            result.files[0].content,
                            result.files[0].mimeType
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5 text-slate-500" />
                        <span>Tải nhãn</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadZip}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                      >
                        <Archive className="w-3.5 h-3.5" />
                        <span>Tải gói .ZIP</span>
                      </button>
                    </div>
                  </div>

                  {outputTab === 'disposition' ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-[13px] text-left">
                        <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                          <tr>
                            <th className="px-5 py-3 font-semibold">Trường dữ liệu</th>
                            <th className="px-5 py-3 font-semibold">Cơ chế xử lý</th>
                            <th className="px-5 py-3 font-semibold">Chi tiết kỹ thuật</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {result.accounting.fieldDisposition.map((fd) => (
                            <tr key={fd.field} className="hover:bg-slate-50/70">
                              <td className="px-5 py-3 font-medium text-slate-900 whitespace-nowrap">
                                {fd.field}
                              </td>
                              <td className="px-5 py-3 whitespace-nowrap">
                                <span
                                  className={`font-semibold ${
                                    fd.status === 'direct'
                                      ? 'text-emerald-700'
                                      : fd.status === 'metadata'
                                        ? 'text-blue-700'
                                        : 'text-rose-700'
                                  }`}
                                >
                                  {fd.status === 'direct'
                                    ? 'Giữ trực tiếp trong nhãn chuẩn'
                                    : fd.status === 'metadata'
                                      ? 'Bảo toàn qua metadata'
                                      : 'Không biểu diễn được'}
                                </span>
                              </td>
                              <td className="px-5 py-3 text-slate-600">{fd.note}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    (() => {
                      const outText =
                        outputTab === 'target' ? result.files[0].content : result.files[1].content;
                      const isTruncated = outText.length > TEXT_PREVIEW_CAP;
                      return (
                        <div>
                          {isTruncated && (
                            <div className="px-5 py-2 bg-slate-50 border-b border-slate-200 text-xs font-mono text-slate-500">
                              Hiển thị 60 KB đầu / {(outText.length / 1024).toFixed(0)} KB — bấm &quot;Tải nhãn&quot; hoặc &quot;Tải gói .ZIP&quot; để xuất đủ.
                            </div>
                          )}
                          <pre className="p-5 text-xs font-mono text-slate-800 bg-slate-50 max-h-[260px] overflow-auto leading-relaxed">
                            {isTruncated
                              ? `${outText.slice(0, TEXT_PREVIEW_CAP)}\n\n... [Đã rút gọn bản xem trước]`
                              : outText}
                          </pre>
                        </div>
                      );
                    })()
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
