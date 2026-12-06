import React, { useState } from 'react';
import { Download, Copy, Check, FileText } from 'lucide-react';
import { CLASS_MAPPING_TABLE } from '../core/classMapping';
import { ALGORITHM_SPEC_MARKDOWN } from '../docs/algorithmSpec';

const FORMAT_CONVENTION_ROWS = [
  {
    criterion: 'Hệ tọa độ nhãn & Point Cloud',
    cvat: 'LiDAR trên nóc xe (trùng hệ Point Cloud)',
    bat: 'LiDAR trên nóc xe (OpenLABEL sensor_cs)',
    nuscenes: 'Nhãn Global; LIDAR_TOP thực tế thường xoay ~ -90° quanh Z',
    kitti: 'Camera 0 rectified (R_rect × Tr_velo_cam)',
  },
  {
    criterion: 'Chiều 3 trục (X, Y, Z)',
    cvat: 'X: Tới trước · Y: Trái · Z: Lên',
    bat: 'X: Tới trước · Y: Trái · Z: Lên',
    nuscenes: 'X: Đông · Y: Bắc · Z: Lên (Global)',
    kitti: 'X: Phải · Y: Xuống đất · Z: Tới trước',
  },
  {
    criterion: 'Điểm neo tọa độ',
    cvat: 'Tâm giữa khối hộp',
    bat: 'Tâm giữa khối hộp',
    nuscenes: 'Tâm giữa khối hộp',
    kitti: 'Tâm đáy hộp đứng (y_đáy = y_tâm + h/2)',
  },
  {
    criterion: 'Thứ tự kích thước',
    cvat: '[Dài, Rộng, Cao] (l, w, h)',
    bat: '[Dài, Rộng, Cao] (l, w, h)',
    nuscenes: '[Rộng, Dài, Cao] (w, l, h)',
    kitti: '[Cao, Rộng, Dài] (h, w, l)',
  },
  {
    criterion: 'Biểu diễn góc xoay',
    cvat: 'Euler XYZ (rad, thứ tự Z·Y·X)',
    bat: 'Quaternion [qx, qy, qz, qw]',
    nuscenes: 'Quaternion [qw, qx, qy, qz]',
    kitti: '1 góc phẳng rotation_y (rad)',
  },
  {
    criterion: 'Kiểu ID & Vùng bỏ qua',
    cvat: 'track_id (số/chuỗi) + id bản ghi',
    bat: 'Object key (chuỗi theo frame)',
    nuscenes: 'instance_token + sample_annotation.token',
    kitti: 'Tracked >= 0; riêng DontCare dùng -1 (tách riêng trước)',
  },
];

const DIRECT_8_MATRIX_LIST = [
  '1. CVAT 3D → nuScenes (Ma trận công thức 1)',
  '2. nuScenes → CVAT 3D (Ma trận công thức 2)',
  '3. CVAT 3D → KITTI Tracking (Ma trận công thức 3)',
  '4. KITTI Tracking → CVAT 3D (Ma trận công thức 4)',
  '5. 3D-BAT → nuScenes (Ma trận công thức 5)',
  '6. nuScenes → 3D-BAT (Ma trận công thức 6)',
  '7. 3D-BAT → KITTI Tracking (Ma trận công thức 7)',
  '8. KITTI Tracking → 3D-BAT (Ma trận công thức 8)',
];

