import React, { useState } from 'react';
import { CheckCircle2, FileUp, FolderOpen, Loader2, Play, XCircle } from 'lucide-react';
import { UploadProgressBar } from './UploadProgressBar';
import {
  EdgeCaseTestResult,
  FORMAT_LABELS,
  FullMatrixSuiteReport,
  runAlgorithmEdgeCaseBenchmarks,
  runMatrixOnRealDataset,
} from '../core/matrixTests';
import { FormatId } from '../core/types';
import { importFilesInWorker } from '../core/workerImportClient';

interface MatrixSuiteViewProps {
  rawInput: string;
  sourceFormat: FormatId;
}

export const MatrixSuiteView: React.FC<MatrixSuiteViewProps> = ({
  rawInput,
  sourceFormat,
}) => {
  const [localInput, setLocalInput] = useState<string>('');
  const [localFormat, setLocalFormat] = useState<FormatId>(sourceFormat);
  const [suite, setSuite] = useState<FullMatrixSuiteReport | null>(null);
  const [unitBenchmarks, setUnitBenchmarks] = useState<EdgeCaseTestResult[] | null>(null);
  const [isLoadingFile, setIsLoadingFile] = useState<boolean>(false);
  const [loadingPercent, setLoadingPercent] = useState<number>(0);
  const [loadingMessage, setLoadingMessage] = useState<string>('');
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const hasLocal = localInput.trim().length > 0;
  const activeInput = hasLocal ? localInput : rawInput;
  const activeFormat = hasLocal ? localFormat : sourceFormat;
  const hasRealData = activeInput.trim().length > 0;

  const handleRunRealMatrix = () => {
    if (!hasRealData) return;
    setSuite(runMatrixOnRealDataset(activeInput, activeFormat));
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setIsLoadingFile(true);
    setLoadingPercent(5);
    setLoadingMessage(`Đang tiếp nhận ${files.length.toLocaleString()} tệp...`);
    setUploadStatus(null);
    setUploadError(null);
    try {
      const imported = await importFilesInWorker(files, (msg, pct) => {
        setLoadingMessage(msg);
        if (typeof pct === 'number') setLoadingPercent(pct);
      });
      setLoadingPercent(96);
      setLoadingMessage('Đang chạy kiểm định 8 tuyến...');
      const nextFmt = imported.detectedFormat ?? activeFormat;
      if (imported.rawText) {
        setLocalInput(imported.rawText);
        setLocalFormat(nextFmt);
        setSuite(runMatrixOnRealDataset(imported.rawText, nextFmt));
        setUploadStatus(`Đã tải lên hoàn tất (100%) — ${imported.summaryMessage}`);
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Không thể đọc tệp dữ liệu tải lên.');
    } finally {
      setIsLoadingFile(false);
      setLoadingPercent(0);
      setLoadingMessage('');
      e.target.value = '';
    }
  };

  const handleRunUnitBenchmarks = () => {
    setUnitBenchmarks(runAlgorithmEdgeCaseBenchmarks());
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-slate-900">
            Ma trận kiểm định 8 chiều
          </h1>
          <p className="text-[13.5px] text-slate-600">
            Đo sai số trực tiếp trên dữ liệu thực tế của bạn qua cả 8 tuyến chuyển đổi hai chiều (Canonical IR).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {suite && (
            <div className="text-[13px] text-slate-600 font-mono tabular-nums">
              <span>
                Tuyến đạt:{' '}
                <strong className={suite.allRoutesPassed ? 'text-emerald-700' : 'text-rose-700'}>
                  {suite.routes.filter((r) => r.roundTripOk).length}/{suite.routes.length}
                </strong>
              </span>
            </div>
          )}
          {hasRealData && (
            <button
              type="button"
              onClick={handleRunRealMatrix}
              className="inline-flex items-center gap-2 px-4 py-2 text-[13px] font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Play className="w-4 h-4" />
              <span>{suite ? 'Chạy lại trên dữ liệu này' : 'Chạy kiểm định 8 chiều'}</span>
            </button>
          )}
        </div>
      </div>

      {isLoadingFile && (
        <UploadProgressBar
          percent={loadingPercent}
          message={loadingMessage || 'Đang đọc dữ liệu...'}
        />
      )}
      {uploadStatus && !isLoadingFile && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{uploadStatus}</span>
        </div>
      )}
      {uploadError && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 text-sm text-rose-800">
          {uploadError}
        </div>
      )}

      {!hasRealData ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 sm:p-14 text-center space-y-5">
          <div className="space-y-2 max-w-xl mx-auto">
            <h2 className="text-lg font-bold text-slate-900">
              Chưa có dữ liệu thực tế để chạy Ma trận 8 chiều
            </h2>
            <p className="text-[13.5px] text-slate-600 leading-relaxed">
              Hệ thống chỉ tính và hiển thị kết quả đo trên dữ liệu thật do bạn nạp (không hiển thị số liệu dựng sẵn). Hỗ trợ trực tiếp{' '}
              <code className="font-mono text-slate-800">KITTI Tracking (.txt)</code>,{' '}
              <code className="font-mono text-slate-800">CVAT 3D (.json)</code>,{' '}
              <code className="font-mono text-slate-800">3D-BAT (.json)</code> hoặc{' '}
              <code className="font-mono text-slate-800">nuScenes (thư mục / .zip)</code>.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <label
              className={`inline-flex items-center gap-2 px-5 py-2.5 bg-blue-600 text-white text-[13.5px] font-semibold rounded-lg transition-colors ${
                isLoadingFile ? 'opacity-70 pointer-events-none' : 'hover:bg-blue-700 cursor-pointer'
              }`}
            >
              {isLoadingFile ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileUp className="w-4 h-4" />
              )}
              <span>{isLoadingFile ? `Đang tải ${loadingPercent}%...` : 'Tải tệp (.txt / .json / .zip)'}</span>
              <input
                type="file"
                accept=".json,.txt,.zip"
                multiple
                disabled={isLoadingFile}
                onChange={handleFilesSelected}
                className="hidden"
              />
            </label>
            <label
              className={`inline-flex items-center gap-2 px-5 py-2.5 bg-white border border-slate-200 text-slate-800 text-[13.5px] font-semibold rounded-lg transition-colors ${
                isLoadingFile ? 'opacity-70 pointer-events-none' : 'hover:border-blue-500 hover:bg-slate-50 cursor-pointer'
              }`}
            >
              {isLoadingFile ? (
                <Loader2 className="w-4 h-4 text-blue-600 animate-spin" />
              ) : (
                <FolderOpen className="w-4 h-4 text-blue-600" />
              )}
              <span>{isLoadingFile ? `Đang tải ${loadingPercent}%...` : 'Chọn thư mục dữ liệu'}</span>
              <input
                type="file"
                webkitdirectory=""
                disabled={isLoadingFile}
                onChange={handleFilesSelected}
                className="hidden"
              />
            </label>
          </div>
        </div>
      ) : !suite ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900">
              Dữ liệu thực tế đã sẵn sàng kiểm định ({FORMAT_LABELS[activeFormat]})
            </h2>
            <p className="text-[13.5px] text-slate-600">
              Dung lượng{' '}
              <span className="font-mono text-slate-800">
                {(activeInput.length / 1024).toFixed(1)} KB
              </span>
              . Bấm nút bên phải để quy đổi qua Canonical IR và đo sai số cả 8 tuyến trên dữ liệu này.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-[13px] font-medium rounded-lg cursor-pointer">
              <FileUp className="w-4 h-4 text-blue-600" />
              <span>Nạp tệp khác</span>
              <input
                type="file"
                accept=".json,.txt,.zip"
                multiple
                onChange={handleFilesSelected}
                className="hidden"
              />
            </label>
            <button
              type="button"
              onClick={handleRunRealMatrix}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-[13.5px] font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer"
            >
              <Play className="w-4 h-4" />
              <span>Chạy Ma trận 8 chiều</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-bold text-slate-900">
                Kết quả 8 tuyến đo trực tiếp trên dữ liệu {FORMAT_LABELS[activeFormat]}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Dữ liệu thật bạn nạp được quy đổi sang 4 chuẩn qua Canonical IR rồi chạy vòng lặp đối chiếu trên từng hộp.
              </p>
            </div>
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-medium rounded-lg cursor-pointer">
              <FileUp className="w-3.5 h-3.5 text-blue-600" />
              <span>Đổi tệp khác</span>
              <input
                type="file"
                accept=".json,.txt,.zip"
                multiple
                onChange={handleFilesSelected}
                className="hidden"
              />
            </label>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-[13px] text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                <tr>
                  <th className="px-5 py-3 font-semibold">Tuyến chuyển đổi</th>
                  <th className="px-5 py-3 font-semibold text-right">Số nhãn thật</th>
                  <th className="px-5 py-3 font-semibold text-right">Khôi phục ID</th>
                  <th className="px-5 py-3 font-semibold text-right">Max Tâm (m)</th>
                  <th className="px-5 py-3 font-semibold text-right">Max Kích thước (m)</th>
                  <th className="px-5 py-3 font-semibold text-right">Max 8 Đỉnh (m)</th>
                  <th className="px-5 py-3 font-semibold text-right">Chiếu đích (rad)</th>
                  <th className="px-5 py-3 font-semibold text-right">Max Góc A&apos; (rad)</th>
                  <th className="px-5 py-3 font-semibold text-right">Thời gian</th>
                  <th className="px-5 py-3 font-semibold">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {suite.routes.map((r) => (
                  <tr key={r.routeLabel} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5 font-sans font-semibold text-slate-900 whitespace-nowrap">
                      {r.routeLabel}
                    </td>
                    <td className="px-5 py-3.5 text-right text-slate-700">{r.evaluatedCount}</td>
                    <td className="px-5 py-3.5 text-right text-emerald-700 font-semibold">
                      {r.idExactRate.toFixed(0)}%
                    </td>
                    <td className="px-5 py-3.5 text-right text-slate-700">
                      {r.maxCenterErrorM.toExponential(2)}
                    </td>
                    <td className="px-5 py-3.5 text-right text-slate-700">
                      {r.maxDimErrorM.toExponential(2)}
                    </td>
                    <td className="px-5 py-3.5 text-right text-blue-700 font-semibold">
                      {r.maxCornerErrorM.toExponential(2)}
                    </td>
                    <td className="px-5 py-3.5 text-right text-amber-700">
                      {r.maxTargetProjRad.toFixed(4)}
                    </td>
                    <td className="px-5 py-3.5 text-right text-slate-700">
                      {r.maxRotErrorRad.toExponential(2)}
                    </td>
                    <td className="px-5 py-3.5 text-right text-slate-500">
                      {r.durationMs.toFixed(1)} ms
                    </td>
                    <td className="px-5 py-3.5 font-sans whitespace-nowrap">
                      {r.roundTripOk ? (
                        <span className="inline-flex items-center gap-1.5 text-emerald-700 font-semibold">
                          <CheckCircle2 className="w-4 h-4" /> Đạt
                        </span>
                      ) : (
                        <div className="space-y-0.5">
                          <span className="inline-flex items-center gap-1.5 text-rose-700 font-semibold">
                            <XCircle className="w-4 h-4" /> Lỗi
                          </span>
                          <p className="text-[11.5px] text-rose-600 whitespace-normal max-w-xs">
                            {r.notes}
                          </p>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Optional On-Demand Software Unit Tests (never pre-populated) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 border-b border-slate-200">
          <div>
            <h2 className="text-[15px] font-bold text-slate-900">
              Bộ kiểm thử đơn vị thuật toán (12 ca biên EC01–EC12)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Các ca unit test riêng để kiểm tra cơ chế tự chặn lỗi (sửa ngầm chữ ký metadata, DontCare -1, trùng ID, lệch -90° LiDAR). Chỉ chạy khi bạn bấm nút.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRunUnitBenchmarks}
            className="inline-flex items-center gap-2 px-4 py-2 text-[13px] font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5 text-blue-600" />
            <span>{unitBenchmarks ? 'Chạy lại 12 Unit Test' : 'Chạy 12 Unit Test'}</span>
          </button>
        </div>

        {!unitBenchmarks ? (
          <div className="px-6 py-5 text-[13px] text-slate-500">
            Chưa chạy bộ kiểm thử đơn vị. Bấm &quot;Chạy 12 Unit Test&quot; ở bên phải nếu bạn muốn kiểm tra các ca biên bảo vệ lỗi.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {unitBenchmarks.map((ec) => (
              <div
                key={ec.id}
                className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50/70"
              >
                <div>
                  <div className="flex items-center gap-2.5">
                    <span className="text-xs font-mono font-semibold text-blue-700">
                      {ec.id}
                    </span>
                    <span className="text-sm font-semibold text-slate-900">{ec.name}</span>
                  </div>
                  <p className="text-[13px] font-mono text-slate-600 mt-1">{ec.detail}</p>
                </div>
                <div className="shrink-0 text-[13px] font-semibold">
                  {ec.passed ? (
                    <span className="inline-flex items-center gap-1.5 text-emerald-700">
                      <CheckCircle2 className="w-4 h-4" /> Đạt
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-rose-700">
                      <XCircle className="w-4 h-4" /> Thất bại
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
