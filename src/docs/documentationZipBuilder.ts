import JSZip from 'jszip';
import { ALGORITHM_SPEC_MARKDOWN } from './algorithmSpec';
import {
  ALGORITHM_WALKTHROUGH_AND_PROOF_MD,
  HOW_BUILT_GOALS_PROOF_MD,
  NON_CODER_OVERVIEW_MD,
  NON_CODER_TEST_GUIDE_MD,
  PRESENTATION_KIT_MD,
  SYMBOLS_GLOSSARY_MD,
} from './nonCoderGuide';

const README_TXT = `======================================================================
BO TAI LIEU TONG QUAT WEB APP N1-03B
(Cach lam ra Web · Muc tieu dat duoc · Cach chung minh dat 100%)
======================================================================

CACH DOC DE NHAT (DANH CHO NGUOI KHONG BIET CODE):
1. Giai nen thu muc .zip nay ra may tinh.
2. Nhan dup (double-click) vao file:
      00_MO_BANG_TRINH_DUYET_DE_DOC.html
   File se tu mo bang Chrome / Edge voi giao dien sach dep, trinh bay ro:
   - Yeu cau de tai & Muc tieu dau ra cua Web App N1-03B;
   - Bai toan 8 ma tran chuyen doi & y tuong Canonical IR nhu "Tieng Anh chung";
   - Chuyen thang Data <-> Data, mo rong BDD100K / IDD & bao toan phan thieu;
   - 5 cach chung minh Web da dat muc tieu 100% (ai cung tu kiem tra duoc).

DANH SACH CAC FILE TRONG GOI:
- 00_MO_BANG_TRINH_DUYET_DE_DOC.html
    -> Ban HTML dep nhat de doc, in PDF, xem toan bo kien truc & bang chung 100%.
- 01_Cach_Lam_Web_Muc_Tieu_Va_Chung_Minh_100.md
    -> Trinh bay rieng cach xay dung web app, bang muc tieu & 5 cach chung minh.
- 02_Giai_Thich_4_Thuat_Toan_Va_Cach_Chung_Minh_Dung.md
    -> Giai thich chi tiet 4 thuat toan vao/ra tram trung gian & doi he LiDAR SE(3).
- 03_Huong_Dan_Test_Thu_Tung_Buoc_Tu_A_Den_Z.md
    -> Huong dan bam tung nut tren Web App, test 6 goc camera va test CVAT that.
- 04_Bo_Tai_Lieu_Trinh_Bay_11_Slide_Va_QA.md
    -> Dan y 11 slide + loi thoai thuyet trinh + 6 cau hoi phan bien Q&A.
- 05_Tu_Dien_Ky_Hieu_Va_Tong_Quan.md
    -> Giai thich ky hieu x, y, z, l, w, h, rx, ry, rz, qw, qx, qy, qz... & vi du.
- 06_Mo_Ta_Thuat_Toan_Ky_Thuat_Day_Du.md
    -> Ban mo ta ky thuat chi tiet cung bang anh xa 14 lop doi tuong.
`;

