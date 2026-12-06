import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Crosshair,
  Eye,
  FileUp,
  Focus,
  FolderOpen,
  Loader2,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import { UploadProgressBar } from './UploadProgressBar';
import { FORMAT_LABELS } from '../core/converter';
import {
  quatAngularDistance,
  quatRotateVec,
  quatToEulerXYZ,
  quatToYawZ,
  transformPointSE3,
} from '../core/math3d';
import { NuScenesSceneSummary } from '../core/nuscenesDirectoryLoader';
import { NUSCENES_MINI_CALIBRATION } from '../core/sampleData';
import {
  LoadedSimulationData,
  estimateKittiGroundZ,
  loadSampleIntoAppSimulator,
  SimulatorAppMode,
} from '../core/simulatorLoader';
import {
  importFilesInWorker,
  selectKittiTrackingSequence,
  selectNuScenesSceneInWorker,
} from '../core/workerImportClient';
import { ConversionResult, FormatId, KittiTrackingMedia, TransformSE3 } from '../core/types';
import { CameraProjectionView } from './CameraProjectionView';
import { OrthoTriView } from './OrthoTriView';
import { SimulatorOverlayMode, ThreeLidarCanvas } from './ThreeLidarCanvas';
import { Viewport3D } from './Viewport3D';

interface AppSimulatorViewProps {
  workspaceRawInput: string;
  workspaceSourceFormat: FormatId;
  workspaceResult: ConversionResult | null;
  workspaceKittiTrackingMedia?: KittiTrackingMedia;
}

const TEXT_PREVIEW_CAP = 60_000;

const CLASS_VI_NAMES: Record<string, string> = {
  car: 'Ô tô con',
  truck: 'Xe tải',
  bus: 'Xe buýt',
  trailer: 'Rơ-moóc',
  construction: 'Xe công trình',
  pedestrian: 'Người đi bộ',
  cyclist: 'Người đi xe đạp',
  motorcycle: 'Xe máy',
  barrier: 'Rào chắn',
  traffic_cone: 'Cọc tiêu',
  pushable_pullable: 'Vật đẩy/kéo',
  bicycle_rack: 'Giá để xe đạp',
  animal: 'Động vật',
  other: 'Đối tượng khác',
};

const CLASS_ACCENT_HEX: Record<string, string> = {
  car: '#38bdf8',
  truck: '#f59e0b',
  bus: '#a855f7',
  trailer: '#f97316',
  construction: '#eab308',
  pedestrian: '#f43f5e',
  cyclist: '#22c55e',
  motorcycle: '#10b981',
  barrier: '#94a3b8',
  traffic_cone: '#fbbf24',
  pushable_pullable: '#ec4899',
  bicycle_rack: '#14b8a6',
  animal: '#fb7185',
  other: '#64748b',
};

function describeEgoAxisLabel(vecInEgo: [number, number, number]): string {
  const [ex, ey, ez] = vecInEgo;
  const ax = Math.abs(ex);
  const ay = Math.abs(ey);
  const az = Math.abs(ez);
  if (ax >= ay && ax >= az && ax > 0.7) {
    return ex >= 0 ? 'Mũi Ego' : 'Đuôi Ego';
  }
  if (ay >= ax && ay >= az && ay > 0.7) {
    return ey >= 0 ? 'Trái Ego' : 'Phải Ego';
  }
  if (az > 0.7) {
    return ez >= 0 ? 'Lên' : 'Xuống';
  }
  const yawDeg = ((Math.atan2(ey, ex) * 180) / Math.PI).toFixed(0);
  return `${yawDeg}° Ego`;
}

function getLidarAxisSemantics(lidarCalib?: TransformSE3): {
  xDir: string;
  yDir: string;
  zDir: string;
} {
  const rot = lidarCalib?.rotation ?? NUSCENES_MINI_CALIBRATION.lidarCalibration!.rotation;
  return {
    xDir: describeEgoAxisLabel(quatRotateVec(rot, [1, 0, 0])),
    yDir: describeEgoAxisLabel(quatRotateVec(rot, [0, 1, 0])),
    zDir: describeEgoAxisLabel(quatRotateVec(rot, [0, 0, 1])),
  };
}

