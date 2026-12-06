import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, FileUp, FolderOpen, Loader2, Play } from 'lucide-react';
import { UploadProgressBar } from './UploadProgressBar';
import { FORMAT_LABELS } from '../core/converter';
import { importFilesInWorker, runRoundTripInWorker } from '../core/workerImportClient';
import { FormatId, RoundTripReport } from '../core/types';

interface RoundTripViewProps {
  sourceFormat: FormatId;
  targetFormat: FormatId;
  rawInput: string;
}

const BATCH_SIZE = 80;

export const RoundTripView: React.FC<RoundTripViewProps> = ({
  sourceFormat,
  targetFormat,
  rawInput,
}) => {
  const [srcFmt, setSrcFmt] = useState<FormatId>(sourceFormat);
  const [tgtFmt, setTgtFmt] = useState<FormatId>(targetFormat);
  const [metadataMode, setMetadataMode] = useState<'valid' | 'tampered' | 'none'>('valid');
  const [precision, setPrecision] = useState<number>(6);
  const [localInput, setLocalInput] = useState<string>('');
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadingPercent, setLoadingPercent] = useState<number>(0);
  const [loadingMsg, setLoadingMsg] = useState<string>('');
  const [report, setReport] = useState<RoundTripReport | null>(null);
  const [isComputing, setIsComputing] = useState<boolean>(false);
  const [visibleCount, setVisibleCount] = useState<number>(BATCH_SIZE);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [onlyFailed, setOnlyFailed] = useState<boolean>(false);

  const effectiveInput =
    localInput.trim().length > 0
      ? localInput
      : rawInput.trim().length > 0 && srcFmt === sourceFormat
        ? rawInput
        : '';

  useEffect(() => {
    if (!effectiveInput.trim()) {
      setReport(null);
      setIsComputing(false);
      return;
    }

    let cancelled = false;
    setIsComputing(true);
    setUploadErr(null);

    runRoundTripInWorker(effectiveInput, srcFmt, tgtFmt, {
      decimalPrecision: precision,
      useMetadataForReverse: metadataMode !== 'none',
      tamperMetadata: metadataMode === 'tampered',
    })
      .then((nextReport) => {
        if (cancelled) return;
        setReport(nextReport);
        setVisibleCount(BATCH_SIZE);
        setOnlyFailed(false);
        setIsComputing(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setUploadErr(err instanceof Error ? err.message : 'Lỗi kiểm chứng vòng lặp.');
        setIsComputing(false);
      });

    return () => {
      cancelled = true;
    };
  }, [effectiveInput, srcFmt, tgtFmt, precision, metadataMode]);

  const filteredComparisons = useMemo(() => {
    if (!report) return [];
    return onlyFailed
      ? report.comparisons.filter((row) => !row.passed)
      : report.comparisons;
  }, [report, onlyFailed]);

  const clampedVisibleCount = Math.min(visibleCount, filteredComparisons.length);
  const visibleComparisons = useMemo(() => {
    return filteredComparisons.slice(0, clampedVisibleCount);
  }, [filteredComparisons, clampedVisibleCount]);

  const remainingCount = Math.max(0, filteredComparisons.length - clampedVisibleCount);

  const handleLoadMore = () => {
    if (isLoadingMore || remainingCount <= 0) return;
    setIsLoadingMore(true);
    requestAnimationFrame(() => {
      window.setTimeout(() => {
        setVisibleCount((prev) => prev + BATCH_SIZE);
        setIsLoadingMore(false);
      }, 120);
    });
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setIsLoading(true);
    setLoadingPercent(5);
    setLoadingMsg(`Đang tiếp nhận ${files.length.toLocaleString()} tệp...`);
    setUploadStatus(null);
    setUploadErr(null);
    try {
      const imported = await importFilesInWorker(files, (msg, pct) => {
        setLoadingMsg(msg);
        if (typeof pct === 'number') setLoadingPercent(pct);
      });
      setLoadingPercent(100);
      if (imported.detectedFormat) {
        setSrcFmt(imported.detectedFormat);
        if (tgtFmt === imported.detectedFormat) {
          setTgtFmt(imported.detectedFormat === 'kitti_tracking' ? 'nuscenes' : 'kitti_tracking');
        }
      }
      if (imported.rawText) {
        setLocalInput(imported.rawText);
        setUploadStatus(`Đã tải lên hoàn tất (100%) — ${imported.summaryMessage}`);
      }
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : 'Không thể đọc dữ liệu tải lên.');
    } finally {
      setIsLoading(false);
      setLoadingPercent(0);
      setLoadingMsg('');
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-slate-900">
            Kiểm tra vòng lặp A → B → A&apos;
          </h1>
          <p className="text-[13.5px] text-slate-600">
            Chứng minh khôi phục phần thiếu trên dữ liệu thực tế qua <code className="font-mono text-slate-800">metadata.json</code> và chữ ký 64-bit chống sửa ngầm.
          </p>
        </div>
        <div className="flex items-center gap-2 text-[13px] text-slate-600 font-medium shrink-0">
          <Play className="w-4 h-4 text-blue-600" />
          <span>Tự động đo góc &amp; 8 đỉnh khối hộp độc lập</span>
        </div>
      </div>

      {/* Control Toolbar Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Định dạng A (Nguồn &amp; Khôi phục)
            </label>
            <select
              value={srcFmt}
              onChange={(e) => {
                const next = e.target.value as FormatId;
                setSrcFmt(next);
                if (tgtFmt === next) {
                  setTgtFmt(next === 'kitti_tracking' ? 'nuscenes' : 'kitti_tracking');
                }
                setLocalInput('');
              }}
              className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2 bg-slate-50 text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
            >
              {(Object.keys(FORMAT_LABELS) as FormatId[]).map((fmt) => (
                <option key={fmt} value={fmt}>
                  {FORMAT_LABELS[fmt]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Định dạng B (Đích trung gian)
            </label>
            <select
              value={tgtFmt}
              onChange={(e) => setTgtFmt(e.target.value as FormatId)}
              className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2 bg-slate-50 text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
            >
              {(Object.keys(FORMAT_LABELS) as FormatId[]).map((fmt) => (
                <option key={fmt} value={fmt}>
                  {FORMAT_LABELS[fmt]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Chế độ Metadata khi chuyển ngược
            </label>
            <select
              value={metadataMode}
              onChange={(e) =>
                setMetadataMode(e.target.value as 'valid' | 'tampered' | 'none')
              }
              className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2 bg-slate-50 text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
            >
              <option value="valid">Có metadata chuẩn (Khôi phục 100%)</option>
              <option value="tampered">Giả lập sửa ngầm / Sai gói (Tự chặn)</option>
              <option value="none">Không dùng metadata (Chỉ nhãn thuần)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Độ chính xác ghi tệp
            </label>
            <select
              value={precision}
              onChange={(e) => setPrecision(Number(e.target.value))}
              className="w-full text-sm font-mono border border-slate-200 rounded-lg px-3 py-2 bg-slate-50 text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
            >
              <option value={6}>6 chữ số thập phân</option>
              <option value={2}>2 chữ số thập phân</option>
            </select>
          </div>
        </div>
      </div>

      {isLoading && (
        <UploadProgressBar
          percent={loadingPercent}
          message={loadingMsg || 'Đang đọc dữ liệu...'}
        />
      )}
      {uploadStatus && !isLoading && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{uploadStatus}</span>
        </div>
      )}
      {uploadErr && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 text-sm text-rose-800">
          {uploadErr}
        </div>
      )}

      {isComputing ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <Loader2 className="w-6 h-6 text-blue-600 animate-spin mx-auto" />
          <div className="text-sm font-semibold text-slate-800">
            Đang chạy kiểm chứng vòng lặp {FORMAT_LABELS[srcFmt]} → {FORMAT_LABELS[tgtFmt]} → {FORMAT_LABELS[srcFmt]}...
          </div>
          <p className="text-xs text-slate-500">
            Đang đối chiếu 8 đỉnh khối hộp &amp; chữ ký metadata trên dữ liệu thực tế.
          </p>
        </div>
      ) : !report ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 sm:p-14 text-center space-y-5">
          <div className="space-y-2 max-w-xl mx-auto">
            <h2 className="text-lg font-bold text-slate-900">
              Chưa nạp dữ liệu thực tế để kiểm tra vòng lặp A → B → A&apos;
            </h2>
            <p className="text-[13.5px] text-slate-600 leading-relaxed">
              Hỗ trợ tải trực tiếp dữ liệu của <strong className="text-slate-800">cả 4 định dạng</strong>:{' '}
              <code className="font-mono text-slate-800">KITTI Tracking (.txt)</code>,{' '}
              <code className="font-mono text-slate-800">CVAT 3D (.json)</code>,{' '}
              <code className="font-mono text-slate-800">3D-BAT (.json)</code> hoặc{' '}
              <code className="font-mono text-slate-800">nuScenes (thư mục / .zip)</code> — hệ thống tự nhận diện định dạng khi tải lên.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <label
              className={`inline-flex items-center gap-2 px-5 py-2.5 bg-blue-600 text-white text-[13.5px] font-semibold rounded-lg transition-colors ${
                isLoading ? 'opacity-70 pointer-events-none' : 'hover:bg-blue-700 cursor-pointer'
              }`}
            >
              {isLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileUp className="w-4 h-4" />
              )}
              <span>{isLoading ? `Đang tải ${loadingPercent}%...` : 'Tải tệp (.txt / .json / .zip)'}</span>
              <input
                type="file"
                accept=".json,.txt,.zip"
                multiple
                disabled={isLoading}
                onChange={handleFilesSelected}
                className="hidden"
              />
            </label>
            <label
              className={`inline-flex items-center gap-2 px-5 py-2.5 bg-white border border-slate-200 text-slate-800 text-[13.5px] font-semibold rounded-lg transition-colors ${
                isLoading ? 'opacity-70 pointer-events-none' : 'hover:border-blue-500 hover:bg-slate-50 cursor-pointer'
              }`}
            >
              {isLoading ? (
                <Loader2 className="w-4 h-4 text-blue-600 animate-spin" />
              ) : (
                <FolderOpen className="w-4 h-4 text-blue-600" />
              )}
              <span>{isLoading ? `Đang tải ${loadingPercent}%...` : 'Chọn thư mục dữ liệu'}</span>
              <input
                type="file"
                webkitdirectory=""
                disabled={isLoading}
                onChange={handleFilesSelected}
                className="hidden"
              />
            </label>
          </div>
        </div>
      ) : (
      <>
      {/* Verdict & KPI Strip */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            {report.ok ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            )}
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {report.ok
                  ? `Đạt chuẩn khép kín: ${FORMAT_LABELS[srcFmt]} → ${FORMAT_LABELS[tgtFmt]} → ${FORMAT_LABELS[srcFmt]}`
                  : 'Vòng lặp không đạt hoặc bị từ chối bảo vệ dữ liệu'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                Ngưỡng nghiệm thu: Tâm &le; {report.summary.thresholds.positionM} m · Kích thước &le;{' '}
                {report.summary.thresholds.dimensionM} m · Góc xoay &le;{' '}
                {report.summary.thresholds.rotationRad} rad · Khớp 100% ID (giá trị &amp; kiểu)
              </p>
            </div>
          </div>
        </div>

        {report.errors.length > 0 && (
          <div className="space-y-2 pt-3 border-t border-slate-200">
            {report.errors.map((err, i) => (
              <div
                key={i}
                className="flex items-start gap-2.5 text-[13px] text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-4 py-3"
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

        {report.comparisons.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-5 pt-4 border-t border-slate-200">
            <div>
              <div className="text-xs text-slate-500">Khớp toàn diện</div>
              <div className="text-xl font-bold font-mono text-slate-900 tabular-nums mt-0.5">
                {report.summary.fullPassCount}/{report.summary.totalEvaluated}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">ID khôi phục đúng</div>
              <div className="text-xl font-bold font-mono text-emerald-600 tabular-nums mt-0.5">
                {report.summary.idExactMatchCount}/{report.summary.totalEvaluated}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Max sai số tâm</div>
              <div className="text-xl font-bold font-mono text-slate-900 tabular-nums mt-0.5">
                {report.summary.maxCenterErrorM.toExponential(2)} m
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Max sai số kích thước</div>
              <div className="text-xl font-bold font-mono text-slate-900 tabular-nums mt-0.5">
                {report.summary.maxDimErrorM.toExponential(2)} m
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Lệch chiếu tại đích</div>
              <div className="text-xl font-bold font-mono text-amber-600 tabular-nums mt-0.5">
                {report.summary.maxTargetProjectionDeltaRad.toFixed(4)} rad
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Max sai số góc A&apos;</div>
              <div className="text-xl font-bold font-mono text-blue-600 tabular-nums mt-0.5">
                {report.summary.maxRotErrorRad.toExponential(2)} rad
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Per-Object Comparison Table (Incremental Load More batches of 80) */}
      {report.comparisons.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-[15px] font-bold text-slate-900">
                Đối chiếu chi tiết từng vật thể
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                Đang hiển thị {clampedVisibleCount.toLocaleString()} /{' '}
                {filteredComparisons.length.toLocaleString()} đối tượng (mỗi đợt {BATCH_SIZE})
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {report.summary.fullPassCount < report.summary.totalEvaluated && (
                <button
                  type="button"
                  onClick={() => {
                    setOnlyFailed((v) => !v);
                    setVisibleCount(BATCH_SIZE);
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    onlyFailed
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-white text-rose-700 border-rose-200 hover:bg-rose-50'
                  }`}
                >
                  {onlyFailed ? 'Đang lọc dòng lỗi' : 'Chỉ xem dòng không đạt'}
                </button>
              )}
              {visibleCount > BATCH_SIZE && (
                <button
                  type="button"
                  onClick={() => setVisibleCount(BATCH_SIZE)}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Thu gọn ({BATCH_SIZE} đầu)
                </button>
              )}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px] text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                <tr>
                  <th className="px-5 py-3 font-semibold">Frame</th>
                  <th className="px-5 py-3 font-semibold">ID nguồn (Kiểu)</th>
                  <th className="px-5 py-3 font-semibold">ID đích B</th>
                  <th className="px-5 py-3 font-semibold">ID khôi phục A&apos;</th>
                  <th className="px-5 py-3 font-semibold">Lớp (A → A&apos;)</th>
                  <th className="px-5 py-3 font-semibold text-right">Tâm (m)</th>
                  <th className="px-5 py-3 font-semibold text-right">8 Đỉnh max (m)</th>
                  <th className="px-5 py-3 font-semibold text-right">Chiếu B (rad)</th>
                  <th className="px-5 py-3 font-semibold text-right">Góc A&apos; (rad)</th>
                  <th className="px-5 py-3 font-semibold">Kết luận</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {visibleComparisons.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5 text-slate-700 whitespace-nowrap">
                      {row.frameId.slice(0, 12)}
                    </td>
                    <td className="px-5 py-3.5 text-slate-900 whitespace-nowrap">
                      {row.sourceObjectId}{' '}
                      <span className="text-slate-500">({row.sourceObjectIdType})</span>
                    </td>
                    <td className="px-5 py-3.5 text-slate-600 whitespace-nowrap">
                      {row.targetTrackId}
                    </td>
                    <td
                      className={`px-5 py-3.5 whitespace-nowrap ${
                        row.idExactMatch ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'
                      }`}
                    >
                      {row.restoredObjectId}{' '}
                      <span className="font-normal text-slate-500">
                        ({row.restoredObjectIdType})
                      </span>
                    </td>
                    <td className="px-5 py-3.5 font-sans text-slate-700 whitespace-nowrap">
                      {row.sourceLabel} → {row.restoredLabel}
                    </td>
                    <td className="px-5 py-3.5 text-right text-slate-800">
                      {row.centerErrorM.toExponential(2)}
                    </td>
                    <td className="px-5 py-3.5 text-right text-slate-800">
                      {row.maxCornerErrorM.toExponential(2)}
                    </td>
                    <td className="px-5 py-3.5 text-right text-amber-700">
                      {row.targetProjectionDeltaRad.toFixed(4)}
                    </td>
                    <td className="px-5 py-3.5 text-right text-slate-800">
                      {row.restoredRotErrorRad.toExponential(2)}
                    </td>
                    <td className="px-5 py-3.5 font-sans whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          row.passed ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {row.passed ? 'Đạt' : 'Không đạt'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {remainingCount > 0 && (
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-slate-600 font-mono tabular-nums">
                Còn {remainingCount.toLocaleString()} đối tượng chưa hiển thị
              </span>
              <button
                type="button"
                disabled={isLoadingMore}
                onClick={handleLoadMore}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer disabled:opacity-70"
              >
                {isLoadingMore ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Đang tải thêm {Math.min(BATCH_SIZE, remainingCount)} đối tượng...</span>
                  </>
                ) : (
                  <>
                    <ChevronDown className="w-3.5 h-3.5" />
                    <span>
                      Xem tiếp {Math.min(BATCH_SIZE, remainingCount)} đối tượng
                    </span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      )}
      </>
      )}
    </div>
  );
};