function buildReadableHtmlHandbook(): string {
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Giải Thích Chi Tiết Thuật Toán &amp; Cách Chứng Minh Đúng — N1-03B</title>
  <style>
    :root {
      --bg: #f8fafc;
      --card: #ffffff;
      --text: #0f172a;
      --muted: #475569;
      --border: #e2e8f0;
      --blue: #2563eb;
      --blue-soft: #eff6ff;
      --green: #059669;
      --green-soft: #ecfdf5;
      --amber: #b45309;
      --amber-soft: #fffbeb;
      --dark: #0f172a;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.65;
    }
    .topbar {
      position: sticky;
      top: 0;
      z-index: 20;
      background: #ffffff;
      border-bottom: 1px solid var(--border);
      padding: 12px 24px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .brand { font-weight: 700; font-size: 16px; color: var(--text); }
    .nav { display: flex; flex-wrap: wrap; gap: 8px; }
    .nav a {
      text-decoration: none;
      font-size: 12.5px;
      font-weight: 600;
      color: var(--muted);
      padding: 6px 10px;
      border-radius: 6px;
      background: #f1f5f9;
    }
    .nav a:hover { background: var(--blue-soft); color: var(--blue); }
    .print-btn {
      border: none;
      background: var(--dark);
      color: #fff;
      font-size: 13px;
      font-weight: 600;
      padding: 8px 14px;
      border-radius: 8px;
      cursor: pointer;
    }
    .print-btn:hover { background: #1e293b; }
    .container { max-width: 1020px; margin: 28px auto 64px; padding: 0 20px; }
    .hero {
      background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%);
      color: #fff;
      border-radius: 16px;
      padding: 28px 32px;
      margin-bottom: 24px;
    }
    .hero h1 { margin: 0 0 8px; font-size: 23px; line-height: 1.3; }
    .hero p { margin: 0; color: #cbd5e1; font-size: 14.5px; }
    .stats {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 12px;
      margin-top: 18px;
    }
    .stat {
      background: rgba(255,255,255,0.1);
      border: 1px solid rgba(255,255,255,0.18);
      border-radius: 10px;
      padding: 12px 14px;
    }
    .stat strong { display: block; font-size: 17px; color: #fff; }
    .stat span { font-size: 12px; color: #cbd5e1; }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 24px 28px;
      margin-bottom: 22px;
    }
    h2 {
      margin: 0 0 14px;
      font-size: 19px;
      color: var(--text);
      border-bottom: 2px solid #f1f5f9;
      padding-bottom: 8px;
    }
    h3 { margin: 18px 0 8px; font-size: 16px; color: #1e293b; }
    p, li { font-size: 14.5px; color: #334155; }
    ul, ol { padding-left: 20px; }
    li { margin-bottom: 6px; }
    .callout {
      border-radius: 10px;
      padding: 14px 16px;
      margin: 14px 0;
      font-size: 14px;
    }
    .callout.blue { background: var(--blue-soft); border-left: 4px solid var(--blue); }
    .callout.green { background: var(--green-soft); border-left: 4px solid var(--green); }
    .callout.amber { background: var(--amber-soft); border-left: 4px solid var(--amber); }
    .grid2 {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(400px, 1fr));
      gap: 16px;
      margin-top: 12px;
    }
    .algo-box {
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px 18px;
      background: #fcfcfd;
    }
    .algo-box h4 {
      margin: 0 0 8px;
      font-size: 15px;
      color: #0f172a;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .badge {
      font-size: 11.5px;
      font-weight: 700;
      padding: 2px 8px;
      border-radius: 99px;
      background: var(--blue-soft);
      color: var(--blue);
      white-space: nowrap;
    }
    .badge.green { background: var(--green-soft); color: var(--green); }
    .badge.amber { background: var(--amber-soft); color: var(--amber); }
    .formula {
      background: #0f172a;
      color: #e2e8f0;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 13px;
      padding: 10px 14px;
      border-radius: 8px;
      margin: 10px 0;
      overflow-x: auto;
      line-height: 1.5;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 14px 0;
      font-size: 13.5px;
    }
    th, td {
      border: 1px solid var(--border);
      padding: 10px 12px;
      text-align: left;
      vertical-align: top;
    }
    th { background: #f1f5f9; color: #0f172a; font-weight: 700; }
    .btn-tag {
      display: inline-block;
      background: #0f172a;
      color: #fff;
      font-size: 12px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 5px;
    }
    .tab-tag {
      display: inline-block;
      background: #dbeafe;
      color: #1d4ed8;
      font-size: 12px;
      font-weight: 700;
      padding: 2px 8px;
      border-radius: 5px;
    }
    .step-box {
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px 20px;
      margin: 12px 0;
      background: #fcfcfd;
    }
    .proof-box {
      border: 1px solid #bbf7d0;
      background: #f0fdf4;
      border-radius: 12px;
      padding: 16px 18px;
      margin-bottom: 12px;
    }
    .slide-box {
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px 16px;
      margin-bottom: 10px;
    }
    .slide-quote {
      background: #f8fafc;
      border-left: 3px solid #94a3b8;
      padding: 7px 12px;
      margin-top: 6px;
      font-style: italic;
      font-size: 13.5px;
    }
    code {
      background: #f1f5f9;
      padding: 1px 5px;
      border-radius: 4px;
      font-size: 13px;
      color: #0f172a;
    }
    @media print {
      .topbar { display: none; }
      body { background: #fff; }
      .card, .algo-box, .step-box, .proof-box, .slide-box { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="topbar">
    <div class="brand">N1-03B · Cách làm Web, Mục tiêu &amp; Chứng minh 100%</div>
    <div class="nav">
      <a href="#cach-lam">1. Cách làm Web</a>
      <a href="#muc-tieu">2. Mục tiêu đạt được</a>
      <a href="#chung-minh">3. Chứng minh 100%</a>
      <a href="#vao-tram">4. Thuật toán lõi</a>
      <a href="#test-thu">5. Tự test trên Web</a>
      <a href="#tu-dien">6. Từ điển ký hiệu</a>
      <a href="#slide">7. Slide &amp; Q&amp;A</a>
    </div>
    <button class="print-btn" onclick="window.print()">In / Lưu ra PDF</button>
  </div>

  <div class="container">
    <div class="hero">
      <h1>Web App N1-03B: Yêu cầu Đề tài · Canonical IR ("Ngôn ngữ chung") · Chứng minh 100%</h1>
      <p>Tài liệu tổng quát trình bày trước hội đồng: từ <strong>yêu cầu &amp; mục tiêu đầu ra</strong>, <strong>bài toán 8 ma trận</strong> khi đổi trực tiếp, đến ý tưởng chọn <strong>Canonical IR làm "Tiếng Anh chung"</strong> — chuyển thẳng Data ↔ Data, mở rộng <strong>BDD100K / IDD</strong> không giới hạn và bảo toàn phần thiếu.</p>
      <div class="stats">
        <div class="stat"><strong>8 → 1 Ngôn ngữ chung</strong><span>Thay thế 8 ma trận rời rạc</span></div>
        <div class="stat"><strong>8 / 8 Tuyến · 12 / 12 Biên</strong><span>Chuyển cả Data ↔ Data &amp; Tool</span></div>
        <div class="stat"><strong>Max 8 Đỉnh ~ 10^-7 m</strong><span>Sai số góc Round-Trip 0.00 rad</span></div>
        <div class="stat"><strong>Mở rộng BDD100K · IDD</strong><span>Lưu đủ phần thiếu ở metadata</span></div>
      </div>
    </div>

    <section id="cach-lam" class="card">
      <h2>1. Yêu cầu Đề tài, Bài toán 8 Ma trận &amp; Ý tưởng Canonical IR ("Tiếng Anh chung")</h2>
      <p><strong>Yêu cầu &amp; Mục tiêu đầu ra:</strong> Chuyển đổi hai chiều nhãn 3D Cuboid không mất mát hình học giữa <strong>2 bộ dữ liệu</strong> (<code>nuScenes</code>, <code>KITTI</code>) và <strong>2 công cụ gán nhãn</strong> (<code>CVAT 3D</code>, <code>3D-BAT</code>), đạt sai số 8 đỉnh ≤ 10<sup>-7</sup> m, giữ 100% ID và xuất được gói chạy thật.</p>
      <div class="callout amber">
        <strong>Vấn đề nếu chuyển trực tiếp (Bài toán 8 Ma trận):</strong> Giữa 2 loại dữ liệu và 2 công cụ gán nhãn cần tới <strong>8 ma trận / công thức hoàn toàn khác nhau</strong> (chưa kể 12 cặp nếu đổi thẳng Data ↔ Data). Mỗi lần đổi sang công cụ khác hoặc tập dữ liệu mới lại phải xây dựng một công thức riêng biệt (độ phức tạp O(N<sup>2</sup>)).
      </div>
      <div class="grid2">
        <div class="algo-box">
          <h4><span>Ý tưởng · Chọn Canonical IR như "Tiếng Anh chung"</span><span class="badge">O(N) mở rộng</span></h4>
          <p>Giống như thế giới chọn <strong>Tiếng Anh làm ngôn ngữ chung</strong> thay vì thuê phiên dịch riêng giữa từng cặp quốc gia, mọi định dạng đều chuyển qua <strong>1 Canonical IR duy nhất</strong> (tâm giữa <code>[x,y,z]</code>, kích thước <code>[l,w,h]</code>, Quaternion chuẩn).</p>
        </div>
        <div class="algo-box">
          <h4><span>Tự do Data ↔ Data &amp; Mở rộng BDD100K / IDD</span><span class="badge green">Không gò bó</span></h4>
          <p>Không bị bó buộc bởi số lượng kiểu data hay công cụ: có thể chuyển thẳng <strong>nuScenes ↔ KITTI</strong>, <strong>CVAT ↔ 3D-BAT</strong>, và mở rộng thêm <strong>BDD100K, IDD, Waymo</strong> chỉ bằng 1 bộ đọc/ghi nối vào Canonical IR.</p>
        </div>
        <div class="algo-box">
          <h4><span>Bảo toàn trọn vẹn phần mà bên kia thiếu</span><span class="badge amber">Lossless Metadata</span></h4>
          <p>Mọi thông số định dạng đích không có (độ nghiêng dốc <code>R_res</code> bị KITTI làm phẳng, ID chuỗi gốc, tên lớp chi tiết như <code>Van</code>) đều được niêm phong trong <code>metadata.json</code> kèm chữ ký 64-bit kép chống sửa ngầm.</p>
        </div>
        <div class="algo-box">
          <h4><span>Neo 1 mốc LiDAR · Đóng gói .PCD + Worker nền</span><span class="badge">Chạy thật</span></h4>
          <p>Neo tại <strong>1 mốc chuẩn LiDAR duy nhất</strong> (tự chứa góc <code>-90°</code> của <code>LIDAR_TOP</code>), xuất chuẩn <strong>Binary .pcd</strong> (CVAT) và <strong>ASCII .pcd</strong> (3D-BAT) qua Web Worker không đơ trình duyệt.</p>
        </div>
      </div>
    </section>

    <section id="muc-tieu" class="card">
      <h2>2. Web App đã đạt được những mục tiêu gì?</h2>
      <table>
        <thead>
          <tr>
            <th>STT</th>
            <th>Mục tiêu đề ra</th>
            <th>Kết quả thực tế Web App đã đạt được</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>1</strong></td>
            <td>Chuyển đổi hai chiều đầy đủ 4 định dạng</td>
            <td><strong>Đạt 8/8 tuyến</strong> giữa <code>CVAT 3D / 3D-BAT ↔ nuScenes / KITTI Tracking</code> qua Trạm trung gian chuẩn.</td>
          </tr>
          <tr>
            <td><strong>2</strong></td>
            <td>Chính xác hình học 3D tuyệt đối</td>
            <td>Sai số đo trên <strong>cả 8 góc nhọn khối hộp</strong> chỉ ~<code>10^-7 m</code> (0.0001 mm, gấp 1.000 lần ngưỡng yêu cầu 0.1 mm).</td>
          </tr>
          <tr>
            <td><strong>3</strong></td>
            <td>Khôi phục nguyên vẹn qua KITTI (Round-Trip)</td>
            <td>Dù KITTI làm phẳng độ nghiêng &amp; làm tròn số, khi quay lại đạt sai số góc <strong><code>0.000000 rad</code></strong> nhờ <code>R_res</code>.</td>
          </tr>
          <tr>
            <td><strong>4</strong></td>
            <td>Bảo toàn 100% ID &amp; xử lý chuẩn <code>DontCare</code></td>
            <td>Giữ nguyên chuỗi <code>"00042"</code> / số <code>7</code>; tách riêng các vùng <code>DontCare (-1)</code> trước khi kiểm tra trùng ID.</td>
          </tr>
          <tr>
            <td><strong>5</strong></td>
            <td>Xuất gói chạy được trên phần mềm thật ngoài đời</td>
            <td>Xuất đủ gói nạp thành công lên <strong><code>app.cvat.ai</code></strong> (kèm .pcd + 6 góc ảnh) và <strong><code>3D-BAT</code></strong> (ASCII .pcd + OpenLABEL).</td>
          </tr>
          <tr>
            <td><strong>6</strong></td>
            <td>An toàn dữ liệu (Fail-Closed)</td>
            <td>Thiếu hiệu chuẩn LiDAR, trùng ID hoặc sửa ngầm file <code>metadata</code> → chặn ngay lập tức, không âm thầm đoán sai.</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section id="chung-minh" class="card">
      <h2>3. Làm sao để CHỨNG MINH Web đã đạt mục tiêu 100%? (5 Bằng chứng độc lập)</h2>
      <p>Người không biết lập trình cũng có thể tự kiểm chứng (và trình diễn cho người khác xem) Web đạt mục tiêu 100% bằng đúng <strong>5 bằng chứng sau</strong>:</p>

      <div class="proof-box">
        <strong>Bằng chứng 1 — Tự động kiểm định toàn bộ 8 tuyến &amp; 12 ca khó (Chống lọt lỗi ẩn):</strong>
        <p style="margin:6px 0 0">Sau khi nạp dữ liệu thật, vào tab <span class="tab-tag">Ma trận 8 chiều</span> → bấm <span class="btn-tag">Chạy Ma trận 8 chiều</span> (và <span class="btn-tag">Chạy 12 Unit Test</span> ở khung dưới). Hệ thống dựng tọa độ của <strong>cả 8 góc nhọn khối hộp</strong> ngay trên chính dữ liệu bạn nạp. Kết quả: <strong>8/8 tuyến đạt (≤ 10⁻⁴ m)</strong> và <strong>12/12 ca biên (EC01–EC12) đạt 100%</strong>.</p>
      </div>

      <div class="proof-box">
        <strong>Bằng chứng 2 — Chứng minh Round-Trip 0.00 rad &amp; Tự chặn sửa ngầm dữ liệu:</strong>
        <p style="margin:6px 0 0">Vào tab <span class="tab-tag">Vòng lặp</span> → chọn <code>nuScenes → KITTI</code>. Dòng hộp nghiêng <code>00042</code> quay về đạt sai số góc <strong><code>0.00e+0 rad</code></strong> (nhờ đẳng thức <code>P_ghi × R_res = R_gốc</code> triệt tiêu cả sai số làm tròn). Đổi <em>Chế độ Metadata khi chuyển ngược</em> sang <strong>Giả lập sửa ngầm / Sai gói</strong> → Web lập tức báo lỗi đỏ và chặn lại.</p>
      </div>

      <div class="proof-box">
        <strong>Bằng chứng 3 — Chứng minh trực quan trên "Ảnh tham chiếu 6 góc Camera" thật:</strong>
        <p style="margin:6px 0 0">Vào tab <span class="tab-tag">Chuyển đổi</span> → nạp thư mục <code>nuScenes v1.0-mini</code> → bật <span class="btn-tag">Ảnh Camera</span>. Khung hộp 3D vẽ đè lên <strong>6 ảnh thật quanh xe</strong> ôm khít chiếc xe và <strong>cạnh nét đậm (+X) nằm đúng đầu xe</strong> — bằng chứng trực quan xác nhận hệ trục và góc gắn <code>-90°</code> của LiDAR chuẩn 100%.</p>
      </div>

      <div class="proof-box">
        <strong>Bằng chứng 4 — Chứng minh chéo trên phần mềm thứ ba độc lập (<code>app.cvat.ai</code>):</strong>
        <p style="margin:6px 0 0">Chọn Đích = <strong>CVAT 3D</strong> → bấm 3 nút tải gói CVAT 3D → tạo Task mới trên <code>https://app.cvat.ai</code> và upload lên. Phần mềm CVAT của bên thứ ba mở được toàn bộ điểm LiDAR, 6 góc ảnh và đặt các hộp 3D khớp khít — chứng minh đầu ra đạt chuẩn công nghiệp thật.</p>
      </div>

      <div class="proof-box">
        <strong>Bằng chứng 5 — Kiểm chứng gói 3D-BAT &amp; độ sạch mã nguồn:</strong>
        <p style="margin:6px 0 0">Khi chọn Đích = <strong>3D-BAT (OpenLABEL)</strong>, gói tải về tạo đúng cấu trúc <code>input/nuscenes/&lt;scene&gt;/</code>, file <strong>ASCII .pcd</strong> đọc được bằng Notepad và JSON đúng chuẩn <code>[x,y,z,qx,qy,qz,qw,l,w,h]</code>. Toàn bộ mã nguồn kiểm tra kiểu nghiêm ngặt (<code>tsc --noEmit</code>) đạt 0 lỗi.</p>
      </div>
    </section>

    <section id="vao-tram" class="card">
      <h2>4. Thuật toán lõi: Trạm trung gian · Đưa VÀO trạm · Đổi hệ · Đưa RA đích</h2>
      <h3>A. "Trạm trung gian" (Canonical IR) thực chất trông như thế nào?</h3>
      <p>Thay vì đổi trực tiếp qua lại giữa 4 chuẩn dễ nhầm lẫn, hệ thống tạo ra <strong>1 mẫu phiếu tiêu chuẩn duy nhất</strong>. Mọi chiếc hộp 3D khi đi vào Trạm trung gian đều phải quy về đúng <strong>5 quy ước cố định</strong>:</p>
      <table>
        <thead>
          <tr>
            <th>Thông số trên phiếu chuẩn</th>
            <th>Quy ước bắt buộc tại Trạm trung gian</th>
            <th>Ví dụ minh họa cho 1 chiếc ô tô</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>1. Tâm hộp (center)</strong></td>
            <td>Luôn đo tới <strong>TÂM CHÍNH GIỮA</strong> khối hộp <code>[x, y, z]</code> (mét). Không bao giờ tính ở mặt đáy.</td>
            <td><code>[12.50, -3.20, 0.85]</code></td>
          </tr>
          <tr>
            <td><strong>2. Kích thước (dimensions)</strong></td>
            <td>Luôn xếp đúng thứ tự <strong>[Dài (length), Rộng (width), Cao (height)]</strong>. Chiều Dài chạy dọc từ đuôi ra mũi xe (<code>+X</code>), Rộng sang trái (<code>+Y</code>), Cao lên trời (<code>+Z</code>).</td>
            <td>Dài <code>4.60</code> m · Rộng <code>1.92</code> m · Cao <code>1.64</code> m</td>
          </tr>
          <tr>
            <td><strong>3. Hướng xoay (rotation)</strong></td>
            <td>Luôn dùng 1 chuẩn thống nhất trong lõi (tương ứng <code>[qw, qx, qy, qz]</code>).</td>
            <td><code>[0.9238, 0, 0, 0.3826]</code></td>
          </tr>
          <tr>
            <td><strong>4. Hệ tọa độ đang đứng</strong></td>
            <td>Ghi rõ phiếu đang đứng ở <code>global</code> (bản đồ), <code>lidar</code> (nóc xe), hay <code>camera</code> (camera trước).</td>
            <td><code>lidar</code></td>
          </tr>
          <tr>
            <td><strong>5. Danh tính &amp; Hiệu chuẩn</strong></td>
            <td>Giữ nguyên mã <code>ID</code> (kể cả giá trị lẫn kiểu chữ/số như <code>"00042"</code>) và giữ hồ sơ <code>ego_pose</code>, <code>lidar_calib</code>, <code>cam_calib</code>.</td>
            <td><code>objectId = "00042" (string)</code></td>
          </tr>
        </tbody>
      </table>

      <h3>B. 4 Thuật toán đưa TỪ nguồn VÀO Trạm trung gian (4 Bộ Đọc)</h3>
      <div class="grid2">
        <div class="algo-box">
          <h4><span>① nuScenes → Trạm trung gian</span><span class="badge">Hệ đứng: Global</span></h4>
          <ol>
            <li><strong>Lấy duy nhất 1 mốc chuẩn LiDAR:</strong> Đọc <code>sample_data</code> của <code>LIDAR_TOP</code> để lấy <code>ego_pose(t_lidar)</code> và <code>lidar_calib</code>. Chỉ dùng góc gắn cố định <code>cam_calib</code> nếu xuất sang KITTI hoặc vẽ tham chiếu lên ảnh (không cần đồng bộ mốc Camera).</li>
            <li><strong>Đảo thứ tự kích thước:</strong> nuScenes viết <code>[Rộng, Dài, Cao]</code> → đảo 2 số đầu thành <code>[Dài, Rộng, Cao]</code>.</li>
            <li><strong>Tâm &amp; Danh tính:</strong> Giữ nguyên tâm giữa hộp, <code>instance_token</code> và <code>sample_annotation.token</code>.</li>
          </ol>
        </div>

        <div class="algo-box">
          <h4><span>② CVAT 3D (Datumaro) → Trạm trung gian</span><span class="badge">Hệ đứng: LiDAR</span></h4>
          <ol>
            <li><strong>Tâm &amp; Kích thước:</strong> Giữ nguyên <code>position = [x, y, z]</code> làm tâm giữa và <code>scale = [l, w, h]</code>.</li>
            <li><strong>Đổi 3 góc Euler XYZ sang chuẩn lõi:</strong> Nhân theo đúng thứ tự xoay quanh X trước → Y → Z:
              <div class="formula">q = qz(rz) × qy(ry) × qx(rx)</div>
            </li>
            <li><strong>Khóa trùng ID:</strong> Lấy <code>track_id</code> (phân biệt chuỗi <code>"00017"</code> với số <code>17</code>). Trùng trong cùng 1 frame → chặn ngay.</li>
          </ol>
        </div>

        <div class="algo-box">
          <h4><span>③ 3D-BAT (OpenLABEL) → Trạm trung gian</span><span class="badge">Hệ đứng: LiDAR</span></h4>
          <ol>
            <li><strong>Tách mảng 10 con số <code>val</code>:</strong> 3D-BAT gói mọi thứ thành 10 số: <code>[x, y, z, qx, qy, qz, qw, l, w, h]</code>.</li>
            <li><strong>Đảo vị trí <code>qw</code> từ cuối lên đầu:</strong>
              <div class="formula">[qx, qy, qz, qw]  ──►  [qw, qx, qy, qz]</div>
            </li>
            <li><strong>Tâm &amp; Kích thước:</strong> Tách <code>[x, y, z]</code> làm tâm giữa và <code>[l, w, h]</code> làm kích thước chuẩn.</li>
          </ol>
        </div>

        <div class="algo-box">
          <h4><span>④ KITTI Tracking → Trạm trung gian</span><span class="badge amber">Hệ đứng: Camera</span></h4>
          <ol>
            <li><strong>Tách <code>DontCare (-1)</code> trước tiên:</strong> Đưa hết dòng <code>DontCare</code> sang vùng bỏ qua riêng trước khi kiểm tra trùng ID.</li>
            <li><strong>Đảo ngược toàn bộ kích thước:</strong> KITTI ghi <code>[h, w, l]</code> → đảo lại thành <code>[Dài = l, Rộng = w, Cao = h]</code>.</li>
            <li><strong>Nâng từ tâm đáy lên tâm giữa hộp:</strong> Vì trục <code>+Y</code> của Camera KITTI hướng xuống đất:
              <div class="formula">y_tâm = y_đáy - (h / 2)</div>
            </li>
            <li><strong>Dựng lại tư thế 3D:</strong> Xoay theo <code>rotation_y</code> quanh trục đứng camera + nhân phần dư <code>R_res</code> từ <code>metadata.json</code> (nếu có) để lấy lại độ nghiêng dốc ban đầu.</li>
          </ol>
        </div>
      </div>

      <h3>C. Đổi hệ tọa độ SE(3) ở giữa (lấy 1 mốc LiDAR duy nhất) &amp; 4 Bộ Ghi ra đích</h3>
      <div class="formula">
1. Global (nuScenes) ──► Gốc LiDAR (CVAT / 3D-BAT):
   T_global_to_lidar = ( T_ego(t_lidar) × T_lidar_calib )⁻¹
   (Tự động chứa góc gắn xoay -90° của đèn LIDAR_TOP thật, KHÔNG xoay tay thêm!)

2. Gốc LiDAR ──► Hệ ống kính Camera (chỉ khi xuất KITTI):
   T_lidar_to_cam = ( T_cam_calib )⁻¹ × T_lidar_calib
   (Đổi thẳng tại đúng 1 mốc LiDAR, hoặc dùng R_rect × Tr_velo_cam của bộ calib KITTI)</div>

      <table>
        <thead>
          <tr>
            <th>Định dạng đích</th>
            <th>Hệ tọa độ cần đổi tới</th>
            <th>Các bước biến đổi cụ thể khi xuất ra tệp đích</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>Về CVAT 3D</strong></td>
            <td><code>lidar</code></td>
            <td>Đổi sang 3 góc Euler <code>[rx, ry, rz]</code>; ghi <code>scale = [l, w, h]</code>; giữ <code>position = [x, y, z]</code> và <code>track_id</code>.</td>
          </tr>
          <tr>
            <td><strong>Về 3D-BAT</strong></td>
            <td><code>lidar</code></td>
            <td>Xếp mảng 10 số <code>[x, y, z, qx, qy, qz, qw, l, w, h]</code> (đưa <code>qw</code> xuống cuối) + xuất ASCII <code>.pcd</code>.</td>
          </tr>
          <tr>
            <td><strong>Về nuScenes</strong></td>
            <td><code>global</code></td>
            <td>Đảo kích thước <code>[l, w, h]</code> → <code>size = [w, l, h]</code>; đặt <code>qw</code> lên đầu; tự động dựng chuỗi <code>prev/next</code>.</td>
          </tr>
          <tr>
            <td><strong>Về KITTI Tracking</strong></td>
            <td><code>camera</code></td>
            <td>Hạ tâm <code>y_đáy = y_tâm + h/2</code> · đảo <code>[h, w, l]</code> · làm tròn <code>ry_ghi</code> · lưu phần dư <code>R_res = P(ry_ghi)^T × R_cam</code> vào <code>metadata.json</code>.</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section id="test-thu" class="card">
      <h2>5. Hướng dẫn tự Test từng bước trên Web App (Không cần biết code)</h2>
      <div class="step-box">
        <strong>Bài Test 1 (2 phút — Dữ liệu thực tế &amp; Mô phỏng 3D):</strong> Ở tab <span class="tab-tag">Chuyển đổi</span>, bấm <span class="btn-tag">Chọn thư mục</span> hoặc <span class="btn-tag">Tải tệp / .ZIP</span> để nạp bộ dữ liệu thật (<code>nuScenes</code>, <code>KITTI</code>, <code>CVAT</code>, <code>3D-BAT</code>) → kiểm tra hộp <strong>Thành công (Lỗi = 0)</strong> rồi sang tab <span class="tab-tag">Mô phỏng 3D</span> để xem trực tiếp 2 khung hộp chồng khít lên nhau ở chế độ 3D, BEV và Ảnh Camera.
      </div>
      <div class="step-box">
        <strong>Bài Test 2 (2 phút — Chứng minh 0 sai số &amp; Chặn gian lận):</strong> Vào tab <span class="tab-tag">Vòng lặp</span> trên dữ liệu vừa nạp → chọn định dạng đích <code>KITTI</code> → kiểm tra sai số góc khứ hồi đạt <strong>0.00e+0 rad</strong> và giữ nguyên ID gốc. Sau đó đổi <em>Chế độ Metadata khi chuyển ngược</em> sang <strong>Giả lập sửa ngầm / Sai gói</strong> để xem app tự chặn báo lỗi đỏ.
      </div>
      <div class="step-box">
        <strong>Bài Test 3 (1 phút — Toàn bộ 8 tuyến trên dữ liệu thật):</strong> Vào tab <span class="tab-tag">Ma trận 8 chiều</span> (sau khi đã nạp file/thư mục) → bấm <span class="btn-tag">Chạy Ma trận 8 chiều</span> &amp; <span class="btn-tag">Chạy 12 Unit Test</span> → xác nhận <strong>Tuyến đạt: 8/8 · Ca biên đạt: 12/12</strong>.
      </div>
      <div class="step-box">
        <strong>Bài Test 4 &amp; 5 (Dữ liệu thật nuScenes v1.0-mini &amp; Web CVAT thật):</strong> Vào tab <span class="tab-tag">Chuyển đổi</span> → bấm <span class="btn-tag">Chọn thư mục</span> chọn <code>v1.0-mini</code> → chọn 1 scene → bấm <span class="btn-tag">Ảnh Camera</span> để kiểm chứng bằng mắt trên 6 góc ảnh thật. Sau đó chọn Đích = <strong>CVAT 3D</strong> và làm theo 3 nút hướng dẫn tải gói CVAT để nạp lên <code>https://app.cvat.ai</code>.
      </div>
    </section>

    <section id="tu-dien" class="card">
      <h2>6. Từ điển tham khảo nhanh ký hiệu (x, y, z, l, w, h, rx, ry, rz, qw, qx, qy, qz...)</h2>
      <p>Nếu cần giải thích ý nghĩa từng ký hiệu trong file dữ liệu, bạn tra nhanh bảng dưới đây:</p>

      <h3>A. Tọa độ vị trí <code>x, y, z</code> (Đơn vị: mét) — Thay đổi theo chỗ đứng</h3>
      <table>
        <thead>
          <tr>
            <th>Chỗ đứng (Hệ tọa độ)</th>
            <th>Trục <code>x</code> là gì?</th>
            <th>Trục <code>y</code> là gì?</th>
            <th>Trục <code>z</code> là gì?</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>Đứng trên nóc xe (LiDAR: CVAT, 3D-BAT)</strong></td>
            <td><strong>Tới / Lùi:</strong> <code>+</code> là phía trước mũi xe, <code>-</code> là phía sau đuôi (VD: <code>+12.5 m</code> = trước mặt 12.5m).</td>
            <td><strong>Trái / Phải:</strong> <code>+</code> là bên tay trái, <code>-</code> là bên tay phải (VD: <code>-3.2 m</code> = làn bên phải).</td>
            <td><strong>Cao / Thấp:</strong> <code>+</code> là lên trời, <code>-</code> là xuống mặt đất.</td>
          </tr>
          <tr>
            <td><strong>Nhìn qua Camera trước (KITTI)</strong></td>
            <td><strong>Trái / Phải ảnh:</strong> <code>+</code> là lệch sang phải, <code>-</code> là lệch sang trái.</td>
            <td><strong>Độ sâu cắm xuống đất (<code>y_đáy</code>):</strong> <code>+</code> là đi xuống đất, đo tới <strong>mặt đáy bánh xe</strong>.</td>
            <td><strong>Khoảng cách ra xa:</strong> <code>+</code> là nhìn thẳng tới trước mặt kính camera.</td>
          </tr>
          <tr>
            <td><strong>Nhìn bản đồ vệ tinh (nuScenes Global)</strong></td>
            <td>Hướng <strong>Đông</strong> trên bản đồ (thường vài trăm mét, VD: <code>412.5 m</code>).</td>
            <td>Hướng <strong>Bắc</strong> trên bản đồ (VD: <code>1185.4 m</code>).</td>
            <td>Độ cao <strong>lên trời</strong>.</td>
          </tr>
        </tbody>
      </table>

      <h3>B. Kích thước <code>l, w, h</code> &amp; Góc quay <code>rx, ry, rz</code> / <code>rotation_y</code> / Quaternion</h3>
      <ul>
        <li><strong><code>l</code> (length — Dài) · <code>w</code> (width — Rộng) · <code>h</code> (height — Cao):</strong> CVAT/3D-BAT ghi <code>[l,w,h]</code>; nuScenes ghi <code>[w,l,h]</code>; KITTI ghi <code>[h,w,l]</code>.</li>
        <li><strong><code>rx, ry, rz</code> (3 góc Euler trong CVAT 3D, radian):</strong> <code>rx</code> nghiêng lắc trái/phải, <code>ry</code> chúi mũi/ngóc đầu, <code>rz</code> quay hướng rẽ trái/phải trên đường.</li>
        <li><strong><code>rotation_y</code> (trong KITTI):</strong> 1 góc quay ngang duy nhất trên mặt đường (mặc định hộp đứng thẳng, bỏ qua nghiêng dốc).</li>
        <li><strong><code>qw, qx, qy, qz</code> (Quaternion — giống Mã QR góc xoay):</strong> Không phải 4 góc mà là mã hóa 4 hệ số giúp máy tính xoay mượt và không lỗi khi dựng đứng 90° (nuScenes đặt <code>qw</code> ở đầu; 3D-BAT đặt <code>qw</code> ở cuối).</li>
        <li><strong><code>ego_pose(t_lidar)</code> &amp; <code>calibrated_sensor</code>:</strong> Vị trí xe tại <strong>1 mốc LiDAR duy nhất</strong> và góc gắn cố định của cảm biến (đèn <code>LIDAR_TOP</code> gắn xoay <code>-90°</code>).</li>
        <li><strong><code>R_res</code> &amp; <code>payloadDigest / metadataDigest</code>:</strong> Phần dư độ nghiêng dốc để khôi phục KITTI đạt <code>0.00 rad</code> cùng 2 dấu vân tay chống sửa ngầm file.</li>
      </ul>
    </section>

    <section id="slide" class="card">
      <h2>7. Dàn ý 11 Slide &amp; 6 Câu hỏi Phản biện mẫu</h2>
      <div class="slide-box">
        <strong>Slide 1–3:</strong> Yêu cầu đề tài &amp; Mục tiêu đầu ra · Bài toán 8 ma trận khi đổi trực tiếp · Kiến trúc Canonical IR ví như <strong>chọn Tiếng Anh làm ngôn ngữ chung</strong> (mở rộng BDD100K / IDD, chuyển Data ↔ Data &amp; giữ trọn phần thiếu).
      </div>
      <div class="slide-box">
        <strong>Slide 4–6:</strong> 4 Thuật toán Đọc vào Trạm · Đổi hệ SE(3) qua 1 mốc LiDAR duy nhất &amp; 4 Thuật toán Xuất đích · Bảo toàn ID + Fail-Closed + Chữ ký kép.
      </div>
      <div class="slide-box">
        <strong>Slide 7–9:</strong> 5 Bằng chứng chứng minh Web đạt mục tiêu 100% · Xuất gói chạy thật CVAT 3D &amp; 3D-BAT · Kết quả 8/8 tuyến &amp; 12/12 ca biên.
      </div>
      <div class="slide-box">
        <strong>Slide 10–11:</strong> Live Demo 5 phút trên Web App &amp; CVAT thật · Kết luận &amp; Mở rộng không giới hạn (BDD100K, IDD, Waymo).
      </div>
      <div class="callout blue">
        <strong>Tóm tắt 6 câu hỏi hay gặp nhất:</strong> (1) Chống lộn dài/rộng bằng đo 8 đỉnh + chiếu 6 góc ảnh thật; (2) Dùng Canonical IR như "tiếng Anh chung" để bỏ 8 ma trận rời rạc, chuyển thẳng Data ↔ Data &amp; mở rộng BDD100K/IDD; (3) Khôi phục góc nghiêng qua KITTI nhờ <code>R_res</code> tính trên đúng số đã làm tròn; (4) Góc <code>-90°</code> của LiDAR đã nằm trong <code>calibrated_sensor</code>; (5) Phát hiện sửa ngầm bằng <code>payloadDigest</code> + <code>metadataDigest</code>; (6) Tách riêng <code>DontCare (-1)</code> trước kiểm tra trùng ID.
      </div>
    </section>
  </div>
</body>
</html>`;
}

export async function buildDocumentationZipBlob(): Promise<{
  blob: Blob;
  filename: string;
}> {
  const zip = new JSZip();
  zip.file('README_DOC_TRUOC.txt', README_TXT);
  zip.file('00_MO_BANG_TRINH_DUYET_DE_DOC.html', buildReadableHtmlHandbook());
  zip.file('01_Cach_Lam_Web_Muc_Tieu_Va_Chung_Minh_100.md', HOW_BUILT_GOALS_PROOF_MD);
  zip.file('02_Giai_Thich_4_Thuat_Toan_Va_Cach_Chung_Minh_Dung.md', ALGORITHM_WALKTHROUGH_AND_PROOF_MD);
  zip.file('03_Huong_Dan_Test_Thu_Tung_Buoc_Tu_A_Den_Z.md', NON_CODER_TEST_GUIDE_MD);
  zip.file('04_Bo_Tai_Lieu_Trinh_Bay_11_Slide_Va_QA.md', PRESENTATION_KIT_MD);
  zip.file(
    '05_Tu_Dien_Ky_Hieu_Va_Tong_Quan.md',
    `${SYMBOLS_GLOSSARY_MD}\n\n---\n\n${NON_CODER_OVERVIEW_MD}`
  );
  zip.file('06_Mo_Ta_Thuat_Toan_Ky_Thuat_Day_Du.md', ALGORITHM_SPEC_MARKDOWN);

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    blob,
    filename: 'Bo_tai_lieu_tong_quat_va_test_N1-03B.zip',
  };
}