export const AlgorithmSpecView: React.FC = () => {
  const [copied, setCopied] = useState(false);

  const downloadDocument = (ext: 'md' | 'txt') => {
    const content = ALGORITHM_SPEC_MARKDOWN;
    const blob = new Blob([content], {
      type: ext === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Mo_ta_thuat_toan_chuyen_doi_3D_N1-03B.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(ALGORITHM_SPEC_MARKDOWN);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback handled silently
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Download Actions */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl space-y-1">
          <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-slate-900">
            Trình bày Hội đồng &amp; Kiến trúc Canonical IR
          </h1>
          <p className="text-[13.5px] text-slate-600 leading-relaxed">
            Từ bài toán 8 ma trận riêng lẻ đến kiến trúc trạm trung gian Canonical IR (&quot;tiếng Anh chung&quot;), chuyển đổi Data ↔ Data, mở rộng BDD100K / IDD và bảo toàn 100% phần thiếu.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4 text-slate-500" />}
            <span>{copied ? 'Đã sao chép' : 'Sao chép .MD'}</span>
          </button>
          <button
            type="button"
            onClick={() => downloadDocument('txt')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <FileText className="w-4 h-4 text-slate-500" />
            <span>Tải .TXT</span>
          </button>
          <button
            type="button"
            onClick={() => downloadDocument('md')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-semibold text-slate-900 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4 text-blue-600" />
            <span>Tải .MD</span>
          </button>
        </div>
      </div>

      {/* Narrative 01 & 02: Requirements/Goals + The 8-Matrix Problem vs English-Hub Idea */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-3">
            <div className="text-xs font-semibold text-blue-600">01 · Yêu cầu đề tài &amp; Mục tiêu đầu ra</div>
            <h2 className="text-lg font-bold text-slate-900">
              Chuẩn hóa chuyển đổi nhãn 3D Cuboid hai chiều không thất thoát dữ liệu
            </h2>
            <ul className="space-y-2 text-[13.5px] text-slate-600 leading-relaxed list-disc pl-5">
              <li>
                <strong className="text-slate-900">Chuyển đổi đa chiều:</strong> Liên thông trơn tru giữa các bộ dữ liệu tự hành (<code className="font-mono text-slate-800">nuScenes</code>, <code className="font-mono text-slate-800">KITTI Tracking</code>) và các công cụ gán nhãn (<code className="font-mono text-slate-800">CVAT 3D</code>, <code className="font-mono text-slate-800">3D-BAT</code>).
              </li>
              <li>
                <strong className="text-slate-900">Đúng hình học tuyệt đối:</strong> Giữ khớp tọa độ tâm, kích thước, góc xoay 3 trục (kể cả góc gắn LiDAR lệch <code className="font-mono text-slate-800">-90°</code>), sai số trên cả 8 đỉnh khối hộp ở mức <span className="font-mono text-blue-700 font-semibold">≤ 10⁻⁷ m</span>.
              </li>
              <li>
                <strong className="text-slate-900">Bảo toàn danh tính &amp; Đầu ra chạy thật:</strong> Giữ 100% kiểu và giá trị ID (<code className="font-mono text-slate-800">&quot;00042&quot;</code>, <code className="font-mono text-slate-800">DontCare</code>), xuất trọn bộ <code className="font-mono text-slate-800">.pcd</code> + 6 góc camera nạp trực tiếp vào <code className="font-mono text-slate-800">app.cvat.ai</code> và <code className="font-mono text-slate-800">3D-BAT</code>.
              </li>
            </ul>
          </div>

          <div className="space-y-3 lg:border-l lg:border-slate-200 lg:pl-6">
            <div className="text-xs font-semibold text-amber-700">02 · Vấn đề cốt lõi: Bài toán 8 ma trận khi chuyển trực tiếp</div>
            <h2 className="text-lg font-bold text-slate-900">
              Tại sao viết công thức nối thẳng từng cặp lại rất dễ sai &amp; bùng nổ bảo trì?
            </h2>
            <p className="text-[13.5px] text-slate-600 leading-relaxed">
              Chỉ riêng với <strong className="text-slate-900">2 loại nhãn</strong> (<code className="font-mono text-slate-800">nuScenes</code>, <code className="font-mono text-slate-800">KITTI</code>) và <strong className="text-slate-900">2 công cụ</strong> (<code className="font-mono text-slate-800">CVAT 3D</code>, <code className="font-mono text-slate-800">3D-BAT</code>), nếu chuyển trực tiếp qua lại đã cần tới <strong className="text-slate-900">8 ma trận / công thức chuyển đổi riêng biệt</strong> (chưa kể chuyển chéo data ↔ data lên tới <span className="font-mono">12</span> công thức). Cứ đổi qua một công cụ khác hoặc sang bộ dữ liệu mới là lại phải viết thêm một công thức mới hoàn toàn khác.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
              {DIRECT_8_MATRIX_LIST.map((line) => (
                <div key={line} className="truncate">{line}</div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Narrative 03 & 04: Visual Architecture Hub (English Analogy + Unlimited BDD/IDD + Metadata Vault) */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="space-y-1.5">
          <div className="text-xs font-semibold text-blue-600">03 · Ý tưởng đột phá: Ngôn ngữ chung Canonical IR &amp; Kho lưu phần thiếu</div>
          <h2 className="text-lg font-bold text-slate-900">
            Ví như chọn &quot;Tiếng Anh&quot; làm ngôn ngữ chung cho mọi quốc gia thay vì phiên dịch từng cặp
          </h2>
          <p className="text-[13.5px] text-slate-600 leading-relaxed max-w-4xl">
            Thay vì mỗi cặp quốc gia phải học ngôn ngữ của nhau (<span className="font-mono text-slate-800">O(N²)</span> công thức), mọi định dạng đều đi qua trạm trung gian chuẩn duy nhất mang tên <strong className="text-slate-900">Canonical IR</strong> (<span className="font-mono text-slate-800">O(N)</span> bộ đọc/ghi). Nhờ vậy, hệ thống không bị gò bó bởi số lượng công cụ hay loại data: chuyển tự do <strong className="text-slate-900">Data ↔ Data</strong> (<code className="font-mono text-slate-800">nuScenes ↔ KITTI</code>), cắm thêm <strong className="text-slate-900">BDD100K, IDD</strong> chỉ bằng 1 adapter, và lưu lại toàn bộ phần bên đích không hỗ trợ vào <code className="font-mono text-slate-800">metadata.json</code>.
          </p>
        </div>

        {/* Clean SVG Hub-and-Spoke Diagram */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 sm:p-6 overflow-x-auto">
          <svg
            viewBox="0 0 920 290"
            className="w-full min-w-[680px] h-auto select-none"
            role="img"
            aria-label="Sơ đồ trạm trung gian Canonical IR kết nối bộ dữ liệu và công cụ gán nhãn"
          >
            <defs>
              <marker id="arrowBlue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#2563eb" />
              </marker>
              <marker id="arrowSlate" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
              </marker>
            </defs>

            {/* Left Column: Datasets & Extensible Datasets */}
            <g>
              <text x="16" y="22" fontSize="11" fontWeight="700" fill="#475569">BỘ DỮ LIỆU (DATA)</text>
              <rect x="16" y="34" width="210" height="52" rx="8" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
              <text x="32" y="57" fontSize="13.5" fontWeight="700" fill="#0f172a">nuScenes (Global)</text>
              <text x="32" y="75" fontSize="11" fill="#64748b">[w,l,h] · Quat [w,x,y,z] · LiDAR -90°</text>

              <rect x="16" y="102" width="210" height="52" rx="8" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
              <text x="32" y="125" fontSize="13.5" fontWeight="700" fill="#0f172a">KITTI Tracking (Cam0)</text>
              <text x="32" y="143" fontSize="11" fill="#64748b">[h,w,l] · Tâm đáy · chỉ có góc ry</text>

              <rect x="16" y="170" width="210" height="52" rx="8" fill="#f8fafc" stroke="#2563eb" strokeWidth="1.5" strokeDasharray="5 4" />
              <text x="32" y="193" fontSize="13.5" fontWeight="700" fill="#1d4ed8">Mở rộng: BDD100K · IDD</text>
              <text x="32" y="211" fontSize="11" fill="#475569">+1 Adapter là chạy Data ↔ Data</text>
            </g>

            {/* Connecting Spokes Left -> Hub */}
            <path d="M 226 60 C 280 60, 290 118, 340 118" fill="none" stroke="#2563eb" strokeWidth="1.8" markerEnd="url(#arrowBlue)" markerStart="url(#arrowBlue)" />
            <path d="M 226 128 L 340 128" fill="none" stroke="#2563eb" strokeWidth="1.8" markerEnd="url(#arrowBlue)" markerStart="url(#arrowBlue)" />
            <path d="M 226 196 C 280 196, 290 142, 340 142" fill="none" stroke="#64748b" strokeWidth="1.5" strokeDasharray="4 4" markerEnd="url(#arrowSlate)" markerStart="url(#arrowSlate)" />

            {/* Center Hub: Canonical IR + Metadata Vault */}
            <g>
              <rect x="345" y="46" width="230" height="164" rx="12" fill="#0f172a" stroke="#2563eb" strokeWidth="2" />
              <text x="460" y="73" textAnchor="middle" fontSize="11" fontWeight="700" fill="#93c5fd">TRẠM TRUNG GIAN CHUẨN</text>
              <text x="460" y="96" textAnchor="middle" fontSize="16" fontWeight="700" fill="#ffffff">Canonical IR (&quot;Tiếng Anh&quot;)</text>
              <line x1="365" y1="110" x2="555" y2="110" stroke="#334155" strokeWidth="1" />
              <text x="460" y="130" textAnchor="middle" fontSize="11.5" fill="#cbd5e1">Tâm giữa [x, y, z] · Kích thước [l, w, h]</text>
              <text x="460" y="148" textAnchor="middle" fontSize="11.5" fill="#cbd5e1">Quaternion [qw, qx, qy, qz] · SE(3) 64-bit</text>
              <rect x="365" y="164" width="190" height="32" rx="6" fill="#1e293b" stroke="#38bdf8" strokeWidth="1" />
              <text x="460" y="184" textAnchor="middle" fontSize="11" fontWeight="600" fill="#e0f2fe">+ Kho Metadata lưu phần thiếu (R_res, ID)</text>
            </g>

            {/* Connecting Spokes Hub -> Right */}
            <path d="M 575 110 C 630 110, 640 72, 694 72" fill="none" stroke="#2563eb" strokeWidth="1.8" markerEnd="url(#arrowBlue)" markerStart="url(#arrowBlue)" />
            <path d="M 575 134 C 630 134, 640 144, 694 144" fill="none" stroke="#2563eb" strokeWidth="1.8" markerEnd="url(#arrowBlue)" markerStart="url(#arrowBlue)" />
            <path d="M 575 158 C 630 158, 640 202, 694 202" fill="none" stroke="#64748b" strokeWidth="1.5" strokeDasharray="4 4" markerEnd="url(#arrowSlate)" markerStart="url(#arrowSlate)" />

            {/* Right Column: Labeling Tools */}
            <g>
              <text x="694" y="22" fontSize="11" fontWeight="700" fill="#475569">CÔNG CỤ GÁN NHÃN (TOOLS)</text>
              <rect x="694" y="46" width="210" height="52" rx="8" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
              <text x="710" y="69" fontSize="13.5" fontWeight="700" fill="#0f172a">CVAT 3D (Datumaro)</text>
              <text x="710" y="87" fontSize="11" fill="#64748b">Euler XYZ · Binary .pcd · 6-Cam</text>

              <rect x="694" y="118" width="210" height="52" rx="8" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
              <text x="710" y="141" fontSize="13.5" fontWeight="700" fill="#0f172a">3D-BAT (OpenLABEL)</text>
              <text x="710" y="159" fontSize="11" fill="#64748b">Quat [x,y,z,w] · ASCII .pcd</text>

              <rect x="694" y="188" width="210" height="44" rx="8" fill="#f8fafc" stroke="#2563eb" strokeWidth="1.5" strokeDasharray="5 4" />
              <text x="710" y="214" fontSize="12.5" fontWeight="700" fill="#1d4ed8">Tool ↔ Tool hoặc Data ↔ Data</text>
            </g>

            {/* Bottom Callout Summary inside SVG */}
            <text x="460" y="264" textAnchor="middle" fontSize="12" fontWeight="600" fill="#0f172a">
              Kết quả: Không giới hạn công cụ/data mới · Không mất dữ liệu khi chuẩn đích thiếu trường (nhờ metadata.json niêm phong 2 chữ ký)
            </text>
          </svg>
        </div>

        {/* 3 Key Pillars of Canonical Solution */}
        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200 pt-2 text-[13px]">
          <div className="pb-4 md:pb-0 md:pr-6 space-y-1.5">
            <div className="font-bold text-slate-900">1. Chuyển tự do Data ↔ Data &amp; Tool ↔ Tool</div>
            <p className="text-slate-600 leading-relaxed">
              Hệ thống không bó buộc chỉ đi từ Tool sang Data. Do mọi nguồn đều quy về Canonical IR, bạn có thể chuyển trực tiếp <code className="font-mono text-slate-800">nuScenes ↔ KITTI</code>, <code className="font-mono text-slate-800">CVAT ↔ 3D-BAT</code> hoặc xuất chạy lẫn nhau.
            </p>
          </div>
          <div className="py-4 md:py-0 md:px-6 space-y-1.5">
            <div className="font-bold text-slate-900">2. Mở rộng BDD100K, IDD không giới hạn</div>
            <p className="text-slate-600 leading-relaxed">
              Muốn hỗ trợ thêm <strong className="text-slate-900">BDD100K</strong> hay <strong className="text-slate-900">IDD</strong>, kỹ sư chỉ cần viết thêm <strong className="text-slate-900">1 bộ Đọc/Ghi nối với Canonical</strong> — toàn bộ các tuyến chuyển đổi tới CVAT, 3D-BAT, nuScenes, KITTI lập tức hoạt động ngay.
            </p>
          </div>
          <div className="pt-4 md:pt-0 md:pl-6 space-y-1.5">
            <div className="font-bold text-slate-900">3. Lưu lại trọn vẹn phần thiếu của bên kia</div>
            <p className="text-slate-600 leading-relaxed">
              Nếu chuẩn đích làm mất thông tin (như KITTI bỏ độ nghiêng <code className="font-mono text-slate-800">R_res</code>, gộp <code className="font-mono text-slate-800">Van/bus</code>, thiếu token chuỗi), mọi phần thiếu được giữ nguyên trong <code className="font-mono text-slate-800">metadata.json</code> để khôi phục 100% khi quay về.
            </p>
          </div>
        </div>
      </section>

      {/* Part 2: 4-Format Convention Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-base font-bold text-slate-900">
            Bảng đối chiếu quy ước khác biệt giữa 4 định dạng đang hỗ trợ
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Lý do vì sao phải đi qua Canonical IR SE(3) thay vì chép số trực tiếp giữa các tệp.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
              <tr>
                <th className="px-5 py-3 font-semibold">Tiêu chí</th>
                <th className="px-5 py-3 font-semibold">CVAT 3D (Datumaro)</th>
                <th className="px-5 py-3 font-semibold">3D-BAT (OpenLABEL)</th>
                <th className="px-5 py-3 font-semibold">nuScenes (GT)</th>
                <th className="px-5 py-3 font-semibold">KITTI Tracking</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {FORMAT_CONVENTION_ROWS.map((row) => (
                <tr key={row.criterion} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3.5 font-semibold text-slate-900 whitespace-nowrap">
                    {row.criterion}
                  </td>
                  <td className="px-5 py-3.5 text-slate-700">{row.cvat}</td>
                  <td className="px-5 py-3.5 text-slate-700">{row.bat}</td>
                  <td className="px-5 py-3.5 text-slate-700">{row.nuscenes}</td>
                  <td className="px-5 py-3.5 text-slate-700">{row.kitti}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Coordinate & Rotation Math */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3.5">
          <h2 className="text-base font-bold text-slate-900">
            Hệ tọa độ LiDAR (-90°), Calibration &amp; Tâm đáy
          </h2>
          <div className="space-y-3 text-[13px] text-slate-600 leading-relaxed">
            <div>
              <p className="font-semibold text-slate-900">1. nuScenes Global ↔ LiDAR thực tế (~ -90°):</p>
              <p className="mt-1">
                Phép ghép <code className="font-mono text-blue-700">T_lidar_global = ego_pose(t_lidar) × lidar_calib</code> đã bao gồm góc lắp cảm biến thực tế (~ -90° quanh Z trên <code className="font-mono text-slate-800">v1.0-mini</code>); tuyệt đối không hoán trục thủ công thêm lần nữa.
              </p>
            </div>
            <div>
              <p className="font-semibold text-slate-900">2. LiDAR ↔ Camera &amp; KITTI Calib:</p>
              <p className="mt-1">
                Khi LiDAR và Camera khác timestamp: <code className="font-mono text-blue-700">T_lidar_cam = (ego(t_cam) × cam_calib)⁻¹ × (ego(t_lidar) × lidar_calib)</code>. Với bộ calib KITTI thực tế, dùng <code className="font-mono text-slate-800">R_rect × Tr_velo_cam</code> sang Cam0 rectified và <code className="font-mono text-slate-800">P2</code>.
              </p>
            </div>
            <div>
              <p className="font-semibold text-slate-900">3. Chính sách tâm hộp nghiêng khi sang KITTI:</p>
              <p className="mt-1">
                Giữ nguyên tâm hình học 3D của hộp bị nghiêng, dựng hộp đứng <code className="font-mono text-slate-800">ry</code>-only rồi đặt <code className="font-mono text-blue-700">y_đáy = y_tâm + height/2</code>.
              </p>
            </div>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3.5">
          <h2 className="text-base font-bold text-slate-900">
            Ma trận B_obj_in_cam0 (det=+1) &amp; Lưu phần dư R_res
          </h2>
          <div className="space-y-3 text-[13px] text-slate-600 leading-relaxed">
            <div>
              <p className="font-semibold text-slate-900">1. Đồng nhất hướng chuẩn trong Canonical IR:</p>
              <p className="mt-1">
                Đổi thứ tự Quaternion nuScenes <code className="font-mono text-slate-800">[w,x,y,z]</code> ↔ 3D-BAT <code className="font-mono text-slate-800">[qx,qy,qz,qw]</code> áp dụng sau khi đã đồng bộ hệ tọa độ &amp; trục local (<code className="font-mono text-slate-800">+X</code> mũi xe). CVAT dùng <code className="font-mono text-slate-800">Rz(rz)·Ry(ry)·Rx(rx)</code>.
              </p>
            </div>
            <div>
              <p className="font-semibold text-slate-900">2. Ma trận B_obj_in_cam0 (mũi=+X_cam, trái=+Z_cam, trên=-Y_cam):</p>
              <pre className="mt-1.5 p-3 rounded-lg bg-slate-900 text-sky-200 font-mono text-xs leading-snug overflow-x-auto">
{`B_obj_in_cam0 = [ [1, 0,  0],
                  [0, 0, -1],
                  [0, 1,  0] ]   (det = +1)`}
              </pre>
            </div>
            <div>
              <p className="font-semibold text-slate-900">3. Tính phần dư R_res theo đúng ry đã làm tròn:</p>
              <p className="mt-1">
                Dựng <code className="font-mono text-blue-700">P_ghi = RotY(ry_ghi) × B_obj_in_cam0</code> từ số <code className="font-mono text-slate-800">ry_ghi</code> xuất TXT rồi lưu <code className="font-mono text-blue-700">R_res = P_ghi⁻¹ · R_gốc</code> vào <code className="font-mono text-slate-800">metadata.json</code> để khôi phục 0.000 rad sai số.
              </p>
            </div>
          </div>
        </section>
      </div>

      {/* 14-Class Full Mapping Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-base font-bold text-slate-900">
            Bảng ánh xạ 14 lớp qua Canonical IR (Chính xác 1-1 vs Bảo toàn tên gốc qua Metadata)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Khi chuyển sang chuẩn có ít lớp hơn (như KITTI gộp <code className="font-mono">Van → Car</code>, <code className="font-mono">bus → Tram</code>), tên lớp chi tiết gốc được giữ trong <code className="font-mono">metadata.json</code>.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] text-left font-mono">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 font-sans text-xs">
              <tr>
                <th className="px-5 py-3 font-semibold">Canonical</th>
                <th className="px-5 py-3 font-semibold">Đọc nuScenes</th>
                <th className="px-5 py-3 font-semibold">Đọc KITTI</th>
                <th className="px-5 py-3 font-semibold">CVAT / 3D-BAT</th>
                <th className="px-5 py-3 font-semibold">Ghi KITTI</th>
                <th className="px-5 py-3 font-semibold">Loại ánh xạ KITTI</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {CLASS_MAPPING_TABLE.map((row) => (
                <tr key={row.canonical} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3 font-semibold text-slate-900">{row.canonical}</td>
                  <td className="px-5 py-3 text-slate-700">{row.nuscenesReadAliases.join(', ')}</td>
                  <td className="px-5 py-3 text-slate-700">
                    {row.kittiReadAliases.length > 0 ? row.kittiReadAliases.join(', ') : '—'}
                  </td>
                  <td className="px-5 py-3 text-slate-700">
                    {row.cvat} / {row.openlabel}
                  </td>
                  <td className="px-5 py-3 text-slate-700">{row.kitti}</td>
                  <td className="px-5 py-3 font-sans">
                    {row.kittiWriteKind === 'exact' ? (
                      <span className="text-emerald-700 font-semibold">Chính xác 1-1</span>
                    ) : (
                      <span className="text-amber-700 font-semibold">Chính sách / Lưu gốc ở metadata</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Integrity & Verification Criteria */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h2 className="text-base font-bold text-slate-900">
          Chữ ký kép chống sửa ngầm, DontCare &amp; Tiêu chuẩn nghiệm thu 100%
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-[13px] text-slate-600 leading-relaxed">
          <div className="space-y-2">
            <p className="font-bold text-slate-900">Quy tắc toàn vẹn &amp; bảo toàn phần thiếu:</p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li><strong className="text-slate-900">DontCare trước nhất:</strong> tách dòng <code className="font-mono text-slate-800">DontCare</code> vào <code className="font-mono text-slate-800">ignoredRegions</code> trước khi kiểm tra <code className="font-mono text-slate-800">track_id &gt;= 0</code> và duy nhất <code className="font-mono text-slate-800">(sequence, frame, track_id)</code>.</li>
              <li><strong className="text-slate-900">Chữ ký kép 64-bit:</strong> <code className="font-mono text-slate-800">payloadDigest</code> kiểm khớp tệp nhãn; <code className="font-mono text-slate-800">metadataDigest</code> niêm phong phần thông tin thiếu bên trong <code className="font-mono text-slate-800">metadata.json</code>.</li>
              <li><strong className="text-slate-900">Không bịa số đo:</strong> <code className="font-mono text-slate-800">bbox</code> 2D / <code className="font-mono text-slate-800">truncated</code> / <code className="font-mono text-slate-800">occluded</code> thiếu ở nguồn ghi chuẩn <code className="font-mono text-slate-800">-1</code>.</li>
            </ul>
          </div>
          <div className="space-y-2">
            <p className="font-bold text-slate-900">Ngưỡng đạt kiểm định khứ hồi A → Canonical → B → A&apos; (8 tuyến):</p>
            <ul className="list-disc pl-5 space-y-1.5 font-mono tabular-nums text-blue-700">
              <li>Sai số tâm &amp; kích thước: &le; 0.0001 m (0.1 mm)</li>
              <li>Sai số max trên cả 8 đỉnh hộp: &le; 0.0001 m (0.1 mm)</li>
              <li>Sai số góc xoay 3D: &le; 0.0001 rad (~0.0057°, khử q/-q)</li>
              <li>Khớp ID (giá trị + kiểu) &amp; tên lớp gốc: 100%</li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
};