export const AppSimulatorView: React.FC<AppSimulatorViewProps> = ({
  workspaceRawInput,
  workspaceSourceFormat,
  workspaceResult,
  workspaceKittiTrackingMedia,
}) => {
  const [appMode, setAppMode] = useState<SimulatorAppMode>('cvat3d');
  const [rawText, setRawText] = useState<string>(workspaceRawInput);
  const [kittiTrackingMedia, setKittiTrackingMedia] = useState(workspaceKittiTrackingMedia);
  const [sidecarText, setSidecarText] = useState<string>('');
  const [explicitFmt, setExplicitFmt] = useState<FormatId | 'auto'>('auto');
  const [scenarioSelect, setScenarioSelect] = useState<string>('workspace_input');
  const [frameIndex, setFrameIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [selectedObjId, setSelectedObjId] = useState<string | null>(null);
  const [overlayMode, setOverlayMode] = useState<SimulatorOverlayMode>('both');
  const [isolateSelected, setIsolateSelected] = useState<boolean>(false);
  const [showFrustum, setShowFrustum] = useState<boolean>(true);
  const [cameraPreset, setCameraPreset] = useState<'perspective' | 'top' | 'chase' | 'focus' | null>(null);
  const [showLoaderDrawer, setShowLoaderDrawer] = useState<boolean>(false);
  const [showRawInspector, setShowRawInspector] = useState<boolean>(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [isReadingArchive, setIsReadingArchive] = useState<boolean>(false);
  const [archiveProgress, setArchiveProgress] = useState<string>('');
  const [archivePercent, setArchivePercent] = useState<number>(0);
  const [isSwitchingScene, setIsSwitchingScene] = useState<boolean>(false);
  const [nuScenesList, setNuScenesList] = useState<NuScenesSceneSummary[]>([]);
  const [selectedSceneToken, setSelectedSceneToken] = useState<string>('');

  const hasInputData = rawText.trim().length > 0 || Boolean(kittiTrackingMedia);
  const simData: LoadedSimulationData | null = useMemo(() => {
    if (!hasInputData) return null;
    return loadSampleIntoAppSimulator(
      rawText,
      appMode,
      explicitFmt,
      sidecarText.trim().length > 0 ? sidecarText : undefined,
      NUSCENES_MINI_CALIBRATION,
      kittiTrackingMedia
    );
  }, [hasInputData, rawText, appMode, explicitFmt, sidecarText, kittiTrackingMedia]);

  const frames = simData?.appLidarScene?.frames ?? [];
  const safeFrameIdx = Math.min(frameIndex, Math.max(0, frames.length - 1));
  const currentAppFrame = frames[safeFrameIdx];
  const currentSrcFrame = simData?.sourceLidarScene?.frames[safeFrameIdx];
  const kittiGroundZ = useMemo(
    () => estimateKittiGroundZ(simData?.sourceLidarScene),
    [simData?.sourceLidarScene]
  );
  const activeLidarCalib =
    currentAppFrame?.lidarCalibration ??
    currentSrcFrame?.lidarCalibration ??
    NUSCENES_MINI_CALIBRATION.lidarCalibration;
  const axisSemantics = useMemo(
    () => getLidarAxisSemantics(activeLidarCalib),
    [activeLidarCalib]
  );

  useEffect(() => {
    if (frameIndex >= frames.length && frames.length > 0) {
      setFrameIndex(0);
    }
    if (frames.length <= 1 && isPlaying) {
      setIsPlaying(false);
    }
  }, [frames.length, frameIndex, isPlaying]);

  useEffect(() => {
    if (!isPlaying || frames.length <= 1) return;
    const timer = window.setInterval(() => {
      setFrameIndex((prev) => (prev + 1) % frames.length);
    }, 700);
    return () => window.clearInterval(timer);
  }, [isPlaying, frames.length]);

  useEffect(() => {
    if (currentAppFrame && currentAppFrame.cuboids.length > 0) {
      const stillExists = currentAppFrame.cuboids.some(
        (c) => String(c.objectId.value) === selectedObjId
      );
      if (!stillExists) {
        setSelectedObjId(String(currentAppFrame.cuboids[0].objectId.value));
      }
    } else {
      setSelectedObjId(null);
    }
  }, [currentAppFrame, selectedObjId]);

  const selectedCuboid = currentAppFrame?.cuboids.find(
    (c) => String(c.objectId.value) === selectedObjId
  );
  const selectedIdx =
    currentAppFrame?.cuboids.findIndex((c) => String(c.objectId.value) === selectedObjId) ?? -1;
  const matchingSourceCuboid =
    selectedIdx >= 0 ? currentSrcFrame?.cuboids[selectedIdx] : undefined;

  const selectedDelta = useMemo(() => {
    if (!selectedCuboid || !matchingSourceCuboid) return null;
    const centerErr = Math.hypot(
      selectedCuboid.center[0] - matchingSourceCuboid.center[0],
      selectedCuboid.center[1] - matchingSourceCuboid.center[1],
      selectedCuboid.center[2] - matchingSourceCuboid.center[2]
    );
    const dimErr = Math.max(
      Math.abs(selectedCuboid.dimensions.length - matchingSourceCuboid.dimensions.length),
      Math.abs(selectedCuboid.dimensions.width - matchingSourceCuboid.dimensions.width),
      Math.abs(selectedCuboid.dimensions.height - matchingSourceCuboid.dimensions.height)
    );
    const rotErr = quatAngularDistance(selectedCuboid.rotation, matchingSourceCuboid.rotation);
    return { centerErr, dimErr, rotErr };
  }, [selectedCuboid, matchingSourceCuboid]);

  const frameMatchSummary = useMemo(() => {
    if (!currentAppFrame || !currentSrcFrame || currentAppFrame.cuboids.length === 0) {
      return null;
    }
    let maxPosM = 0;
    let maxRotRad = 0;
    const count = Math.min(currentAppFrame.cuboids.length, currentSrcFrame.cuboids.length);
    for (let i = 0; i < count; i++) {
      const a = currentAppFrame.cuboids[i];
      const s = currentSrcFrame.cuboids[i];
      const posErr = Math.hypot(
        a.center[0] - s.center[0],
        a.center[1] - s.center[1],
        a.center[2] - s.center[2]
      );
      const rotErr = quatAngularDistance(a.rotation, s.rotation);
      if (posErr > maxPosM) maxPosM = posErr;
      if (rotErr > maxRotRad) maxRotRad = rotErr;
    }
    return {
      matchedCount: count,
      maxPosMm: maxPosM * 1000,
      maxRotDeg: (maxRotRad * 180) / Math.PI,
      passed: maxPosM <= 0.001 && maxRotRad <= 0.001,
    };
  }, [currentAppFrame, currentSrcFrame]);

  const handleScenarioChange = (value: string) => {
    setScenarioSelect(value);
    setFrameIndex(0);
    setIsPlaying(false);
    setShowLoaderDrawer(false);
    if (value === 'workspace_input') {
      setKittiTrackingMedia(workspaceKittiTrackingMedia);
      setRawText(workspaceRawInput);
      setExplicitFmt(workspaceSourceFormat);
      setSidecarText('');
      return;
    }
    if (value === 'workspace_output' && workspaceResult?.ok && workspaceResult.files[0]) {
      setKittiTrackingMedia(undefined);
      setRawText(workspaceResult.files[0].content);
      setSidecarText(workspaceResult.files[1]?.content ?? '');
      setExplicitFmt(workspaceResult.targetFormat);
      return;
    }
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setUploadError(null);
    setUploadStatus(null);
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
      setArchivePercent(100);
      setUploadStatus(`Đã tải lên hoàn tất (100%) — ${imported.summaryMessage}`);

      if (imported.scenes?.length) {
        setNuScenesList(imported.scenes);
        setSelectedSceneToken(imported.scenes[0]?.token ?? '');
      } else {
        setNuScenesList([]);
        setSelectedSceneToken('');
      }

      if (imported.rawText || imported.kittiTrackingMedia) setRawText(imported.rawText);
      setKittiTrackingMedia(imported.kittiTrackingMedia);
      setSidecarText(imported.sidecarJson ?? '');
      setExplicitFmt(imported.detectedFormat ?? 'auto');
      setScenarioSelect('uploaded');
      setFrameIndex(0);
      setIsPlaying(false);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Không đọc được tệp tải lên.');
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
      const selected = isKitti
        ? await selectKittiTrackingSequence(token)
        : { rawText: await selectNuScenesSceneInWorker(token), media: undefined };
      setSelectedSceneToken(token);
      setRawText(selected.rawText);
      setKittiTrackingMedia(selected.media);
      setExplicitFmt(isKitti ? 'kitti_tracking' : 'nuscenes');
      setSidecarText('');
      setFrameIndex(0);
      setIsPlaying(false);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Không thể chuyển scene.');
    } finally {
      setIsSwitchingScene(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Crisp Daylight Studio Header & Controls */}
      <div className="flex flex-wrap items-end justify-between gap-5">
        <div className="space-y-1.5 max-w-2xl">
          <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-slate-900">
            Mô phỏng LiDAR &amp; Xe tự hành 3D
          </h1>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-slate-600">
            <span>
              Nguồn <strong className="text-slate-900 font-semibold">{FORMAT_LABELS[simData?.detectedFormat ?? workspaceSourceFormat]}</strong>
            </span>
            <span aria-hidden="true" className="text-slate-400">→</span>
            <span>
              Ứng dụng đích <strong className="text-blue-700 font-semibold">{appMode === 'cvat3d' ? 'CVAT 3D' : '3D-BAT'}</strong>
            </span>
            {frameMatchSummary && (
              <>
                <span aria-hidden="true" className="text-slate-400">·</span>
                <span
                  className={`inline-flex items-center gap-1.5 font-semibold font-mono tabular-nums ${
                    frameMatchSummary.passed ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {frameMatchSummary.passed
                    ? `Khớp ${frameMatchSummary.matchedCount}/${frameMatchSummary.matchedCount} hộp (${frameMatchSummary.maxPosMm.toFixed(2)} mm · ${frameMatchSummary.maxRotDeg.toFixed(2)}°)`
                    : 'Có sai lệch'}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="flex items-center p-0.5 bg-slate-200/70 rounded-lg text-[13px]">
            <button
              type="button"
              onClick={() => setAppMode('cvat3d')}
              className={`px-3.5 py-1.5 rounded-md font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                appMode === 'cvat3d'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              CVAT 3D
            </button>
            <button
              type="button"
              onClick={() => setAppMode('3dbat')}
              className={`px-3.5 py-1.5 rounded-md font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                appMode === '3dbat'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              3D-BAT
            </button>
          </div>

          {(workspaceRawInput.trim().length > 0 || (workspaceResult?.ok && workspaceResult.files[0]) || scenarioSelect === 'uploaded') && (
            <select
              value={scenarioSelect}
              onChange={(e) => handleScenarioChange(e.target.value)}
              aria-label="Chọn nguồn dữ liệu mô phỏng"
              className="text-[13px] font-medium border border-slate-200 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-600 cursor-pointer"
            >
              {workspaceRawInput.trim().length > 0 && (
                <option value="workspace_input">Dữ liệu nguồn (tab Chuyển đổi)</option>
              )}
              {workspaceResult?.ok && workspaceResult.files[0] && (
                <option value="workspace_output">
                  Kết quả đã xuất ({FORMAT_LABELS[workspaceResult.targetFormat]})
                </option>
              )}
              {scenarioSelect === 'uploaded' && (
                <option value="uploaded">Bộ dữ liệu vừa nạp</option>
              )}
            </select>
          )}

          <button
            type="button"
            onClick={() => setShowLoaderDrawer((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-semibold text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <FolderOpen className="w-4 h-4 text-blue-600" />
            <span>{showLoaderDrawer ? 'Đóng bảng nạp' : 'Nạp thư mục / Tệp'}</span>
          </button>
        </div>
      </div>

      {/* Collapsible Daylight Upload Drawer */}
      {showLoaderDrawer && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Nạp bộ dữ liệu thật hoặc dán nhãn trực tiếp
              </h2>
              <p className="text-[13px] text-slate-600 mt-0.5">
                Hỗ trợ thư mục <code className="font-mono text-slate-800">nuScenes v1.0-mini</code>, file <code className="font-mono text-slate-800">.zip</code>, JSON (CVAT/3D-BAT) hoặc TXT (KITTI Tracking).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 text-[13px]">
              <label className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-lg cursor-pointer whitespace-nowrap">
                <FileUp className="w-4 h-4" />
                <span>Chọn tệp / .ZIP</span>
                <input
                  type="file"
                  accept=".json,.txt,.zip"
                  multiple
                  onChange={handleFilesSelected}
                  className="hidden"
                />
              </label>
              <label className="inline-flex items-center gap-1.5 px-4 py-2 bg-white border border-slate-200 text-slate-800 font-semibold rounded-lg cursor-pointer hover:bg-slate-50 whitespace-nowrap">
                <FolderOpen className="w-4 h-4 text-blue-600" />
                <span>Chọn thư mục</span>
                <input
                  type="file"
                  webkitdirectory=""
                  onChange={handleFilesSelected}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {isReadingArchive && (
            <UploadProgressBar
              percent={archivePercent}
              message={archiveProgress || 'Đang xử lý dữ liệu trong luồng nền...'}
            />
          )}
          {uploadStatus && (
            <p className="text-[13px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{uploadStatus}</span>
            </p>
          )}
          {uploadError && (
            <p className="text-[13px] text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-4 py-2.5">
              {uploadError}
            </p>
          )}

          {nuScenesList.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5">
              <span className="text-[13px] font-medium text-slate-700">
                {nuScenesList[0].token.startsWith('kitti-tracking:') ? 'Chọn sequence KITTI' : 'Chọn cảnh (Scene) trong gói nuScenes'} ({nuScenesList.length})
              </span>
              <select
                value={selectedSceneToken}
                disabled={isSwitchingScene}
                onChange={(e) => handleNuSceneChange(e.target.value)}
                className="flex-1 min-w-[260px] text-[13px] font-mono border border-slate-200 rounded-lg px-3 py-1.5 bg-white text-slate-900 disabled:opacity-60"
              >
                {nuScenesList.map((s) => (
                  <option key={s.token} value={s.token}>
                    {s.name} ({s.nbrSamples} samples){s.description ? ` — ${s.description.slice(0, 48)}` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="md:col-span-3">
              {rawText.length > TEXT_PREVIEW_CAP ? (
                <textarea
                  readOnly
                  value={`${rawText.slice(0, TEXT_PREVIEW_CAP)}\n\n... [Đã rút gọn bản xem trước — toàn bộ scene vẫn đang hiển thị trong 3D]`}
                  rows={5}
                  spellCheck={false}
                  className="w-full text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-700 focus:outline-none"
                />
              ) : (
                <textarea
                  value={rawText}
                  onChange={(e) => {
                    setRawText(e.target.value);
                    setKittiTrackingMedia(undefined);
                    setExplicitFmt('auto');
                  }}
                  rows={5}
                  spellCheck={false}
                  placeholder="Dán dữ liệu nhãn bất kỳ..."
                  className="w-full text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
                />
              )}
            </div>
            <div className="space-y-2.5">
              <label className="block text-[13px] font-semibold text-slate-700">
                Định dạng đầu vào
              </label>
              <select
                value={explicitFmt}
                onChange={(e) => setExplicitFmt(e.target.value as FormatId | 'auto')}
                className="w-full text-[13px] border border-slate-200 rounded-lg px-3 py-2 bg-slate-50 text-slate-900"
              >
                <option value="auto">Tự động nhận diện</option>
                <option value="nuscenes">nuScenes (GT)</option>
                <option value="cvat_datumaro">CVAT 3D (Datumaro)</option>
                <option value="3dbat_openlabel">3D-BAT (OpenLABEL)</option>
                <option value="kitti_tracking">KITTI Tracking</option>
              </select>

              <button
                type="button"
                onClick={() => setShowLoaderDrawer(false)}
                className="w-full py-2.5 text-[13px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer transition-colors"
              >
                Hiển thị lên sân khấu 3D
              </button>
            </div>
          </div>
        </section>
      )}

      {!hasInputData || !simData ? (
        <section className="bg-white border border-slate-200 rounded-xl p-10 sm:p-14 text-center space-y-5">
          <div className="space-y-2 max-w-lg mx-auto">
            <h2 className="text-lg font-bold text-slate-900">
              Chưa nạp dữ liệu thực tế cho Mô phỏng 3D
            </h2>
            <p className="text-[13.5px] text-slate-600 leading-relaxed">
              Hãy tải lên thư mục <code className="font-mono text-slate-800">nuScenes (v1.0-mini / full)</code>, tệp nén <code className="font-mono text-slate-800">.zip</code> hoặc tệp nhãn <code className="font-mono text-slate-800">KITTI / CVAT / 3D-BAT</code> để dựng cảnh LiDAR, góc chiếu 3 mặt phẳng và 6 ảnh camera thật.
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
              <span>{isReadingArchive ? `Đang tải ${archivePercent}%...` : 'Chọn tệp / .ZIP'}</span>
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
                message={archiveProgress || 'Đang đọc và dựng mô phỏng 3D...'}
              />
            </div>
          )}
          {uploadError && !showLoaderDrawer && (
            <p className="text-xs text-rose-700 max-w-md mx-auto">{uploadError}</p>
          )}
        </section>
      ) : !simData.ok ? (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-6 flex items-start gap-3 text-sm text-rose-900">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-rose-600" />
          <div>
            <p className="font-semibold">Không thể nạp dữ liệu vào mô phỏng 3D</p>
            <p className="text-[13px] mt-1 text-rose-700">{simData.errorMessage}</p>
          </div>
        </div>
      ) : (
        /* Focused Spatial Perception Stage (Sleek Dark Viewport Framed Cleanly) */
        <section className="rounded-xl border border-slate-200 bg-[#0E1522] text-slate-100 overflow-hidden shadow-sm">
          {/* Restraint Studio Bar */}
          <div className="px-5 py-3 bg-[#141D2E] border-b border-slate-800 flex flex-wrap items-center justify-between gap-4 text-[13px]">
            <div className="flex flex-wrap items-center gap-3">
              {/* Frame Stepper + Sequence Play/Pause */}
              <div className="flex items-center gap-1 border border-slate-700/80 rounded-lg px-2 py-1 bg-[#0C121E] font-mono tabular-nums">
                {frames.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setIsPlaying((p) => !p)}
                    title={isPlaying ? 'Tạm dừng phát frame' : 'Phát tuần tự các frame'}
                    className="p-1 text-sky-400 hover:text-sky-300 cursor-pointer"
                  >
                    {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  </button>
                )}
                <button
                  type="button"
                  disabled={safeFrameIdx <= 0}
                  onClick={() => {
                    setIsPlaying(false);
                    setFrameIndex((i) => Math.max(0, i - 1));
                  }}
                  aria-label="Frame trước"
                  className="p-1 text-slate-300 hover:text-white disabled:opacity-30 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-2 text-slate-100 text-xs">
                  Frame {frames.length > 0 ? safeFrameIdx + 1 : 0}/{frames.length}
                </span>
                <button
                  type="button"
                  disabled={safeFrameIdx >= frames.length - 1}
                  onClick={() => {
                    setIsPlaying(false);
                    setFrameIndex((i) => Math.min(frames.length - 1, i + 1));
                  }}
                  aria-label="Frame tiếp theo"
                  className="p-1 text-slate-300 hover:text-white disabled:opacity-30 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              {/* 3-Way Overlay Switch */}
              <div className="flex items-center p-0.5 bg-[#0C121E] border border-slate-700/80 rounded-lg text-xs">
                {(
                  [
                    { id: 'both', label: 'Chồng đối chiếu' },
                    { id: 'app', label: 'Sau chuyển' },
                    { id: 'source', label: 'Dữ liệu gốc' },
                  ] as { id: SimulatorOverlayMode; label: string }[]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setOverlayMode(opt.id)}
                    className={`px-3 py-1.5 rounded-md font-medium whitespace-nowrap cursor-pointer transition-colors ${
                      overlayMode === opt.id
                        ? 'bg-blue-600 text-white font-semibold'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="text-xs font-mono text-slate-400 hidden xl:block">
              Scene: <span className="text-slate-200">{simData.appLidarScene?.sceneId}</span>
            </div>
          </div>

          {/* Stage Grid: 9-col 3D + Tri-View/Cam + 3-col Inspector */}
          <div className="grid grid-cols-1 lg:grid-cols-12">
            <div className="lg:col-span-9 flex flex-col">
              {/* Primary 3D Autonomous Viewport */}
              <div className="relative h-[540px]">
                <ThreeLidarCanvas
                  appMode={appMode}
                  appScene={simData.appLidarScene}
                  sourceScene={simData.sourceLidarScene}
                  kittiGroundZ={kittiGroundZ}
                  frameIndex={safeFrameIdx}
                  selectedObjectId={selectedObjId}
                  onSelectObject={setSelectedObjId}
                  overlayMode={overlayMode}
                  isolateSelected={isolateSelected}
                  showCameraFrustum={appMode === '3dbat' && showFrustum}
                  cameraPreset={cameraPreset}
                  onCameraPresetHandled={() => setCameraPreset(null)}
                />

                {/* Responsive Floating Top HUD */}
                <div className="absolute top-3.5 left-3.5 right-3.5 pointer-events-none flex flex-wrap items-start justify-between gap-2">
                  <div className="bg-slate-950/75 backdrop-blur-md border border-white/10 px-3.5 py-2 rounded-lg text-xs text-slate-100 flex flex-wrap items-center gap-x-4 gap-y-1">
                    {(overlayMode === 'both' || overlayMode === 'app') && (
                      <span className="font-medium">
                        <span className="text-sky-400 mr-1.5">■</span>
                        Hộp đích ({appMode === 'cvat3d' ? 'CVAT 3D' : '3D-BAT'})
                      </span>
                    )}
                    {(overlayMode === 'both' || overlayMode === 'source') && (
                      <span className="font-medium">
                        <span className="text-pink-400 mr-1.5">◆</span>
                        8 góc gốc
                      </span>
                    )}
                  </div>

                  <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-1 bg-slate-950/80 backdrop-blur-md border border-white/10 p-1 rounded-lg text-xs">
                    <button
                      type="button"
                      disabled={!selectedObjId}
                      onClick={() => setCameraPreset('focus')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <Crosshair className="w-3.5 h-3.5" />
                      <span>Soi xe chọn</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCameraPreset('perspective')}
                      className="px-2.5 py-1.5 rounded-md text-slate-200 hover:bg-white/10 cursor-pointer whitespace-nowrap"
                    >
                      Góc 3D
                    </button>
                    <button
                      type="button"
                      onClick={() => setCameraPreset('top')}
                      className="px-2.5 py-1.5 rounded-md text-slate-200 hover:bg-white/10 cursor-pointer whitespace-nowrap"
                    >
                      Từ trên
                    </button>
                    <button
                      type="button"
                      onClick={() => setCameraPreset('chase')}
                      className="px-2.5 py-1.5 rounded-md text-slate-200 hover:bg-white/10 cursor-pointer whitespace-nowrap"
                    >
                      Sau xe
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsolateSelected((v) => !v)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border cursor-pointer whitespace-nowrap transition-colors ${
                        isolateSelected
                          ? 'bg-blue-600/30 border-blue-400/70 text-blue-200'
                          : 'border-transparent text-slate-300 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      <Focus className="w-3.5 h-3.5" />
                      <span>{isolateSelected ? 'Cô lập' : 'Làm mờ nền'}</span>
                    </button>
                    {appMode === '3dbat' && (
                      <button
                        type="button"
                        onClick={() => setShowFrustum((v) => !v)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border cursor-pointer whitespace-nowrap transition-colors ${
                          showFrustum
                            ? 'bg-sky-500/25 border-sky-400/60 text-sky-200'
                            : 'border-transparent text-slate-300 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Cam FOV</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setCameraPreset('perspective')}
                      title="Đặt lại góc nhìn"
                      className="p-1.5 rounded-md text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Bottom HUD Bar */}
                <div className="absolute bottom-3.5 left-3.5 right-3.5 pointer-events-none flex flex-wrap items-center justify-between gap-2">
                  <div className="bg-slate-950/75 backdrop-blur-md border border-white/10 px-3 py-1.5 rounded-lg text-[11px] text-slate-300">
                    Kéo trái: xoay · Cuộn: thu phóng · Bấm xe để soi ·{' '}
                    <span className="text-amber-300 font-medium">Mũi tên vàng chỉ đầu xe chủ</span>
                  </div>
                  <div className="bg-slate-950/75 backdrop-blur-md border border-white/10 px-3 py-1.5 rounded-lg text-[11px] font-mono text-slate-300 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                    <span className="text-slate-400">LiDAR:</span>
                    <span>
                      <strong className="text-red-400">+X</strong> {axisSemantics.xDir}
                    </span>
                    <span>
                      <strong className="text-green-400">Y</strong> {axisSemantics.yDir}
                    </span>
                    <span>
                      <strong className="text-blue-400">Z</strong> {axisSemantics.zDir}
                    </span>
                    <span className="text-slate-600">|</span>
                    <span className="text-sky-300">Hộp ngoài: +X cục bộ = đầu xe</span>
                  </div>
                </div>
              </div>

              {/* Bottom Analysis Strip */}
              <div className="border-t border-slate-800 bg-[#0A101B]">
                <div className="px-4 py-2 border-b border-slate-800/80 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-200">
                    {appMode === 'cvat3d'
                      ? 'Đối chiếu 3 mặt chiếu trực giao theo hệ cục bộ hộp (+X đầu xe đang chọn)'
                      : 'Chiếu hộp 3D lên mặt phẳng Camera trước của 3D-BAT'}
                  </span>
                  <span className="text-slate-400 font-mono text-[11px]">
                    {appMode === 'cvat3d' ? 'BEV · Side · Front' : 'CAM_FRONT Projection'}
                  </span>
                </div>
                <div className="h-[225px] p-3">
                  {appMode === 'cvat3d' ? (
                    <OrthoTriView
                      cuboid={selectedCuboid}
                      sourceCuboid={matchingSourceCuboid}
                      allCuboids={currentAppFrame?.cuboids ?? []}
                      frameIndex={safeFrameIdx}
                      overlayMode={overlayMode}
                      lidarCalibration={activeLidarCalib}
                    />
                  ) : (
                    <CameraProjectionView
                      cuboids={currentAppFrame?.cuboids ?? []}
                      sourceCuboids={currentSrcFrame?.cuboids}
                      egoPose={currentAppFrame?.egoPose}
                      cameraEgoPose={currentAppFrame?.cameraEgoPose}
                      lidarCalibration={currentAppFrame?.lidarCalibration}
                      cameraCalibration={currentAppFrame?.cameraCalibration}
                      kittiGroundZ={kittiGroundZ}
                      selectedObjectId={selectedObjId}
                      overlayMode={overlayMode}
                      isolateSelected={isolateSelected}
                    />
                  )}
                </div>
              </div>
              {simData.detectedFormat === 'kitti_tracking' && kittiTrackingMedia && (
                <Viewport3D
                  sourceIr={simData.sourceLidarScene}
                  targetIr={simData.appLidarScene}
                  selectedObjectId={selectedObjId}
                  onSelectObject={setSelectedObjId}
                  currentFrameIndex={safeFrameIdx}
                  onFrameIndexChange={setFrameIndex}
                  initialViewMode="camera"
                />
              )}
            </div>

            {/* Right Precision Inspector Rail */}
            <aside className="lg:col-span-3 border-t lg:border-t-0 lg:border-l border-slate-800 bg-[#121A2B] flex flex-col">
              <div className="border-b border-slate-800">
                <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-slate-100">
                    Đối tượng trong khung ({currentAppFrame?.cuboids.length ?? 0})
                  </span>
                  <span className="text-xs text-slate-400">Bấm chọn</span>
                </div>
                <div className="max-h-[285px] overflow-y-auto divide-y divide-slate-800/80">
                  {(currentAppFrame?.cuboids ?? []).map((c) => {
                    const isSel = selectedObjId === String(c.objectId.value);
                    const viName = CLASS_VI_NAMES[c.label] ?? c.sourceLabel;
                    const accentHex = CLASS_ACCENT_HEX[c.label] ?? '#38bdf8';
                    const egoPos = activeLidarCalib
                      ? transformPointSE3(activeLidarCalib, c.center)
                      : c.center;
                    return (
                      <button
                        key={c.recordKey}
                        type="button"
                        onClick={() => setSelectedObjId(String(c.objectId.value))}
                        className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                          isSel
                            ? 'bg-blue-600/20 text-white'
                            : 'hover:bg-white/[0.04] text-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[13px]">
                          <span className="flex items-center gap-2 font-semibold truncate">
                            <span
                              aria-hidden="true"
                              style={{ backgroundColor: accentHex }}
                              className="w-2 h-2 rounded-[2px] shrink-0"
                            />
                            <span className="truncate">{viName}</span>
                          </span>
                          <span className="font-mono text-xs text-sky-300 shrink-0">
                            #{String(c.objectId.value)}
                          </span>
                        </div>
                        <div className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums pl-4">
                          {egoPos[0] >= 0
                            ? `Trước mũi Ego ${egoPos[0].toFixed(1)} m`
                            : `Sau đuôi Ego ${Math.abs(egoPos[0]).toFixed(1)} m`}{' '}
                          · Dài {c.dimensions.length.toFixed(1)} m
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-4 flex-1 overflow-y-auto space-y-4">
                {!selectedCuboid ? (
                  <p className="text-[13px] text-slate-400 leading-relaxed">
                    Chọn một đối tượng ở danh sách trên hoặc bấm trực tiếp vào hộp 3D để kiểm tra độ khớp.
                  </p>
                ) : (
                  <>
                    <div className="space-y-1">
                      <div className="text-xs text-slate-400">Đang kiểm tra chi tiết</div>
                      <div className="text-base font-bold text-slate-50">
                        {CLASS_VI_NAMES[selectedCuboid.label] ?? selectedCuboid.sourceLabel}{' '}
                        <span className="font-mono text-sm text-sky-300 font-semibold">
                          #{String(selectedCuboid.objectId.value)}
                        </span>
                      </div>
                      <div className="text-xs text-slate-400">
                        Nhãn gốc: {selectedCuboid.sourceLabel} · Kiểu ID: {selectedCuboid.objectId.valueType}
                      </div>
                    </div>

                    {selectedDelta && (
                      <div className="border-t border-slate-800 pt-3.5 space-y-3">
                        <div
                          className={`inline-flex items-center gap-2 text-[13px] font-semibold ${
                            selectedDelta.centerErr <= 0.001 && selectedDelta.rotErr <= 0.001
                              ? 'text-emerald-400'
                              : 'text-amber-400'
                          }`}
                        >
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>
                            {selectedDelta.centerErr <= 0.001 && selectedDelta.rotErr <= 0.001
                              ? 'Khớp chính xác 100% với gốc'
                              : 'Phát hiện sai lệch'}
                          </span>
                        </div>

                        <div className="space-y-2 text-[13px] font-mono tabular-nums">
                          <div className="flex items-center justify-between text-slate-300">
                            <span className="font-sans text-slate-400">Lệch vị trí tâm</span>
                            <span className="text-emerald-400 font-semibold">
                              {(selectedDelta.centerErr * 1000).toFixed(3)} mm
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-slate-300">
                            <span className="font-sans text-slate-400">Lệch kích thước</span>
                            <span className="text-emerald-400 font-semibold">
                              {(selectedDelta.dimErr * 1000).toFixed(3)} mm
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-slate-300">
                            <span className="font-sans text-slate-400">Lệch góc xoay</span>
                            <span className="text-emerald-400 font-semibold">
                              {((selectedDelta.rotErr * 180) / Math.PI).toFixed(3)}°
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="border-t border-slate-800 pt-3.5 space-y-1.5 text-[13px]">
                      <div className="text-slate-400 font-medium">Kích thước thật ngoài đời</div>
                      <div className="font-mono tabular-nums text-slate-100">
                        Dài {selectedCuboid.dimensions.length.toFixed(2)} m · Rộng{' '}
                        {selectedCuboid.dimensions.width.toFixed(2)} m · Cao{' '}
                        {selectedCuboid.dimensions.height.toFixed(2)} m
                      </div>
                      <div className="font-mono tabular-nums text-xs text-slate-400">
                        Hướng đầu xe: {((quatToYawZ(selectedCuboid.rotation) * 180) / Math.PI).toFixed(1)}°
                      </div>
                    </div>

                    <div className="border-t border-slate-800 pt-3.5">
                      <button
                        type="button"
                        onClick={() => setShowRawInspector((v) => !v)}
                        className="w-full flex items-center justify-between text-left text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
                      >
                        <span>
                          {appMode === 'cvat3d'
                            ? 'Xem số thô CVAT (Datumaro)'
                            : 'Xem số thô 3D-BAT (OpenLABEL)'}
                        </span>
                        {showRawInspector ? (
                          <ChevronUp className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-400" />
                        )}
                      </button>

                      {showRawInspector && (
                        <div className="mt-2.5 space-y-1.5 font-mono tabular-nums text-[11px] text-slate-300 bg-[#0A101B] border border-slate-800 rounded-lg p-3">
                          <div>
                            pos: [{selectedCuboid.center.map((v) => v.toFixed(4)).join(', ')}]
                          </div>
                          {appMode === 'cvat3d' ? (
                            <div>
                              rot(xyz): [{quatToEulerXYZ(selectedCuboid.rotation).map((v) => v.toFixed(4)).join(', ')}]
                            </div>
                          ) : (
                            <div>
                              quat(xyzw): [{selectedCuboid.rotation[1].toFixed(4)}, {selectedCuboid.rotation[2].toFixed(4)}, {selectedCuboid.rotation[3].toFixed(4)}, {selectedCuboid.rotation[0].toFixed(4)}]
                            </div>
                          )}
                          <div>
                            scale(lwh): [{selectedCuboid.dimensions.length.toFixed(3)}, {selectedCuboid.dimensions.width.toFixed(3)}, {selectedCuboid.dimensions.height.toFixed(3)}]
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </aside>
          </div>
        </section>
      )}
    </div>
  );
};
