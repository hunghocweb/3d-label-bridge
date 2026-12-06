import { CLASS_MAPPING_TABLE } from '../core/classMapping';

export const ALGORITHM_SPEC_MARKDOWN = `# BẢNG MÔ TẢ CHI TIẾT THUẬT TOÁN CHUYỂN ĐỔI NHÃN CUBOID 3D (ĐỀ TÀI N1-03B — BẢN CHUẨN HÓA KỸ THUẬT)

> Tài liệu này giải thích từng bước quy trình chuyển đổi dữ liệu gắn nhãn hộp 3D (3D Cuboid) giữa **2 ứng dụng gán nhãn** (**CVAT 3D** và **3D-BAT**) và **2 bộ dữ liệu chuẩn** (**nuScenes** và **KITTI Tracking**). Nội dung được viết bằng ngôn ngữ phổ thông đi kèm quy ước hệ trục, ma trận chuyển đổi chính xác và các chốt chặn an toàn để người không lập trình vẫn hiểu và kiểm chứng được tính đúng đắn.

---

## PHẦN 1. YÊU CẦU ĐỀ TÀI, BÀI TOÁN 8 MA TRẬN & Ý TƯỞNG "NGÔN NGỮ CHUNG" CANONICAL IR

### 1.1. Yêu cầu đề tài & Mục tiêu đầu ra
* **Yêu cầu:** Xây dựng bộ chuyển đổi nhãn hộp 3D (3D Cuboid) hai chiều không mất mát hình học giữa các công cụ gán nhãn (**CVAT 3D**, **3D-BAT**) và các bộ dữ liệu tự lái (**nuScenes**, **KITTI Tracking**), kèm khả năng kiểm chứng trực quan trên mô phỏng 3D, BEV và ảnh 6 góc camera.
* **Mục tiêu đầu ra:** Đảm bảo 100% độ chính xác hình học trên cả 8 đỉnh khối hộp (≤ 10⁻⁷ m), sai số góc xoay round-trip ≤ 10⁻⁴ rad, bảo toàn nguyên vẹn ID (giá trị + kiểu chuỗi/số) và xuất được gói \`.pcd\` + ảnh chạy thực tế trên phần mềm thứ ba.

### 1.2. Bài toán "8 Ma trận" khi chuyển đổi trực tiếp
Giữa **2 loại nhãn dữ liệu** (\`nuScenes\`, \`KITTI\`) và **2 công cụ gán nhãn** (\`CVAT 3D\`, \`3D-BAT\`), nếu chuyển đổi trực tiếp từng cặp hai chiều thì cần tới **8 ma trận / công thức hoàn toàn khác nhau** (\`2 × 2 × 2 = 8\` tuyến, chưa kể đổi thẳng \`Data ↔ Data\` hay \`Tool ↔ Tool\` nâng tổng lên \`12\` công thức chéo):
* Mỗi lần chuyển từ công cụ này sang bộ dữ liệu khác — hoặc thêm một chuẩn mới — phải viết và kiểm định lại một công thức riêng biệt từ đầu (độ phức tạp O(N²)).

### 1.3. Ý tưởng đột phá: Canonical IR — Ví như chọn "Tiếng Anh làm ngôn ngữ chung"
Thay vì mỗi quốc gia phải thuê phiên dịch viên riêng cho từng cặp ngôn ngữ khác nhau, thế giới chọn **Tiếng Anh làm ngôn ngữ chung**. Tương tự, hệ thống chọn **Canonical IR (Biểu diễn Trung gian Chuẩn)** làm **trạm trung chuyển duy nhất** ở giữa (O(N)):
1. **Bước 1 (Đọc nguồn A → Canonical IR):** Giải mã JSON/TXT nguồn, xử lý vùng đặc biệt (như KITTI \`DontCare\`) trước khi kiểm tra kích thước/ID, quy đổi về chuẩn 64-bit thống nhất.
2. **Bước 2 (Biến đổi hệ trục tọa độ SE(3)):** Đưa tâm và hướng xoay qua chuỗi hiệu chuẩn cảm biến về đúng hệ tọa độ đích tại mốc LiDAR duy nhất, không làm tròn ở bước trung gian.
3. **Bước 3 (Xuất chuẩn B + \`metadata.json\`):** Ghi ra tệp đích chuẩn xác, đồng thời **lưu giữ trọn vẹn mọi phần mà bên đích bị thiếu hoặc không hỗ trợ** vào \`metadata.json\` có chữ ký kép (\`payloadDigest\`, \`metadataDigest\`).

### 1.4. Ba giá trị mở rộng cốt lõi của kiến trúc Canonical IR
* **Không gò bó số lượng công cụ hay kiểu dữ liệu:** Muốn mở rộng sang **BDD100K**, **IDD (Indian Driving Dataset)**, **Waymo** hay **nuPlan**, chỉ cần viết thêm **1 bộ Đọc/Ghi nối với Canonical IR** mà không phải sửa bất kỳ công thức cũ nào.
* **Chuyển đổi thẳng Data ↔ Data & Tool ↔ Tool:** Vì mọi định dạng đều nói chung một "ngôn ngữ", hệ thống tự do chuyển thẳng **nuScenes ↔ KITTI**, **CVAT 3D ↔ 3D-BAT**, hay **BDD100K ↔ nuScenes** chứ không bị bó buộc chỉ đổi giữa công cụ với dữ liệu.
* **Lưu lại trọn vẹn phần mà bên còn lại thiếu:** Ví dụ khi xuất sang KITTI (vốn thiếu độ nghiêng dốc roll/pitch, ép số ID thành nguyên, gộp nhãn \`Van\`/\`Car\`), hệ thống niêm phong phần dư xoay R_res, ID chuỗi gốc và nhãn chi tiết trong \`metadata.json\` để khôi phục 100% khi quay về.

**Quy ước trục chuẩn bên trong Canonical IR:**
* Mọi hộp 3D được chuẩn hóa trong hệ **thuận tay phải (Right-handed)**, biểu diễn **vector cột** với **phép xoay chủ động (active rotation)**.
* **Hệ trục cục bộ của bản thân hộp (Object Local Axes):** \`+X_obj\` hướng mũi (Front), \`+Y_obj\` sang trái (Left), \`+Z_obj\` lên trời (Up). Kích thước luôn là \`[Dài (X), Rộng (Y), Cao (Z)]\`.

---

## PHẦN 2. BẢNG SO SÁNH QUY ƯỚC CỦA 4 ĐỊNH DẠNG

Đây là lý do nếu chỉ "chép số" trực tiếp từ app này sang app khác thì hộp 3D sẽ bị **xoay lệch 90°, lộn dài/rộng, hoặc lơ lửng / chìm xuống mặt đường**:

| Tiêu chí kỹ thuật | CVAT 3D (Datumaro) | 3D-BAT (OpenLABEL) | nuScenes (GT) | KITTI Tracking (\`label_02\`) |
| :--- | :--- | :--- | :--- | :--- |
| **Hệ tọa độ nhãn & Point Cloud** | Hệ **LiDAR** trên nóc xe *(Point Cloud mở trực tiếp theo hệ của cảm biến LiDAR)* | Hệ **LiDAR** trên nóc xe *(OpenLABEL \`sensor_cs\` gắn theo LiDAR)* | Nhãn ở hệ **Toàn cục (Global)**; Point Cloud thô ở hệ **\`LIDAR_TOP\`** (thực tế thường quay **~ −90°** quanh Z so với thân xe) | Hệ **Camera 0 đã rectification (\`cam0_rect\`)** *(Point Cloud Velodyne đưa sang via \`R_rect × Tr_velo_cam\`)* |
| **Chiều 3 trục (X, Y, Z)** | X: Tới trước · Y: Trái · Z: Lên | X: Tới trước · Y: Trái · Z: Lên | X: Đông · Y: Bắc · Z: Lên *(Global)* | X: Sang phải · Y: Xuống đất · Z: Tới trước |
| **Vị trí điểm neo hộp** | **Tâm giữa hộp** | **Tâm giữa hộp** | **Tâm giữa hộp** | **Tâm mặt đáy** (chạm đường \`y_đáy = y_tâm + h/2\`) |
| **Thứ tự kích thước** | \`[Dài, Rộng, Cao]\`<br>\`(length, width, height)\` | \`[Dài, Rộng, Cao]\`<br>\`(length, width, height)\` | \`[Rộng, Dài, Cao]\`<br>\`(width, length, height)\` | \`[Cao, Rộng, Dài]\`<br>\`(height, width, length)\` |
| **Biểu diễn góc xoay** | **Euler XYZ** (radian)<br>\`R = Rz(rz) · Ry(ry) · Rx(rx)\` | **Quaternion 4 số**<br>Thứ tự: \`[qx, qy, qz, qw]\` | **Quaternion 4 số**<br>Thứ tự: \`[qw, qx, qy, qz]\` | **1 góc quay phẳng \`rotation_y\`** (rad)<br>Bỏ qua độ nghiêng dốc (\`roll/pitch\`) |
| **ID & Dòng bỏ qua** | \`track_id\` (số/chuỗi) + \`id\` bản ghi | Key chuỗi theo frame | \`instance_token\` + \`sample_annotation.token\` | Đối tượng theo dõi: **số nguyên \`>= 0\`**.<br>Riêng \`DontCare\` dùng \`-1\` (tách riêng trước bước kiểm tra) |

---

## PHẦN 3. THUẬT TOÁN HỆ TỌA ĐỘ, CALIBRATION & TÂM HỘP

### 3.1. Phân biệt rõ hệ của Point Cloud, hệ của Hộp và biến đổi \`LIDAR_TOP\` thực tế (lệch ~ −90°)

Trong dữ liệu **nuScenes** thực tế (ví dụ \`v1.0-mini\`):
* Cảm biến \`LIDAR_TOP\` thường gắn xoay khoảng **−90° quanh trục Z** so với thân xe Ego (ví dụ quaternion \`[0.7078, -0.0065, 0.0106, -0.7063]\`). Vì thế **trục \`+X\` của đám mây điểm LiDAR thô KHÔNG trùng trục \`+X\` tiến tới trước của thân xe**.
* Hộp nhãn trong \`sample_annotation\` nằm trong hệ **Global**, còn cụm từ "chuyển sang hệ LiDAR của CVAT / 3D-BAT" luôn có nghĩa là đưa về **đúng hệ tọa độ mà tệp Point Cloud đang sử dụng**.

**Công thức biến đổi SE(3) đầy đủ:**
* Ghép vị trí đèn LiDAR lên bản đồ thế giới tại thời điểm LiDAR:
  \`T_lidar_sang_toancuc = ego_pose(t_lidar) × lidar_calibration\`
* **Từ nuScenes (Toàn cục) → CVAT / 3D-BAT (hệ Point Cloud LiDAR):**
  \`T_toancuc_sang_lidar = (T_lidar_sang_toancuc)⁻¹\`
  *(Phép \`ego_pose × lidar_calibration\` đã tự động chứa góc lắp đặt −90° của cảm biến, tuyệt đối KHÔNG được tự ý hoán đổi thêm một góc 90° cố định nào khác.)*
* **Từ CVAT / 3D-BAT → nuScenes:** Nhân xuôi qua \`T_lidar_sang_toancuc\`.

---

### 3.2. Chuyển giữa LiDAR ↔ Camera theo đúng thời điểm từng cảm biến & Hiệu chuẩn KITTI thực tế

1. **Khi LiDAR và Camera khác thời điểm chụp (như trong nuScenes):**
   Trong nuScenes, \`sample_data\` của \`LIDAR_TOP\` và \`CAM_FRONT\` có hai \`ego_pose_token\` riêng tương ứng với hai thời điểm \`t_lidar\` và \`t_cam\` khi xe đang lăn bánh. Thuật toán luôn lấy \`ego_pose\` ở **cả hai** thời điểm:
   \`T_lidar_sang_cam = (ego_pose(t_cam) × cam_calib)⁻¹ × (ego_pose(t_lidar) × lidar_calib)\`
   *(Nếu cùng thời điểm \`ego_pose(t_cam) == ego_pose(t_lidar)\`, biểu thức tự động rút gọn thành \`cam_calib⁻¹ × lidar_calib\`.)*

2. **Hiệu chuẩn KITTI Tracking thực tế (\`calib/0000.txt\`):**
   * Đưa điểm từ LiDAR Velodyne sang hệ Camera 0 đã căn chỉnh phẳng (rectified):
     \`T_velo_sang_cam0_rect = R_rect × Tr_velo_cam\`
   * Khi chiếu hộp 3D hoặc vùng kiểm tra lên ảnh màu bên trái (Camera 2), sử dụng ma trận chiếu nội/ngoại \`P2\` (3×4):
     \`p_ảnh = P2 · [X_cam0, Y_cam0, Z_cam0, 1]ᵀ\`

3. **Quy ước trục trực chuẩn khi dựng hệ LiDAR/Camera lý tưởng:**
   \`X_cam = -Y_lidar\` (Phải) | \`Y_cam = -Z_lidar\` (Xuống) | \`Z_cam = +X_lidar\` (Tới trước).

> **Nguyên tắc từ chối an toàn:** Nếu thiếu \`ego_pose\`, \`lidar_calibration\` hoặc \`camera_calibration\`, hệ thống dừng chuyển đổi và báo lỗi rõ ràng, không tự giả định ma trận đơn vị.

---

### 3.3. Quy đổi Tâm giữa hộp ↔ Tâm đáy chạm đường & Chính sách cho hộp bị nghiêng (KITTI)

* Khi chuyển một hộp đang **bị nghiêng dốc (roll/pitch khác 0)** sang KITTI (vốn chỉ biểu diễn hộp đứng thẳng chỉ có góc \`rotation_y\`):
  1. Thuật toán **giữ nguyên tâm hình học 3D** \`(x, y_tâm, z)\` của hộp trong hệ Camera.
  2. Dựng hộp KITTI **đứng thẳng** tại tâm đó với góc quay ngang \`rotation_y\` và kích thước \`(h, w, l)\`.
  3. Tính tọa độ tâm mặt đáy của hộp đứng thẳng đó theo chiều dương \`+Y_cam\` hướng xuống đất:
     \`y_đáy = y_tâm + (height / 2)\`
* Khi đọc ngược từ KITTI về hệ 3D đầy đủ:
  \`y_tâm = y_đáy - (height / 2)\`

---

## PHẦN 4. THUẬT TOÁN HƯỚNG XOAY 3D, MA TRẬN \`B_obj_in_cam0\` & PHẦN DƯ $R_{\\text{res}}$

### 4.1. Đổi giữa CVAT (Euler XYZ), 3D-BAT (\`qx,qy,qz,qw\`) và nuScenes (\`qw,qx,qy,qz\`)

* **Điều kiện tiên quyết:** Việc đảo thứ tự 4 số Quaternion giữa nuScenes \`[w, x, y, z]\` và 3D-BAT \`[qx, qy, qz, qw]\` chỉ được thực hiện **sau khi** cả hai đã được quy về **cùng hệ tọa độ không gian** (Global hoặc LiDAR) và **cùng hệ trục cục bộ của vật thể** (\`+X\` mũi, \`+Y\` trái, \`+Z\` trên).
* **CVAT Datumaro (Euler XYZ) ↔ Quaternion:**
  - Khi đọc từ CVAT, ghép 3 góc xoay \`(rx, ry, rz)\` theo thứ tự tích ma trận chuẩn:
    \`R = Rz(rz) · Ry(ry) · Rx(rx)\` (tương ứng \`q = qz(rz) × qy(ry) × qx(rx)\`).
  - Khi xuất ra CVAT, giải ngược từ Quaternion về \`[rx, ry, rz]\` theo cùng quy ước trên.

---

### 4.2. Ma trận chuẩn \`B_obj_in_cam0\` (đảm bảo \`det = +1\`) & Chiếu \`rotation_y\`

Khi đặt một chiếc xe chuẩn cục bộ (\`+X_obj\` tới trước, \`+Y_obj\` sang trái, \`+Z_obj\` lên trời) vào hệ Camera KITTI (\`+X_cam\` sang phải, \`+Y_cam\` xuống đất, \`+Z_cam\` tới trước) ở trạng thái \`rotation_y = 0\`:
* Mũi xe (\`+X_obj\`) hướng sang phải ảnh (\`+X_cam = [1, 0, 0]ᵀ\`).
* Bên trái xe (\`+Y_obj\`) hướng tới trước xe (\`+Z_cam = [0, 0, 1]ᵀ\`).
* Nóc xe (\`+Z_obj\`) hướng lên trời (\`-Y_cam = [0, -1, 0]ᵀ\`).

Ghép 3 vector cột tương ứng cho ta **ma trận cơ sở thuận tay phải \`B_obj_in_cam0\`**:
\`\`\`text
                 [ 1   0   0 ]
B_obj_in_cam0 =  [ 0   0  -1 ]     (Kiểm tra: (+X_cam) × (+Z_cam) = -Y_cam, det = +1)
                 [ 0   1   0 ]
\`\`\`
Khi xoay một góc \`ry\` quanh trục \`+Y_cam\`, tư thế phẳng của hộp trong hệ Camera KITTI là:
\`P(ry) = RotY_cam(ry) × B_obj_in_cam0\`
*(Kiểm chứng: khi \`ry = 0\`, mũi xe là \`[1, 0, 0]ᵀ = +X_cam\`; khi \`ry = -π/2\`, mũi xe là \`[0, 0, 1]ᵀ = +Z_cam\` hướng thẳng về phía trước theo đúng quy ước chính thức của KITTI.)*

---

### 4.3. Tính và lưu Phần dư $R_{\\text{res}}$ khớp chính xác theo số đã làm tròn trong TXT

1. **Bước 1 — Tính góc \`ry\` và làm tròn theo độ chính xác xuất tệp:**
   - Lấy vector hướng mũi xe thật \`front_cam = [R[0][0], R[1][0], R[2][0]]\`.
   - Tính \`horiz = sqrt(front_X² + front_Z²)\`:
     - Nếu \`horiz >= 0.001\`: \`ry = atan2(-front_Z, front_X)\`.
     - Nếu \`horiz < 0.001\` (vật thể chúc thẳng đứng): đặt \`ry = 0\` và phát **cảnh báo không chặn (non-blocking warning)** \`NEAR_VERTICAL_HEADING\`.
   - Làm tròn đúng đến số chữ số sẽ ghi ra tệp TXT: \`ry_ghi = round(ry, decimals)\`.
2. **Bước 2 — Tính $R_{\\text{res}}$ trực tiếp từ tư thế phẳng đã làm tròn \`ry_ghi\`:**
   - Dựng \`P_ghi = RotY_cam(ry_ghi) × B_obj_in_cam0\`.
   - Tính \`R_res = P_ghi⁻¹ · R_gốc\` rồi lưu vào \`metadata.json\`. Việc tính theo \`ry_ghi\` bảo đảm **không phát sinh sai số làm tròn** khi khôi phục!
3. **Bước 3 — Khôi phục khi quay ngược từ KITTI:**
   - **Nếu có \`metadata.json\` hợp lệ:** Dựng lại \`P_ghi\` từ cột \`rotation_y\` trong TXT, nhân trả \`R_khôi_phục = P_ghi · R_res\` → sai số góc sau round-trip **≤ 0.0001 rad**.
   - **Nếu không có \`metadata.json\` (chuyển độc lập):** Hệ thống dùng trực tiếp \`P_ghi\` để xuất ra tư thế phẳng chuẩn (\`roll = 0, pitch = 0\`) hoàn toàn hợp lệ về mặt hình học trên mặt phẳng đường.

---

## PHẦN 5. TÁCH BẠCH BẢNG ÁNH XẠ ĐỌC VÀ BẢNG ÁNH XẠ GHI (14 LỚP CHUẨN)

Để minh bạch tuyệt đối giữa **đồng nghĩa 1-1** và **gộp/ánh xạ theo chính sách** (vốn làm thay đổi tên lớp trong tệp đích nếu không mở kèm \`metadata.json\`), quy trình đọc và ghi được tách làm hai bảng rõ ràng:

### 5A. Bảng Ánh Xạ ĐỌC (Từ định dạng nguồn → 14 lớp Canonical IR)
* **nuScenes (23 lớp chính thức \`category.json\`):** \`vehicle.car\`, \`vehicle.emergency.police\` → \`car\`; \`vehicle.truck\`, \`vehicle.emergency.ambulance\` → \`truck\`; \`vehicle.bus.rigid\`, \`vehicle.bus.bendy\` → \`bus\`; \`vehicle.trailer\` → \`trailer\`; \`vehicle.construction\` → \`construction\`; \`human.pedestrian.*\` → \`pedestrian\`; \`vehicle.bicycle\` → \`cyclist\`; \`vehicle.motorcycle\` → \`motorcycle\`; \`movable_object.barrier\` → \`barrier\`; \`movable_object.trafficcone\` → \`traffic_cone\`; \`movable_object.pushable_pullable\` → \`pushable_pullable\`; \`static_object.bicycle_rack\` → \`bicycle_rack\`; \`animal\` → \`animal\`; \`movable_object.debris\` → \`other\`. *(Lưu ý: \`nuScenes\` không có lớp \`vehicle.van\` — \`Van\` là nhãn của bộ dữ liệu **KITTI**).*
* **KITTI Tracking:** \`Car\` → \`car\`; **\`Van\` → \`car\`** *(đồng nhất về nhóm xe con/xe tải nhẹ)*; \`Truck\` → \`truck\`; \`Tram\` → \`bus\`; \`Pedestrian\`, \`Person_sitting\` → \`pedestrian\`; \`Cyclist\` → \`cyclist\`; \`Misc\` → \`other\`.
  **Riêng nhãn \`DontCare\`:** Không phải đối tượng 3D — được tách vào danh sách vùng bỏ qua 2D (\`ignoredRegions\`) **trước** mọi bước kiểm tra kích thước/ID.
* **CVAT 3D & 3D-BAT:** Đọc trực tiếp 14 tên lớp tương ứng (không phân biệt chữ hoa/thường). Lớp lạ chưa định nghĩa được ghi cảnh báo \`UNKNOWN_CLASS\` và quy về \`other\`.

### 5B. Bảng Ánh Xạ GHI (Từ Canonical IR → Tệp đích B)

| # | Lớp chuẩn (Canonical) | nuScenes (GT) | CVAT 3D | 3D-BAT (OpenLABEL) | KITTI Tracking | Phân loại ngữ nghĩa khi xuất KITTI |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | \`car\` | \`vehicle.car\` | \`car\` | \`CAR\` | \`Car\` | **Chính xác 1-1** *(nếu nguồn là KITTI \`Van\` sẽ được khôi phục lại \`Van\` qua metadata)* |
| 2 | \`truck\` | \`vehicle.truck\` | \`truck\` | \`TRUCK\` | \`Truck\` | **Chính xác 1-1** |
| 3 | \`bus\` | \`vehicle.bus.rigid\` | \`bus\` | \`BUS\` | \`Tram\` | **Ánh xạ chính sách** *(xe buýt sang tàu điện KITTI; giữ tên gốc ở metadata)* |
| 4 | \`trailer\` | \`vehicle.trailer\` | \`trailer\` | \`TRAILER\` | \`Truck\` | **Gộp lớp theo chính sách** *(lưu tên gốc ở metadata)* |
| 5 | \`construction\` | \`vehicle.construction\` | \`construction\` | \`CONSTRUCTION\` | \`Truck\` | **Gộp lớp theo chính sách** *(lưu tên gốc ở metadata)* |
| 6 | \`pedestrian\` | \`human.pedestrian.adult\` | \`pedestrian\` | \`PEDESTRIAN\` | \`Pedestrian\` | **Chính xác 1-1** |
| 7 | \`cyclist\` | \`vehicle.bicycle\` | \`cyclist\` | \`BICYCLE\` | \`Cyclist\` | **Ánh xạ chính sách** *(nuScenes \`vehicle.bicycle\` gồm cả xe đạp không có người lái; KITTI \`Cyclist\` là người đạp xe)* |
| 8 | \`motorcycle\` | \`vehicle.motorcycle\` | \`motorcycle\` | \`MOTORCYCLE\` | \`Cyclist\` | **Gộp lớp theo chính sách** *(lưu tên gốc ở metadata)* |
| 9 | \`barrier\` | \`movable_object.barrier\` | \`barrier\` | \`BARRIER\` | \`Misc\` | **Gộp lớp theo chính sách** |
| 10 | \`traffic_cone\` | \`movable_object.trafficcone\` | \`traffic_cone\` | \`TRAFFIC_CONE\` | \`Misc\` | **Gộp lớp theo chính sách** |
| 11 | \`pushable_pullable\` | \`movable_object.pushable_pullable\` | \`pushable_pullable\` | \`PUSHABLE_PULLABLE\` | \`Misc\` | **Gộp lớp theo chính sách** |
| 12 | \`bicycle_rack\` | \`static_object.bicycle_rack\` | \`bicycle_rack\` | \`BICYCLE_RACK\` | \`Misc\` | **Gộp lớp theo chính sách** |
| 13 | \`animal\` | \`animal\` | \`animal\` | \`ANIMAL\` | \`Misc\` | **Gộp lớp theo chính sách** |
| 14 | \`other\` | \`movable_object.debris\` | \`other\` | \`OTHER\` | \`Misc\` | Nhãn dự phòng cho lớp ngoài bảng |

---

## PHẦN 6. XỬ LÝ \`DontCare\`, BẢO TOÀN ID, CHỮ KÝ KÉP & QUY CÁCH XUẤT NUSCENES

### 6.1. Quy tắc xử lý KITTI \`DontCare\` và Kiểm tra ID duy nhất
* **Thứ tự đọc bắt buộc tại mỗi dòng KITTI:**
  1. Đọc \`(frame, track_id, type)\`.
  2. Nếu \`type === "DontCare"\`: **lập tức** lưu vùng bỏ qua 2D (\`bbox\`) vào \`ignoredRegions\` để có thể tái xuất KITTI khi cần, rồi chuyển sang dòng kế tiếp **trước khi** kiểm tra \`track_id >= 0\`, kích thước 3D (\`h, w, l\`) hay trùng ID. *(Trên tệp thực tế có nhiều dòng \`0 -1 DontCare\` trong cùng 1 frame — cách làm này bảo đảm không báo lỗi nhầm.)*
  3. Nếu là đối tượng được theo dõi (không phải \`DontCare\`): bắt buộc \`track_id >= 0\` và duy nhất theo bộ khóa \`(sequence_id, frame_id, track_id)\`.

### 6.2. Tra cứu Metadata, Bảo vệ Chống Sửa Ngầm (2 Chữ Ký) & Sửa Nhãn Ngoài Công Cụ
* **Khóa tra cứu bắt buộc:** Mọi bản ghi trong \`metadata.json\` và hiệu chuẩn frame được định danh bằng bộ 3 khóa \`(scene_id / sequence_id, frame_id, target_track_id)\`, tránh hoàn toàn xung đột khi xử lý nhiều scene/sequence.
* **Hai lớp dấu vân tay 64-bit (\`fnv1a64\`):**
  1. **\`payloadDigest\`**: tính trên nội dung tệp nhãn xuất ra (\`kitti_label_02.txt\`, \`cvat_datumaro_3d.json\`...). Nếu người dùng sửa hộp 3D/ID trên phần mềm ngoài hoặc ghép nhầm \`metadata.json\` từ gói khác, hệ thống từ chối khôi phục với lỗi \`METADATA_DIGEST_MISMATCH\`. Khi đó có thể tắt tùy chọn metadata để chuyển ngược sạch dưới dạng tư thế phẳng chuẩn.
  2. **\`metadataDigest\`**: niêm phong toàn bộ trường bên trong \`metadata.json\` (gồm \`rotationResidualQuat\`, \`frameCalibrations\`, \`records\`, \`ignoredRegions\`). Nếu chỉ một con số \`R_res\` bên trong \`metadata.json\` bị sửa đổi, hệ thống phát hiện và từ chối ngay với lỗi \`METADATA_CORRUPTED\`.

### 6.3. Quy cách gói dữ liệu nuScenes xuất ra
* Khi xuất sang **nuScenes**, đầu ra là một **gói scene khép kín (\`NuScenesBundle\` JSON)** chứ không tự động chèn đè vào cơ sở dữ liệu bên ngoài. Gói chứa đầy đủ: \`scene\`, chuỗi \`samples\` liên kết hai chiều \`prev\` / \`next\`, \`sample_data\` (cho cả \`LIDAR_TOP\` và \`CAM_FRONT\` nếu có), \`ego_poses\` (tách riêng khi LiDAR và Camera khác thời điểm), \`calibrated_sensors\`, \`categories\`, \`instances\` và \`sample_annotations\`.

### 6.4. Chính sách "Không bịa số đo"
* Khi nguồn không có \`bbox\` 2D, \`truncated\` hoặc \`occluded\`, cột tương ứng ở KITTI ghi giá trị chưa xác định chuẩn \`-1\` / \`-1.00\`.

---

## PHẦN 7. MA TRẬN 8 TUYẾN & TIÊU CHUẨN NGHIỆM THU ROUND-TRIP

Hệ thống kiểm định tự động chạy khứ hồi **\`A → B → A'\`** trên cả **8 tuyến bắt buộc** và **10 ca biên kiểm chứng (EC01–EC10)**:
1. **CVAT 3D ↔ nuScenes** (2 chiều)
2. **CVAT 3D ↔ KITTI Tracking** (2 chiều)
3. **3D-BAT ↔ nuScenes** (2 chiều)
4. **3D-BAT ↔ KITTI Tracking** (2 chiều)

**Ngưỡng đạt nghiệm thu đồng nhất (đo trực tiếp trong phép kiểm định trên cả 8 đỉnh của từng hộp):**
* Sai số tâm hộp tối đa: **≤ 0.0001 m (0.1 mm)**
* Sai số kích thước (Dài, Rộng, Cao) tối đa: **≤ 0.0001 m (0.1 mm)**
* Sai số lớn nhất trên cả 8 đỉnh hộp 3D theo cặp tương ứng: **≤ 0.0001 m (0.1 mm)**
* Sai số góc xoay 3D tối đa (khử đẳng trị dấu \`q\` và \`-q\`): **≤ 0.0001 rad (~0.0057°)**
* Khớp chính xác ID gốc (cả giá trị lẫn kiểu dữ liệu) và tên lớp gốc: **100%**
`;

export const ALGORITHM_SPEC_CLASS_COUNT = CLASS_MAPPING_TABLE.length;
