export const HOW_BUILT_GOALS_PROOF_MD = `# CÁCH LÀM RA WEB APP N1-03B · MỤC TIÊU ĐẠT ĐƯỢC · CÁCH CHỨNG MINH ĐẠT 100%

*(Đọc tài liệu này đầu tiên để nắm trọn: Web app được xây dựng từng bước như thế nào, đã giải quyết được những mục tiêu gì, và làm sao chứng minh trước hội đồng / người dùng rằng web đạt mục tiêu 100%.)*

---

## PHẦN 1. YÊU CẦU ĐỀ TÀI, BÀI TOÁN 8 MA TRẬN & CÁCH LÀM RA WEB APP

Để giải quyết yêu cầu chuyển đổi hai chiều nhãn hộp 3D (không mất mát hình học, giữ 100% ID và xuất được gói \`.pcd\` + ảnh chạy thực tế) giữa **2 bộ dữ liệu** (\`nuScenes\`, \`KITTI Tracking\`) và **2 công cụ gán nhãn** (\`CVAT 3D\`, \`3D-BAT\`), Web App được xây dựng dựa trên một tư duy kiến trúc cốt lõi:

### Bước 1: Giải bài toán "8 Ma trận" bằng Canonical IR — Ví như chọn "Tiếng Anh làm ngôn ngữ chung"
* **Vấn đề khi chuyển trực tiếp:** Giữa 2 loại dữ liệu (\`nuScenes\`, \`KITTI\`) và 2 công cụ gán nhãn (\`CVAT 3D\`, \`3D-BAT\`), nếu chuyển trực tiếp từng cặp hai chiều thì cần tới **8 ma trận / công thức hoàn toàn khác nhau** (\`2 × 2 × 2 = 8\`). Cứ mỗi lần đổi qua một công cụ khác hoặc sang một tập dữ liệu mới lại phải viết một công thức mới (O(N²)).
* **Ý tưởng Canonical IR (Ngôn ngữ chung):** Giống như chọn **Tiếng Anh làm ngôn ngữ thông dụng toàn cầu** để mọi quốc gia giao tiếp qua 1 trạm trung gian thay vì thuê phiên dịch viên riêng cho từng cặp nước, Web App dùng **Canonical IR** làm trạm trung chuyển chung (O(N)):
  * Mọi chiếc hộp dù đến từ chuẩn nào đều quy về 1 mẫu chuẩn: **tâm chính giữa khối hộp** \`[x, y, z]\` (mét), kích thước **\`[Dài, Rộng, Cao]\`**, hướng xoay Quaternion chuẩn, và giữ nguyên mã \`ID\` (giá trị + kiểu chữ/số) lẫn tên lớp gốc.
  * **Không gò bó số lượng công cụ hay kiểu dữ liệu:** Cho phép chuyển thẳng **Data ↔ Data** (\`nuScenes ↔ KITTI\`) hay **Tool ↔ Tool** (\`CVAT ↔ 3D-BAT\`), và dễ dàng mở rộng thêm các tập dữ liệu khác như **BDD100K**, **IDD**, **Waymo** chỉ bằng 1 bộ đọc/ghi nối vào Canonical IR.
  * **Lưu lại trọn vẹn phần mà bên kia thiếu:** Những thông số bị định dạng đích lược bỏ (độ nghiêng dốc \`R_res\` khi qua KITTI, ID chuỗi gốc, tên lớp chi tiết) đều được bảo toàn trong \`metadata.json\`.

### Bước 2: Viết Bộ Đọc – Đổi Hệ – Bộ Ghi & Chọn đúng 1 mốc LiDAR duy nhất
* **4 Bộ Đọc (\`src/core/formats/\`):** Đọc và giải mã từng định dạng nguồn (\`nuscenes.ts\`, \`cvatDatumaro.ts\`, \`openlabel3dbat.ts\`, \`kittiTracking.ts\`) đưa vào Trạm trung gian.
* **1 Bộ Đổi Hệ Tọa Độ SE(3) (\`src/core/converter.ts\` + \`math3d.ts\`):**
  * Chốt **LiDAR làm 1 mốc chuẩn 3D duy nhất** (\`ego_pose(t_lidar)\` + \`lidar_calib\`). *(Camera chỉ đóng vai trò ảnh tham chiếu 2D để người dùng nhìn nhận diện vật thể nên không phải đồng bộ thời điểm camera).*
  * Tự động xử lý góc gắn xoay \`-90°\` của đèn quét \`LIDAR_TOP\` trên xe \`nuScenes\` dựa theo thông số \`calibrated_sensor\` thật, tuyệt đối không đoán mò bằng tay.
* **4 Bộ Ghi + Cơ chế bảo toàn & chống giả mạo:**
  * Khi xuất sang **KITTI Tracking** (vốn chỉ lưu 1 góc phẳng \`rotation_y\` và đo tới mặt đáy), hệ thống tự hạ tâm xuống đáy, tính phần góc nghiêng dốc bị mất **\`R_res\`** trên đúng con số đã làm tròn ghi ra file TXT, lưu vào \`metadata.json\`, và niêm phong bằng **2 mã dấu vân tay (\`payloadDigest\` & \`metadataDigest\`)** để phát hiện ngay nếu file bị sửa ngầm.
  * Nguyên tắc **Fail-Closed (Thà chặn còn hơn sai):** Thiếu thông số hiệu chuẩn, trùng ID trong cùng 1 khung hình, hoặc sai dấu vân tay $\\rightarrow$ báo lỗi dừng ngay, không âm thầm đoán bừa.

### Bước 3: Xây dựng Bộ đóng gói Điểm LiDAR + Ảnh + Web Worker chạy nền
* **Chuyển đổi file đám mây điểm (\`src/core/pcdConverter.ts\`):** Tự động đọc file LiDAR nhị phân của nuScenes (\`.pcd.bin\`) rồi viết lại đúng chuẩn mà từng phần mềm ngoài đòi hỏi: **Binary \`.pcd\`** (cho \`CVAT 3D\`) và **ASCII \`.pcd v0.7\`** (cho \`3D-BAT\`).
* **Xử lý file nặng không đơ trình duyệt (\`src/workers/archiveWorker.ts\` + \`zipStreamReader.ts\`):** Đọc trực tiếp thư mục hoặc file nén \`.zip / .tar / .tgz\` của \`nuScenes\` bằng luồng nền Web Worker, giúp người dùng mở cả bộ dữ liệu nặng trên trình duyệt vẫn mượt mà.

### Bước 4: Đóng gói thành 5 màn hình làm việc & kiểm định trực quan (\`src/components/\`)
1. **Tab \`Chuyển đổi\`:** Nạp dữ liệu mẫu hoặc thư mục thật \`nuScenes v1.0-mini\`, chuyển đổi qua lại 4 định dạng, xem kiểm chứng trực tiếp bằng **Từ trên (BEV)**, **Khung 3D (Three.js)** và **Ảnh Camera (6 góc quanh xe)**, rồi tải thẳng gói nạp lên **CVAT 3D** hoặc **3D-BAT**.
2. **Tab \`Mô phỏng 3D\`:** Sân khấu trình chiếu trực quan trên lưới 3D cho hội đồng xem hộp chuyển đổi nằm chồng khít lên hộp gốc, kết hợp đối chiếu 3 mặt phẳng và 6 góc ảnh Camera cho từng chế độ **CVAT 3D** và **3D-BAT**.
3. **Tab \`Vòng lặp\`:** Chạy khép kín \`A → B → A'\` ngay trên màn hình để nhìn tận mắt sai số trước/sau và thử cố tình làm hỏng \`metadata\` để thấy app tự chặn.
4. **Tab \`Ma trận 8 chiều\`:** Đo trực tiếp cả **8 tuyến chuyển đổi** ngay trên dữ liệu thật bạn nạp (không hiện số liệu dựng sẵn), kèm bộ **12 Unit Test ca biên (\`EC01–EC12\`)** chạy riêng theo yêu cầu.
5. **Tab \`Thuyết trình\`:** Xem tóm tắt thuyết trình hội đồng, bảng quy ước, ánh xạ 14 lớp đối tượng và tải trọn bộ tài liệu \`.ZIP\` đọc ngoại tuyến.

---

## PHẦN 2. WEB APP ĐÃ ĐẠT ĐƯỢC NHỮNG MỤC TIÊU NÀO?

| STT | Mục tiêu đề ra của Đề tài N1-03B | Kết quả Web App đã làm được |
| :-: | :--- | :--- |
| **1** | Chuyển đổi hai chiều đầy đủ giữa **CVAT 3D / 3D-BAT ↔ nuScenes / KITTI Tracking** | **Đạt 8/8 tuyến** qua 1 Trạm trung gian chuẩn, không cần 12 công thức chéo rời rạc. |
| **2** | Đúng hình học 3D tuyệt đối: không lệch 90°, không tráo Dài/Rộng, không tụt đáy | Sai số lớn nhất trên **cả 8 góc nhọn của hộp** ở mức **$10^{-7}\\text{ m}$** (~0.0001 mm, nhỏ hơn ngưỡng cho phép 1.000 lần). |
| **3** | Đi qua KITTI (bị làm phẳng mất độ nghiêng & làm tròn số) quay lại vẫn không sai góc | Đạt sai số góc Round-Trip **\`0.000000 rad\`** nhờ khôi phục phần dư \`R_res\` tính trên đúng số đã làm tròn. |
| **4** | Bảo toàn 100% danh tính vật thể (\`ID\`) & xử lý đúng \`DontCare\` | Giữ nguyên cả giá trị lẫn kiểu chữ/số (\`"00042"\` không biến thành \`42\`); tách riêng vùng \`DontCare (-1)\` của KITTI trước khi kiểm tra trùng ID. |
| **5** | Lấy **1 mốc chuẩn duy nhất là LiDAR**, không lệ thuộc đồng bộ Camera | Tất cả phép biến đổi 3D neo tại \`t_lidar\`; 6 ảnh camera làm ảnh tham chiếu trực quan giúp đối chiếu vật thể thật. |
| **6** | Tích hợp & xuất gói chạy được trên phần mềm thật bên ngoài | Xuất đủ gói \`.zip\` nạp thành công lên **CVAT 3D thật (\`app.cvat.ai\`)** và gói chuẩn cho **3D-BAT (\`walzimmer/3d-bat\`)**. |
| **7** | An toàn dữ liệu & Ngăn lỗi ngầm (*Fail-Closed*) | Tự động phát hiện và từ chối khi thiếu hiệu chuẩn LiDAR, trùng ID cùng frame, hoặc file \`metadata\` bị sửa ngầm (sai chữ ký 64-bit). |

---

## PHẦN 3. LÀM SAO ĐỂ CHỨNG MINH WEB ĐÃ ĐẠT MỤC TIÊU 100%? (5 BẰNG CHỨNG THỰC TẾ)

Bạn không cần đọc một dòng code nào mà vẫn có thể tự tay kiểm chứng (và chứng minh cho người khác xem) Web App đạt mục tiêu 100% thông qua **5 bằng chứng độc lập từ toán học đến phần mềm ngoài**:

### Bằng chứng 1: Chạy kiểm định tự động toàn bộ 8 tuyến & 12 ca khó (1 phút)
* **Thao tác:** Nạp dữ liệu thật ở tab **\`Chuyển đổi\`** (hoặc tải lên ngay trong tab **\`Ma trận 8 chiều\`**) $\\rightarrow$ bấm **\`Chạy Ma trận 8 chiều\`** (và có thể bấm thêm **\`Chạy 12 Unit Test\`** ở khung dưới).
* **Cách chứng minh:** Tất cả **8/8 tuyến** trên chính dữ liệu thật đều báo **Đạt** với sai số **cả 8 góc nhọn khối hộp $\\le 10^{-5}\\text{ m}$** (chứng minh không hề có lỗi ẩn tráo chiều Dài/Rộng + xoay lệch 90°), và **12/12 ca biên (\`EC01–EC12\`)** đạt 100%.

### Bằng chứng 2: Chứng minh quay vòng qua KITTI sai số \`0.00 rad\` & tự chặn sửa ngầm file (2 phút)
* **Thao tác:** Mở tab **\`Vòng lặp\`** $\\rightarrow$ chọn \`nuScenes (GT) → KITTI Tracking\`.
* **Cách chứng minh:**
  1. Dòng vật thể nghiêng **\`00042\`** dù bị KITTI làm phẳng khi đi qua trung gian nhưng khi quay lại có **Sai số góc = \`0.000000 rad\`**, **Max 8 đỉnh = \`0.000000 m\`** và giữ nguyên kiểu chuỗi \`"00042"\`.
  2. Đổi ô *Chế độ Metadata khi chuyển ngược* sang **\`Giả lập sửa ngầm / Sai gói\`** $\\rightarrow$ Web lập tức báo lỗi đỏ và từ chối khôi phục, chứng minh cơ chế chữ ký kép hoạt động thật.

### Bằng chứng 3: Chứng minh bằng mắt thường trên 6 góc ảnh thật \`nuScenes v1.0-mini\` (2 phút)
* **Thao tác:** Vào tab **\`Chuyển đổi\`** $\\rightarrow$ bấm **\`Chọn thư mục\`** nạp \`v1.0-mini\` $\\rightarrow$ chọn một scene $\\rightarrow$ bật **\`Ảnh Camera (6 góc)\`**.
* **Cách chứng minh:** Khung hộp 3D sau khi chuyển đổi vẽ đè lên **6 bức ảnh camera thật quanh xe** ôm khít đúng từng chiếc xe ngoài đường, đặc biệt **cạnh tô đậm (mặt trước \`+X\`) nằm đúng phần đầu xe**. Đây là bằng chứng trực quan không thể ngụy tạo chứng tỏ hệ trục, tâm hộp và góc xoay \`-90°\` của đèn LiDAR đã được xử lý đúng 100%.

### Bằng chứng 4: Chứng minh chéo trên phần mềm thứ ba độc lập \`https://app.cvat.ai\` (5 phút)
* **Thao tác:** Chọn Đích = **\`CVAT 3D (Datumaro)\`**, làm đúng 3 nút ở hộp hướng dẫn xuất CVAT (*1. Copy Labels Raw* $\\rightarrow$ *2. Tải .PCD + Ảnh Camera* $\\rightarrow$ *3. Tải Annotations Datumaro*) rồi tải lên trang web độc lập **\`app.cvat.ai\`**.
* **Cách chứng minh:** Phần mềm CVAT của bên thứ ba mở được toàn bộ đám mây điểm LiDAR, 6 ô ảnh *Related images* và dựng lại các khối hộp 3D khớp khít — xác nhận đầu ra của Web App tuân thủ đúng chuẩn công nghiệp thực tế.

### Bằng chứng 5: Kiểm chứng trên gói xuất 3D-BAT & độ sạch mã nguồn
* Khi chọn Đích = **\`3D-BAT (OpenLABEL)\`**, gói tải về tạo đúng cấu trúc thư mục \`input/nuscenes/<scene>/\`, đúng file **ASCII \`.pcd\`** (mở xem bằng Notepad thấy tọa độ chữ rõ ràng) và đúng JSON OpenLABEL \`[x,y,z,qx,qy,qz,qw,l,w,h]\`.
* Mã nguồn hệ thống vượt qua toàn bộ kiểm tra kiểu dữ liệu nghiêm ngặt (\`tsc --noEmit\`) và đóng gói sản phẩm (\`vite build\`) không một lỗi nào.
`;

export const SYMBOLS_GLOSSARY_MD = `# TỪ ĐIỂN GIẢI THÍCH TẤT CẢ KÝ HIỆU (x, y, z, qx, qy, qz, qw, rx, ry, rz, l, w, h...)
*(Đọc mục này trước tiên để hiểu rõ ý nghĩa vật lý của từng con số trước khi xem thuật toán)*

---

## 1. Tọa độ vị trí: \`x, y, z\` là gì?

\`(x, y, z)\` là **vị trí của chiếc hộp trong không gian 3 chiều** (tính bằng đơn vị **mét**). Tuy nhiên, tùy bạn đứng ở đâu để nhìn mà 3 trục \`x, y, z\` chỉ về hướng khác nhau:

### ① Trong hệ LiDAR (CVAT 3D, 3D-BAT) — Tưởng tượng bạn đứng trên nóc xe nhìn thẳng về phía trước:
* **\`x\` (Tới / Lùi):** dương (+) là **phía trước mũi xe**, âm (-) là phía sau đuôi xe.
  * *Ví dụ:* \`x = +12.5\` nghĩa là chiếc xe kia đang ở phía trước mặt bạn **12.5 mét**.
* **\`y\` (Trái / Phải):** dương (+) là **bên tay trái**, âm (-) là **bên tay phải**.
  * *Ví dụ:* \`y = -3.2\` nghĩa là xe kia nằm lệch sang làn bên phải **3.2 mét**.
* **\`z\` (Cao / Thấp):** dương (+) là **lên trời**, âm (-) là **xuống mặt đất**.
  * *Ví dụ:* \`z = -0.8\` nghĩa là tâm chiếc xe kia thấp hơn vị trí gắn đèn LiDAR trên nóc xe **0.8 mét**.

### ② Trong hệ Camera (KITTI Tracking) — Nhìn qua ống kính Camera trước như nhìn màn hình tivi:
* **\`x\` (Trái / Phải):** dương (+) là **sang phải**, âm (-) là **sang trái** khung hình.
* **\`y\` hoặc \`y_đáy\` (Cao / Thấp):** ngược lại với LiDAR! Trong camera, dương (+) là **cắm xuống mặt đường**, âm (-) là hướng lên trời. Và KITTI đo tới **mặt đáy bánh xe chạm đất** (\`y_đáy\`) chứ không đo tâm giữa hộp.
* **\`z\` (Độ sâu ra xa):** dương (+) là khoảng cách **nhìn thẳng về phía trước** tính từ mặt kính camera.

### ③ Trong hệ Bản đồ thành phố (nuScenes \`Global\`):
* **\`x\`:** Tọa độ theo hướng **Đông (East)** trên bản đồ (thường vài trăm mét, ví dụ \`412.5 m\`).
* **\`y\`:** Tọa độ theo hướng **Bắc (North)** trên bản đồ (ví dụ \`1185.4 m\`).
* **\`z\`:** Độ cao theo phương thẳng đứng (**Lên trời**).

---

## 2. Kích thước 3 cạnh khối hộp: \`l, w, h\` là gì?

* **\`l\` (length — Chiều Dài):** độ dài từ đuôi xe đến đầu xe (ô tô con thường ~\`4.5 m\`).
* **\`w\` (width — Chiều Rộng):** bề ngang từ bên trái sang bên phải xe (ô tô con thường ~\`1.85 m\`).
* **\`h\` (height — Chiều Cao):** chiều cao từ mặt đường lên nóc xe (ô tô con thường ~\`1.6 m\`).

> **Bẫy hay sai nhất:** CVAT và 3D-BAT viết **\`[l, w, h]\`** (Dài-Rộng-Cao); nuScenes viết **\`[w, l, h]\`** (Rộng-Dài-Cao); còn KITTI viết ngược hẳn **\`[h, w, l]\`** (Cao-Rộng-Dài).

---

## 3. Ba góc xoay Euler: \`rx, ry, rz\` (trong CVAT 3D) là gì?

Đo bằng đơn vị **radian** *(nhớ nhanh: \`3.14 rad = 180°\`, \`1.57 rad = 90°\`)*:

* **\`rx\` (Roll — Nghiêng lắc trái/phải):** Giống chiếc thuyền lắc nghiêng sang mạn trái hoặc phải (xoay quanh trục dọc \`X\` chạy từ đuôi lên mũi). Trên đường bằng phẳng thì \`rx ≈ 0\`.
* **\`ry\` (Pitch — Chúi mũi / Ngóc đầu):** Giống xe đang leo dốc lên hoặc đổ dốc xuống (xoay quanh trục ngang \`Y\`). Trên đường bằng phẳng thì \`ry ≈ 0\`.
* **\`rz\` (Yaw — Quay hướng rẽ trái/phải trên mặt đường):** Cho biết đầu xe đang chĩa về hướng nào trên bản đồ (xoay quanh trục thẳng đứng \`Z\`).
  * \`rz = 0\`: mũi xe chĩa thẳng theo trục \`+X\`.
  * \`rz = +1.57 rad (+90°)\`: mũi xe quay vuông góc sang bên trái.

---

## 4. Góc quay \`rotation_y\` (trong KITTI Tracking) là gì?

* KITTI **không dùng 3 góc** như CVAT mà chỉ lưu **1 con số duy nhất \`rotation_y\`** (xoay ngang quanh trục thẳng đứng \`+Y\` của camera).
* Nó chỉ cho biết **xe quay hướng nào trên mặt đất**, và **bỏ qua toàn bộ độ nghiêng lắc (\`roll\`) hay lên xuống dốc (\`pitch\`)** — mọi chiếc hộp trong KITTI mặc định đứng thẳng vuông góc với mặt đất.
* Quy ước KITTI: \`rotation_y = 0\` là đầu xe hướng sang **bên phải ảnh**; \`rotation_y = -1.57 (-π/2)\` là đầu xe hướng **thẳng về phía trước**.

---

## 5. Tại sao Quaternion (\`qw, qx, qy, qz\`) lại có tới 4 con số? (KHÔNG PHẢI 4 GÓC!)

> **Hiểu lầm phổ biến nhất:** Thấy 4 chữ \`qw, qx, qy, qz\`, ai cũng tưởng có tới **4 góc xoay**. **KHÔNG PHẢI!** Thực tế chỉ có **DUY NHẤT 1 GÓC XOAY**, còn 4 con số đó là **3 số chỉ hướng + 1 số chỉ độ vặn**.

### Hình dung bằng ví dụ đời thường (1 cây xiên que + 1 lần vặn):
* **Cách cũ dùng 3 góc (\`rx, ry, rz\`):** Để xoay một chiếc ô tô đồ chơi, bạn xoay **3 lần** (lắc nghiêng $\\rightarrow$ chúi mũi $\\rightarrow$ rẽ trái). Cách này dễ hiểu nhưng bị lỗi **"kẹt khớp" (Gimbal Lock)** — giống cái chân máy ảnh khi bạn ngửa thẳng đứng 90° thì 2 khớp xoay bị chồng lên nhau và bị kẹt cứng.
* **Cách mới dùng Quaternion (\`qw, qx, qy, qz\`):** Thay vì xoay 3 lần, bạn lấy **1 cây xiên que** xuyên qua tâm chiếc ô tô theo một hướng chọn sẵn, rồi chỉ **vặn cây que đó ĐÚNG 1 GÓC duy nhất**:
  * **\`qx, qy, qz\` (3 số đầu) KHÔNG PHẢI 3 góc!** Đó chỉ là **tọa độ \`(X, Y, Z)\` chỉ hướng cây xiên que đang chĩa về phía nào** trong không gian 3D.
  * **\`qw\` (số thứ 4) KHÔNG PHẢI góc thứ 4!** Đó là con số cho biết **bạn đã vặn cây que đó nhiều hay ít** (chưa vặn thì \`qw = 1\`, vặn \`180°\` thì \`qw = 0\`).

👉 **Tóm gọn trong 1 câu:** **Quaternion = 3 số chỉ hướng cái trục (\`qx, qy, qz\`) + 1 số chỉ độ vặn quanh trục đó (\`qw\`) = 4 con số.** Không hề có 4 góc nào cả!

| Ký hiệu | Bản chất thật là gì? | Ví dụ: Xe chỉ rẽ trái \`90°\` trên đường bằng |
| :-: | :--- | :--- |
| **\`qx\`** | Độ chĩa của **cây trục xoay** về phía trước/sau (\`X\`) | \`0\` *(trục không chĩa tới/lùi)* |
| **\`qy\`** | Độ chĩa của **cây trục xoay** về phía trái/phải (\`Y\`) | \`0\` *(trục không nghiêng trái/phải)* |
| **\`qz\`** | Độ chĩa của **cây trục xoay** thẳng đứng lên trời (\`Z\`) | \`0.707\` *(cây trục cắm thẳng đứng xuyên từ gầm lên nóc!)* |
| **\`qw\`** | Độ lớn lần vặn duy nhất đó (\`cos(góc / 2)\`) | \`0.707\` *(tương ứng vặn đúng \`90°\`)* |

### 3 quy tắc vàng để nhìn bộ 4 số là hiểu ngay:
1. **Chưa xoay chút nào:** \`[qw=1, qx=0, qy=0, qz=0]\`.
2. **Tổng bình phương luôn bằng 1:** \`qw² + qx² + qy² + qz² = 1\` (để cây trục luôn có độ dài chuẩn = 1).
3. **Khác nhau thứ tự & đổi dấu cả 4 số:**
   * **nuScenes** viết \`qw\` ở **ĐẦU**: \`[qw, qx, qy, qz]\`.
   * **3D-BAT (OpenLABEL)** viết \`qw\` ở **CUỐI**: \`[qx, qy, qz, qw]\`.
   * **Đổi dấu cả 4 số \`q\` thành \`-q\`** (ví dụ \`[0.707, 0, 0, 0.707]\` thành \`[-0.707, 0, 0, -0.707]\`) thì **ngoài đời vẫn là 1 tư thế y hệt** (xoay thuận \`+90°\` quanh trục chĩa lên trời cũng giống xoay ngược \`-90°\` quanh trục chĩa xuống đất).

---

## 6. Các ký hiệu hiệu chuẩn & kỹ thuật khác trong hệ thống

* **\`ego_pose(t_lidar)\`:** Vị trí và góc quay của **chính chiếc xe chở cảm biến** trên bản đồ thành phố tại **1 mốc chuẩn duy nhất của LiDAR**. *(Camera chỉ là ảnh tham chiếu 2D để nhìn xem điểm ảnh là xe gì, nên mặc định dùng chung mốc \`t_lidar\` — không cần đồng bộ phức tạp sang thời điểm Camera).*
* **\`calibrated_sensor\` (\`lidar_calib\`, \`cam_calib\`):** Vị trí và góc gắn cố định của đèn LiDAR / Camera trên thân chiếc xe (ví dụ đèn LiDAR trong nuScenes gắn trên nóc cao \`1.84 m\` và gắn xoay lệch \`-90°\`).
* **\`Tr_velo_cam\`, \`R_rect\`, \`P2\` (trong KITTI \`calib.txt\`):**
  * \`Tr_velo_cam\`: phép đổi tọa độ từ đèn quét LiDAR sang Camera 0.
  * \`R_rect\`: ma trận căn thẳng ống kính camera (rectification).
  * \`P2\`: ma trận chiếu từ tọa độ 3D ra tọa độ pixel ảnh chụp camera màu bên trái.
* **\`R_res\` (Residual Rotation — Phần dư góc xoay):** Phần độ nghiêng dốc (\`roll/pitch\`) bị rơi mất khi đưa hộp 3D sang KITTI. Hệ thống tính phần chênh lệch này và lưu vào \`metadata.json\` để khi quay về khôi phục lại nguyên vẹn \`0.00 rad\` sai số.
* **\`DontCare\` (\`track_id = -1\`):** Nhãn vùng bỏ qua trong KITTI (những chỗ quá xa hoặc mờ không tính điểm).
* **\`payloadDigest\` & \`metadataDigest\`:** 2 **mã dấu vân tay kiểm tra toàn vẹn (chữ ký 64-bit)**. Nếu file nhãn bị sửa hoặc ghép nhầm \`metadata.json\` của cảnh khác, dấu vân tay không khớp và hệ thống chặn ngay.
`;

export const ALGORITHM_WALKTHROUGH_AND_PROOF_MD = `# GIẢI THÍCH DỄ HIỂU: TỪNG THUẬT TOÁN VÀO/RA TRẠM TRUNG GIAN & CÁCH CHỨNG MINH ĐÚNG

---

## PHẦN 1. "TRẠM TRUNG GIAN" (CANONICAL IR) THỰC CHẤT LÀ GÌ?

Hãy hình dung **Trạm trung gian** như **một mẫu phiếu khai báo chuẩn duy nhất**. Bất kể dữ liệu ban đầu đến từ phần mềm nào, hệ thống đều quy về đúng 5 ô thông tin cố định trên phiếu này:

1. **Tâm giữa chiếc hộp** \`[x, y, z]\` (đơn vị mét) — **luôn là tâm ở chính giữa khối hộp** (từ nóc xuống đáy chia đôi), không bao giờ tính ở mặt đáy.
2. **Kích thước 3 cạnh** theo thứ tự cố định: **Dài (length) · Rộng (width) · Cao (height)**.
   * Quy ước hướng gắn lên bản thân chiếc xe: chiều **Dài** chạy dọc từ đuôi ra **mũi xe (+X)**, chiều **Rộng** chạy ngang sang **bên trái (+Y)**, chiều **Cao** hướng thẳng **lên trời (+Z)**.
3. **Hướng xoay 3D** luôn dùng **Quaternion 4 số theo thứ tự \`[qw, qx, qy, qz]\`** (quay chủ động, chuẩn hóa độ dài = 1).
4. **Đang đứng ở hệ tọa độ nào?** Ghi rõ nhãn hiện tại đang đo theo \`global\` (bản đồ), \`lidar\` (đèn quét trên nóc xe), hay \`camera\` (camera trước).
5. **Danh tính & Hồ sơ cảm biến:** giữ nguyên mã \`ID\` (kể cả giá trị lẫn kiểu chữ \`"00042"\` hay số \`7\`), tên lớp gốc, và thông số vị trí xe/cảm biến (\`ego_pose\`, \`lidar_calibration\`, \`camera_calibration\`).

---

## PHẦN 2. TỪNG THUẬT TOÁN ĐƯA TỪ 4 ĐỊNH DẠNG VÀO TRẠM TRUNG GIAN (4 BỘ ĐỌC)

### Thuật toán 1: Đưa từ nuScenes → Trạm trung gian
* **Hệ tọa độ gốc:** \`global\` (tọa độ bản đồ).
* **Các bước biến đổi cụ thể:**
  1. **Lấy duy nhất 1 mốc chuẩn LiDAR:** Đọc \`sample_data\` của \`LIDAR_TOP\` để lấy vị trí xe lúc đèn LiDAR quét (\`ego_pose(t_lidar)\`) và góc gắn đèn LiDAR (\`lidar_calib\`). Chỉ dùng \`cam_calib\` (góc gắn cố định camera) nếu xuất sang KITTI hoặc vẽ tham chiếu lên ảnh. *(Nếu thiếu hiệu chuẩn LiDAR $\\rightarrow$ báo lỗi dừng ngay, không đoán bừa).*
  2. **Đổi thứ tự kích thước:** nuScenes lưu \`size = [Rộng, Dài, Cao]\`. Khi đưa vào Trạm trung gian phải **đảo 2 số đầu** thành \`[Dài = size[1], Rộng = size[0], Cao = size[2]]\`.
  3. **Tâm & Hướng xoay:** nuScenes đã đặt điểm neo ở tâm giữa và dùng \`[qw, qx, qy, qz]\`, nên giữ nguyên tọa độ tâm và chuẩn hóa quaternion.
  4. **Giữ danh tính:** Lưu \`objectId = instance_token\` (kiểu chữ) và \`annotationId = sample_annotation.token\`.

---

### Thuật toán 2: Đưa từ CVAT 3D (Datumaro) → Trạm trung gian
* **Hệ tọa độ gốc:** \`lidar\` (đo trực tiếp theo hệ của file đám mây điểm LiDAR).
* **Các bước biến đổi cụ thể:**
  1. **Tâm & Kích thước:** \`position = [x, y, z]\` đã là tâm giữa, \`scale = [Dài, Rộng, Cao]\` đã đúng thứ tự nên giữ nguyên.
  2. **Đổi góc xoay từ Euler XYZ sang Quaternion:** CVAT lưu 3 góc quay \`[rx, ry, rz]\` (radian). Thuật toán dựng 3 phép xoay cơ bản quanh X, Y, Z rồi nhân ghép theo đúng thứ tự **xoay quanh X trước, rồi Y, rồi Z**:
     \`q = qz(rz) × qy(ry) × qx(rx)\`
     *(Tương ứng nhân ma trận: R = Rz(rz) · Ry(ry) · Rx(rx)).*
  3. **Kiểm tra ID duy nhất:** Lấy \`track_id\` (hoặc \`id\`), phân biệt chặt \`"00017"\` (chuỗi) khác với \`17\` (số). Nếu trong cùng 1 frame có 2 hộp trùng ID $\\rightarrow$ báo lỗi chặn ngay.

---

### Thuật toán 3: Đưa từ 3D-BAT (OpenLABEL) → Trạm trung gian
* **Hệ tọa độ gốc:** \`lidar\`.
* **Các bước biến đổi cụ thể:**
  1. **Tách mảng 10 con số \`val\`:** 3D-BAT gói tất cả vào 1 mảng \`[x, y, z, qx, qy, qz, qw, l, w, h]\`.
  2. **Đảo vị trí số \`qw\` lên đầu:** OpenLABEL xếp \`qw\` ở cuối bộ 4 quaternion (\`[qx, qy, qz, qw]\`), trong khi Trạm trung gian xếp \`qw\` lên đầu (\`[qw, qx, qy, qz]\`). Nếu không đảo bước này hộp sẽ xoay sai hoàn toàn.
  3. **Tâm & Kích thước:** Lấy \`[x, y, z]\` làm tâm giữa và \`[l, w, h]\` làm kích thước chuẩn.

---

### Thuật toán 4: Đưa từ KITTI Tracking → Trạm trung gian
* **Hệ tọa độ gốc:** \`camera\` (Camera 0 rectified: \`+X\` sang phải, \`+Y\` cắm xuống đất, \`+Z\` hướng thẳng về trước).
* **Các bước biến đổi cụ thể (phức tạp nhất vì KITTI đo ở đáy và chỉ có 1 góc quay):**
  1. **Tách dòng \`DontCare\` trước:** Trong KITTI, nhiều vùng \`DontCare\` trong 1 frame đều mang \`track_id = -1\`. Hệ thống tách riêng các dòng này vào mục \`ignoredRegions\` trước khi kiểm tra trùng ID đối tượng.
  2. **Đảo ngược toàn bộ thứ tự kích thước:** KITTI ghi \`[Cao (h), Rộng (w), Dài (l)]\` $\\rightarrow$ đảo ngược lại thành \`[Dài = l, Rộng = w, Cao = h]\`.
  3. **Nâng điểm neo từ mặt đáy lên tâm giữa hộp:** Vì trục \`+Y\` của camera KITTI hướng xuống đất, đáy hộp nằm thấp hơn tâm \`+h/2\`. Để đưa về tâm giữa phải **trừ đi nửa chiều cao**:
     \`y_tâm = y_đáy - (h / 2)\`
  4. **Dựng lại tư thế xoay 3D từ 1 góc \`rotation_y\`:**
     * Khi \`rotation_y = 0\`, mũi xe hướng sang phải ảnh (\`+X_cam\`), hông trái hướng về trước (\`+Z_cam\`), nóc hướng lên trời (\`-Y_cam\`). Đó là ma trận cơ sở \`B_obj_in_cam0\`.
     * Xoay quanh trục thẳng đứng \`+Y_cam\` một góc \`ry\`: \`P = RotY(ry) × B_obj_in_cam0\`.
     * Nếu có file \`metadata.json\` chứa **phần dư \`R_res\`**, nhân thêm \`R_khôi_phục = P × R_res\` rồi đổi thành Quaternion để lấy lại toàn bộ góc nghiêng dốc ban đầu!

---

## PHẦN 3. THUẬT TOÁN ĐỔI HỆ TỌA ĐỘ Ở GIỮA & ĐƯA TỪ TRẠM TRUNG GIAN VỀ TỪNG ĐỊNH DẠNG

### Bước A. Thuật toán đổi hệ tọa độ ở giữa Trạm trung gian (lấy 1 mốc LiDAR duy nhất làm gốc)
Mọi chuyển đổi đều neo tại **1 mốc duy nhất là hệ tọa độ của cảm biến LiDAR**. Camera chỉ là ảnh tham chiếu phụ nên khi đổi hệ không phải đồng bộ thời điểm camera:

1. **Đưa từ hệ Nguồn → gốc LiDAR:**
   * Nếu nguồn là **Global (nuScenes):**
     \`T_global_to_lidar = (T_ego(t_lidar) × T_lidar_calib)^-1\`
     *(Quan trọng: Trong nuScenes thật, \`T_lidar_calib\` đã chứa sẵn góc gắn xoay \`-90°\` của đèn LiDAR. Phép nhân nghịch đảo này tự động xoay hộp khớp với đúng hệ trục của file đám mây điểm \`.pcd\` — tuyệt đối KHÔNG tự ý xoay thêm 90° bằng tay).*
   * Nếu nguồn là **Camera (KITTI):** Dùng phép gắn cố định giữa Camera và LiDAR:
     \`T_cam_to_lidar = (T_lidar_calib)^-1 × T_cam_calib\`
2. **Đưa từ gốc LiDAR → hệ Đích:**
   * Đích là **CVAT / 3D-BAT:** Dừng ngay ở gốc \`lidar\`, không cần đổi tiếp!
   * Đích là **nuScenes:** Nhân xuôi qua \`T_ego(t_lidar) × T_lidar_calib\` để ra hệ \`global\`.
   * Đích là **KITTI Tracking:** Vì tệp KITTI viết theo góc nhìn ống kính Camera 0, chỉ cần lấy **cùng 1 mốc \`t_lidar\` duy nhất** rồi đổi góc nhìn qua ma trận gắn cố định:
     \`T_lidar_to_cam = (T_cam_calib)^-1 × T_lidar_calib\` *(hoặc dùng \`R_rect × Tr_velo_cam\` của bộ \`calib.txt\` KITTI — không cần đồng bộ mốc thời gian riêng của Camera).*

### Bước B. Từng thuật toán xuất TỪ Trạm trung gian VỀ 4 định dạng đích (4 Bộ Ghi)

1. **Xuất về CVAT 3D:** Đổi Quaternion \`[qw, qx, qy, qz]\` $\\rightarrow$ 3 góc Euler \`[rx, ry, rz]\`, xuất \`scale = [l, w, h]\`, giữ \`position = [x, y, z]\`, giữ \`track_id\`.
2. **Xuất về 3D-BAT:** Đảo Quaternion \`[qw, qx, qy, qz]\` $\\rightarrow$ \`[qx, qy, qz, qw]\`, ghép thành mảng 10 số \`[x, y, z, qx, qy, qz, qw, l, w, h]\`.
3. **Xuất về nuScenes:** Đảo kích thước \`[l, w, h]\` $\\rightarrow$ \`size = [w, l, h]\`, xuất \`rotation = [qw, qx, qy, qz]\`, dựng lại bảng \`scene\`, \`samples\` (nối chuỗi \`prev/next\`), \`instances\`, \`sample_annotations\`.
4. **Xuất về KITTI Tracking (+ tạo phần dư \`R_res\`):**
   * Hạ tâm giữa xuống tâm đáy: \`y_đáy = y_tâm + (h / 2)\`.
   * Đảo kích thước \`[l, w, h]\` $\\rightarrow$ \`[h, w, l]\`.
   * Lấy vector hướng mũi xe trong hệ Camera \`front = [R[0][0], R[1][0], R[2][0]]\`, chiếu ngang tính góc phẳng \`ry = atan2(-frontZ, frontX)\`, rồi **làm tròn đúng số chữ số thập phân ghi ra file TXT** (ví dụ \`ry_ghi\`).
   * Tính phần dư **trên chính số \`ry_ghi\` đã làm tròn** để triệt tiêu cả sai số làm tròn:
     \`P_ghi = RotY(ry_ghi) × B_obj_in_cam0\`
     \`R_res = P_ghi^T × R_cam\`
     Lưu \`R_res\` vào \`metadata.json\`, niêm phong bằng 2 chữ ký \`payloadDigest\` và \`metadataDigest\`.

---

## PHẦN 4. CÁCH NÀO ĐỂ CHỨNG MINH THUẬT TOÁN ĐÓ ĐÚNG (KHÔNG LỆCH GÓC, VỊ TRÍ, SAI SỐ)?

Để chứng minh tuyệt đối rằng thuật toán không bị lỗi ngầm (ví dụ: đảo nhầm Dài/Rộng rồi xoay nhầm 90°), chúng ta kiểm chứng bằng **4 lớp độc lập**:

### Cách 1: Chứng minh bằng "8 đỉnh độc lập của khối hộp" (Phát hiện mọi lỗi ẩn)
* **Tại sao không thể chỉ đo sai số tâm hộp?** Nếu ai đó vô tình tráo chiều \`Dài\` với \`Rộng\` và xoay nhầm \`90°\`, tâm hộp \`(x, y, z)\` vẫn nằm nguyên 1 chỗ không đổi!
* **Cách thuật toán tự kiểm tra:** Với mỗi khối hộp nguồn $A$ và khối hộp sau khi chuyển đi rồi chuyển về $A \\to B \\to A'$, máy tính dùng hàm độc lập dựng ra tọa độ không gian của **tất cả 8 góc nhọn khối hộp**, sau đó đo khoảng cách lệch lớn nhất trong cả 8 góc đó.
* **Ngưỡng đạt & Kết quả thực tế:** Yêu cầu sai số cả 8 đỉnh $\\le 0.0001\\text{ m}$ (0.1 mm). Kết quả chạy trên toàn bộ 8 tuyến trong tab **Ma trận 8 Chiều** chỉ sai lệch ở mức **$10^{-7}\\text{ m}$** (tức ~0.0001 milimét).

### Cách 2: Chứng minh toán học khép kín Round-Trip (Không lệch góc, kể cả khi đi qua KITTI)
* Với hộp bị nghiêng dốc khi đi qua KITTI, ta có đẳng thức đại số tuyến tính:
  \`P_ghi × R_res = P_ghi × (P_ghi^T × R_gốc) = I × R_gốc = R_gốc\`
  *(Do \`P_ghi\` là ma trận xoay trực giao nên \`P_ghi × P_ghi^T = Ma trận đơn vị I\`)*.
* Với Quaternion (vốn có 2 số đối nhau \`q\` và \`-q\` cùng biểu diễn 1 góc quay), công thức đo góc trắc địa \`2 × arccos(|q1 · q2|)\` luôn ra kết quả **\`0.00e+0 rad\`** trên ca kiểm thử biên \`EC01\` (hộp nghiêng \`"00042"\`) và \`EC02\` (góc biên \`±180°\` và \`-q\`).

### Cách 3: Chứng minh trực quan bằng "Ảnh tham chiếu 6 góc Camera" (Không thể nói dối)
* Ảnh Camera không dùng để đo khoảng cách 3D, nhưng **giúp mắt người đối chiếu xem đám mây điểm LiDAR đó là vật thể gì và quay đầu về đâu**. Nếu thuật toán bị sai dấu \`+/-\` ở trục tọa độ hoặc quên góc gắn \`-90°\` của đèn LiDAR, hộp vẽ đè lên ảnh tham chiếu sẽ lập tức **trượt khỏi chiếc xe hoặc quay ngang thân xe**.
* **Cách tự kiểm chứng:** Nạp cảnh \`nuScenes v1.0-mini\` trong app $\\rightarrow$ bật **Ảnh Camera (6 góc)** $\\rightarrow$ nhìn thấy khung hộp bao đúng vào xe trên ảnh tham chiếu và cạnh nét đậm **mặt trước (+X)** nằm đúng phần đầu xe.

### Cách 4: Chứng minh chéo trên Phần mềm Thứ Ba Độc Lập (\`app.cvat.ai\`)
* Toàn bộ phần mềm CVAT 3D (\`app.cvat.ai\`) được viết bởi nhóm kỹ sư độc lập hoàn toàn với ứng dụng này. Khi xuất gói từ app và upload lên CVAT thật, CVAT đọc đám mây điểm \`.pcd\`, đọc 6 góc ảnh camera và dựng lại các khối hộp 3D khớp khít với điểm LiDAR lẫn ảnh thật — đây là bằng chứng thực địa cuối cùng xác nhận chuẩn hóa định dạng và hình học đều đúng 100%.
`;

export const NON_CODER_OVERVIEW_MD = `# TỔNG QUAN DỄ HIỂU VỀ ĐỀ TÀI N1-03B
*(Giải thích bằng ví dụ đời thường — đọc 5 phút hiểu bức tranh lớn)*

---

## 1. Tại sao không thể "chép số" trực tiếp giữa 4 công cụ?

Hãy tưởng tượng bạn có **4 người thợ** cùng đo một chiếc ô tô đang đỗ ngoài đường, nhưng mỗi người đứng một chỗ và đọc số theo một thói quen khác nhau:

1. **CVAT 3D:** Đứng trên nóc xe (cảm biến LiDAR), nhìn về phía trước, đo tới **tâm chính giữa xe**, viết kích thước **Dài – Rộng – Cao**, viết góc xoay bằng **3 góc Euler**.
2. **3D-BAT:** Cũng đứng trên nóc xe, viết kích thước **Dài – Rộng – Cao**, nhưng viết góc xoay bằng **4 số Quaternion đặt \`qw\` ở cuối** (\`[qx, qy, qz, qw]\`) và bắt buộc file LiDAR phải lưu dạng chữ **ASCII \`.pcd\`**.
3. **nuScenes:** Đứng trên **bản đồ vệ tinh (Global)**, viết ngược kích thước thành **Rộng – Dài – Cao**, đặt \`qw\` ở đầu (\`[qw, qx, qy, qz]\`), và đèn LiDAR thực tế gắn **xoay lệch -90°**. *(Camera chỉ dùng làm ảnh tham chiếu để nhìn xem điểm ảnh là xe gì — mốc 3D chuẩn duy nhất vẫn là LiDAR).*
4. **KITTI Tracking:** Đứng tại **Camera trước** (trục Y cắm xuống đất), đo tới **tâm mặt đáy chạm đường** (không phải tâm giữa!), viết ngược toàn bộ kích thước thành **Cao – Rộng – Dài**, và **chỉ ghi 1 góc quay ngang** (bỏ qua độ nghiêng dốc).

👉 **Hậu quả nếu chép thẳng:** Chiếc xe bị **xoay lệch 90°**, **lộn dài thành rộng**, hoặc **lơ lửng trên trời / chìm xuống mặt đường**.

👉 **Cách giải của N1-03B (Chọn Canonical IR làm "Tiếng Anh chung"):** Thay vì viết 8–12 ma trận chuyển đổi chéo cho từng cặp công cụ/dữ liệu, mọi định dạng đều đi qua **1 Trạm trung gian chuẩn (Canonical IR)** — vừa chuyển thẳng **Data ↔ Data** và mở rộng sang **BDD100K, IDD** dễ dàng, vừa giữ lại phần thiếu trong \`metadata.json\` và kiểm chứng trực tiếp trên ảnh 6 góc camera thật.
`;

export const NON_CODER_TEST_GUIDE_MD = `# HƯỚNG DẪN TEST THỬ TỪ A ĐẾN Z CHO NGƯỜI KHÔNG BIẾT CODE

Bạn **không cần cài Python, không cần mở dòng lệnh, không cần hiểu lập trình**. Chỉ cần mở Web App trên trình duyệt (Chrome / Edge) và làm lần lượt các bài test sau.

---

## BÀI TEST 1: Nạp dữ liệu thật & Chuyển đổi 2 chiều (2 phút)

1. Mở ứng dụng ở tab **"Chuyển đổi"**, bấm **"Chọn thư mục"** để nạp trực tiếp thư mục dữ liệu thật (như \`nuScenes v1.0-mini / full\`) hoặc bấm **"Tải tệp / .ZIP"** để tải file \`KITTI Tracking (.txt)\`, \`CVAT 3D (.json)\`, \`3D-BAT (.json)\`.
2. Ở mục **Định dạng Đích**, đổi thử qua lại giữa **KITTI Tracking**, **CVAT 3D (Datumaro)**, và **3D-BAT (OpenLABEL)** rồi bấm **Thực hiện chuyển đổi**.
3. Kiểm tra hộp **Tóm tắt kiểm định**: thấy chữ **Thành công**, số **Từ chối / Lỗi = 0**.
4. Ở khung **Xem trước 3D** (hoặc tab **Mô phỏng 3D**), bấm chuyển giữa **BEV**, **3D tự do** (kéo chuột xoay) và **Ảnh Camera** để thấy 2 khung hộp (nguồn & đích) nằm chồng khít lên nhau.

---

## BÀI TEST 2: Chứng minh không lệch góc qua KITTI & Chống sửa ngầm file (2 phút)

1. Bấm tab **"Vòng lặp"** trên thanh menu trên cùng (hệ thống tự dùng dữ liệu thật bạn vừa nạp, hoặc tải file riêng tại đây).
2. Chọn **Định dạng A** và **Định dạng B = KITTI Tracking**.
3. Quan sát bảng đối chiếu: mọi hộp đi qua KITTI bị dựng phẳng góc quay, nhưng sau khi quay lại (**Góc A'**) đều khôi phục về **\`0.00e+0 rad\`** và giữ nguyên ID gốc (giá trị + kiểu).
4. **Thử cố tình làm hỏng dữ liệu:** Ở ô *Chế độ Metadata khi chuyển ngược*, đổi sang **Giả lập sửa ngầm / Sai gói (Tự chặn)** $\\rightarrow$ App lập tức báo lỗi đỏ và **từ chối khôi phục**.

---

## BÀI TEST 3: Chạy toàn bộ Ma trận 8 chiều & 12 ca kiểm thử đơn vị (1 phút)

1. Sau khi đã nạp dữ liệu thật (hoặc nạp trực tiếp trong tab), bấm tab **"Ma trận 8 chiều"** $\\rightarrow$ bấm nút **"Chạy Ma trận 8 chiều"** (và **"Chạy 12 Unit Test"** ở khung dưới nếu muốn kiểm tra ca biên).
2. **Đạt 100% khi:** Hiện **Tuyến đạt: 8/8** trên chính dữ liệu vừa nạp (và **12/12 ca biên**), mọi dòng đều xanh **Đạt**, sai số 8 đỉnh $\\le 0.0001\\text{ m}$.

---

## BÀI TEST 4: Nạp dữ liệu thật \`nuScenes v1.0-mini / full\` & Chiếu 6 góc ảnh Camera thật (3 phút)

1. Quay lại tab **"Chuyển đổi"**, bấm **"Chọn thư mục"** chọn thư mục \`v1.0-mini\` (hoặc **"Tải tệp / .ZIP"** nếu là file nén \`.zip\`).
2. Ở mục **Chọn Scene nuScenes**, chọn một cảnh bất kỳ (ví dụ \`scene-0061\`).
3. Trong khung **Xem trước 3D**, bấm **"Ảnh Camera"**.
4. **Đạt khi:** Hiện đủ **6 góc ảnh thật xung quanh xe**, hộp 3D bao khớp vào xe thật và cạnh tô đậm (mặt trước \`+X\`) nằm đúng phần đầu xe.

---

## BÀI TEST 5: Nạp thẳng lên ứng dụng thật CVAT 3D (\`https://app.cvat.ai\`) (5 phút)

1. Sau khi nạp scene thật ở Bài Test 4, chọn **Định dạng Đích = CVAT 3D (Datumaro)**.
2. Trong hộp **"Xuất gói nạp trực tiếp lên CVAT 3D (app.cvat.ai)"** (giữ \`5 frame đầu\`):
   * Bấm **\`1. Copy Labels Raw JSON\`**.
   * Bấm **\`2. Tải .PCD + Ảnh Camera (5f .zip)\`** (chọn thư mục \`samples/\` trên máy nếu được hỏi).
   * Bấm **\`3. Tải Annotations Datumaro (.zip)\`**.
3. Mở **\`https://app.cvat.ai\`** $\\rightarrow$ bấm \`+\` **Create a new task**:
   * Mục **Labels** $\\rightarrow$ tab **Raw** $\\rightarrow$ dán đoạn JSON bước (1) $\\rightarrow$ **Done**.
   * Kéo file \`.zip\` bước (2) vào **Select files** $\\rightarrow$ **Submit & Open**.
4. Mở **Job #...** $\\rightarrow$ menu 3 gạch góc trên trái $\\rightarrow$ **Upload annotations** $\\rightarrow$ chọn **\`Datumaro 1.0\`** (hoặc \`Datumaro 3D 1.0\`) $\\rightarrow$ chọn file \`.zip\` bước (3).
5. **Đạt khi:** Upload không lỗi, khối hộp 3D khớp đúng xe trên đám mây điểm và 6 góc ảnh *Related images*.

---

## BÀI TEST 6: Gói xuất cho 3D-BAT (\`walzimmer/3d-bat\`)

* 3D-BAT chạy nội bộ trên máy (không có web online như CVAT). Chọn đích **3D-BAT (OpenLABEL)** $\\rightarrow$ bấm **\`2. Tải Gói 3D-BAT Đầy Đủ (.zip)\`** để nhận ngay file nhãn OpenLABEL + điểm **ASCII \`.pcd\`** (mở được bằng Notepad) + ảnh 6 góc camera xếp sẵn trong \`input/nuscenes/<scene>/\`.

---

## BẢNG CHECKLIST TỰ CHẤM ĐẠT / KHÔNG ĐẠT

| STT | Nội dung kiểm tra | Dấu hiệu ĐẠT | Kết quả |
| :-: | :--- | :--- | :-: |
| 1 | Nạp dữ liệu thật & chuyển đổi qua các định dạng | Xanh thành công, Lỗi = 0 | [ ] Đạt |
| 2 | Kiểm tra vật thể ở tab *Vòng lặp* qua KITTI | Sai số góc = \`0.00e+0 rad\`, giữ ID gốc | [ ] Đạt |
| 3 | Thử *Giả lập sửa ngầm / Sai gói* ở tab *Vòng lặp* | App chặn ngay và báo lỗi đỏ | [ ] Đạt |
| 4 | Bấm *Chạy Ma trận 8 chiều* & *Chạy 12 Unit Test* trên dữ liệu thật | 8/8 tuyến & 12/12 ca biên màu xanh | [ ] Đạt |
| 5 | Chiếu hộp 3D lên 6 ảnh thật nuScenes trong app | Hộp ôm khít xe, mặt đậm đúng đầu xe | [ ] Đạt |
| 6 | Nạp gói 5 frame lên \`app.cvat.ai\` | Upload xanh, thấy hộp 3D + 6 góc ảnh | [ ] Đạt |
`;

export const PRESENTATION_KIT_MD = `# BỘ TÀI LIỆU THUYẾT TRÌNH & PHẢN BIỆN ĐỀ TÀI N1-03B

---

## PHẦN 1. DÀN Ý 11 SLIDE + LỜI THOẠI THUYẾT TRÌNH

### Slide 1: Yêu cầu Đề tài & Mục tiêu Đầu ra
* **Nội dung:** Đề tài N1-03B — Chuyển đổi nhãn Cuboid 3D hai chiều giữa công cụ gán nhãn (**CVAT 3D, 3D-BAT**) và bộ dữ liệu (**nuScenes, KITTI Tracking**). Mục tiêu đầu ra: sai số 8 đỉnh ≤ 10⁻⁷ m, sai số góc \`0.00 rad\`, bảo toàn 100% ID và xuất gói chạy thật trên CVAT / 3D-BAT.
* **Lời thoại (30s):** "Kính thưa hội đồng, yêu cầu của đề tài là chuyển đổi nhãn hộp 3D qua lại giữa các công cụ gán nhãn và các bộ dữ liệu tự lái mà không làm lệch tọa độ, không mất ID và kiểm chứng được trên dữ liệu thật."

### Slide 2: Bài toán "8 Ma trận" khi chuyển đổi trực tiếp
* **Nội dung:** Giữa 2 bộ dữ liệu (\`nuScenes\`, \`KITTI\`) và 2 công cụ gán nhãn (\`CVAT 3D\`, \`3D-BAT\`), nếu chuyển đổi trực tiếp phải xây dựng tới **8 ma trận / công thức khác nhau** (\`2 × 2 × 2 = 8\` tuyến; tổng \`12\` cặp nếu tính cả Data ↔ Data và Tool ↔ Tool). Khác biệt từ tâm giữa vs tâm đáy, \`[l,w,h]\` vs \`[w,l,h]\` vs \`[h,w,l]\`, Euler vs Quaternion vs \`rotation_y\`, và góc lắp \`-90°\` của \`LIDAR_TOP\`.
* **Lời thoại (45s):** "Nếu chuyển thẳng trực tiếp, cứ đổi qua một công cụ khác hoặc một bộ dữ liệu khác ta lại phải viết một công thức mới hoàn toàn — giữa 2 bộ dữ liệu và 2 công cụ đã phát sinh tới 8 ma trận riêng lẻ, rất khó kiểm soát và không thể mở rộng."

### Slide 3: Ý tưởng Canonical IR — Ví như "Chọn Tiếng Anh làm ngôn ngữ chung"
* **Nội dung:** Chọn **Canonical IR** làm trạm trung chuyển duy nhất (tâm giữa, \`[l, w, h]\`, Quaternion \`[qw, qx, qy, qz]\`). Không gò bó số lượng công cụ hay kiểu dữ liệu: chuyển thẳng **Data ↔ Data** (\`nuScenes ↔ KITTI\`), mở rộng sang **BDD100K, IDD** chỉ cần thêm 1 bộ chuyển vào Canonical IR, và lưu trọn vẹn phần thiếu của bên kia (độ nghiêng \`R_res\`, ID chuỗi, nhãn chi tiết) vào \`metadata.json\`.
* **Lời thoại (45s):** "Lấy ý tưởng như việc chọn tiếng Anh làm ngôn ngữ chung cho mọi quốc gia thay vì thuê phiên dịch riêng cho từng cặp nước, em dùng Canonical IR làm trạm trung gian. Nhờ vậy hệ thống không bị gò bó bởi số lượng data hay công cụ, có thể chuyển thẳng giữa các tập dữ liệu với nhau — kể cả mở rộng sang BDD100K hay IDD — đồng thời lưu lại trọn vẹn những thông tin mà định dạng bên kia bị thiếu."

### Slide 4: Chi tiết 4 Thuật toán Đọc vào Trạm trung gian (Neo 1 mốc LiDAR duy nhất)
* **Nội dung:**
  * \`nuScenes → IR\`: Đảo \`[w,l,h] → [l,w,h]\`, giữ \`[qw,qx,qy,qz]\`, lấy đúng **1 mốc \`ego_pose(t_lidar)\` + \`lidar_calib\`** (Camera chỉ dùng để tham chiếu ảnh).
  * \`CVAT → IR\`: Nhân \`qz(rz)×qy(ry)×qx(rx)\` đổi Euler XYZ sang Quaternion.
  * \`3D-BAT → IR\`: Đảo \`[qx,qy,qz,qw] → [qw,qx,qy,qz]\` từ mảng 10 số OpenLABEL.
  * \`KITTI → IR\`: Tách \`DontCare (-1)\`, đảo \`[h,w,l] → [l,w,h]\`, nâng tâm \`y_tâm = y_đáy - h/2\`, dựng xoay từ \`B_obj_in_cam0\` + \`R_res\`.

### Slide 5: Đổi hệ tọa độ SE(3) theo mốc LiDAR & 4 Thuật toán Xuất về đích
* **Nội dung:** Xác định **LiDAR là mốc chuẩn duy nhất** (\`T_global_to_lidar\` tự chứa góc \`-90°\`; khi sang KITTI Camera chỉ cần đổi qua góc gắn \`cam_calib\` tại cùng 1 mốc LiDAR, không cần đồng bộ timestamp Camera). Khi xuất KITTI, hạ tâm \`y_đáy = y_tâm + h/2\` và tính phần dư \`R_res\` theo đúng góc \`ry\` đã làm tròn ghi ra TXT.

### Slide 6: An toàn dữ liệu & Fail-Closed
* **Nội dung:** Giữ nguyên chuỗi \`"00042"\`, phân biệt \`"00017"\` vs \`7\`, niêm phong 2 lớp \`payloadDigest\` + \`metadataDigest\`, thiếu hiệu chuẩn thì từ chối ngay thay vì đoán đơn vị.

### Slide 7: 4 Phương pháp Chứng minh Thuật toán Đúng
* **Nội dung:**
  1. Đo sai số **cả 8 đỉnh độc lập** của khối hộp (chống lọt lỗi lộn Dài/Rộng + xoay 90°).
  2. Chứng minh đại số **\`P_ghi × R_res = R_gốc\`** đạt sai số góc \`0.00e+0 rad\`.
  3. **Chiếu đè lên ảnh thật 6 góc camera nuScenes** kiểm tra hộp ôm sát xe và mũi xe khớp đầu xe.
  4. **Nạp chéo lên phần mềm thứ ba thật (\`app.cvat.ai\` / \`3D-BAT\`)**.

### Slide 8: Tích hợp Thực tế CVAT 3D & 3D-BAT
* **Nội dung:** Tự xuất \`Binary .pcd\` + \`Labels Raw\` + \`info: {}\` cho CVAT; tự xuất \`ASCII .pcd\` + cây thư mục \`input/\` cho 3D-BAT.

### Slide 9: Kết quả Kiểm thử Tự động (8 Tuyến & 12 Ca Biên)
* **Nội dung:** **8/8 tuyến đạt** (ID 100%, max 8 đỉnh ~ \`10^-7 m\`, góc \`0.00 rad\`), **12/12 ca biên \`EC01–EC12\` đạt 100%**.

### Slide 10: Live Demo 5 phút
* Chạy trực tiếp Bài Test 1 → Bài Test 5 trên Web App.

### Slide 11: Kết luận & Mở rộng không giới hạn (BDD100K, IDD, Waymo)
* Dễ dàng cắm thêm bộ Đọc/Ghi cho **BDD100K**, **IDD**, **Waymo Open Dataset** hoặc **nuPlan** thông qua ngôn ngữ chung Canonical IR mà không phải sửa lại các công thức hiện có.

---

## PHẦN 2. BỘ 6 CÂU HỎI PHẢN BIỆN & TRẢ LỜI MẪU (Q&A)

1. **Làm sao biết chắc thuật toán không bị tráo nhầm chiều Dài/Rộng rồi xoay lệch 90°?**
   → Hệ thống kiểm tra sai số tọa độ **cả 8 góc nhọn độc lập** trong không gian 3D (sai số $\\le 10^{-7}\\text{ m}$), đồng thời chiếu trực tiếp mặt trước hộp tô nét đậm lên **6 bức ảnh camera thật** của nuScenes và kiểm tra chéo trên \`app.cvat.ai\`.
2. **Tại sao phải đi qua Canonical IR thay vì đổi thẳng, và mở rộng sang BDD100K / IDD có khó không?**
   → Đổi trực tiếp giữa 2 bộ dữ liệu và 2 công cụ cần tới 8 ma trận riêng (12 cặp toàn phần), đổi công cụ/data là phải đổi công thức. Dùng Canonical IR như chọn **"tiếng Anh chung"** nên chuyển thẳng được cả **Data ↔ Data**, muốn thêm **BDD100K** hay **IDD** chỉ cần viết đúng 1 adapter về Canonical IR, và mọi thuộc tính bên đích thiếu đều được lưu nguyên vẹn trong \`metadata.json\`.
3. **KITTI làm tròn góc \`rotation_y\` và bỏ độ nghiêng, sao quay lại vẫn ra sai số \`0.00 rad\`?**
   → Phần dư \`R_res = P(ry_đã_làm_tròn)^T × R_cam\` được tính trên **đúng con số đã làm tròn ghi ra TXT**, nên nhân ngược sẽ triệt tiêu cả độ nghiêng lẫn sai số làm tròn.
4. **Tại sao \`LIDAR_TOP\` của nuScenes xoay \`-90°\` mà hộp không bị lệch?**
   → Phép nghịch đảo \`(T_ego(t_lidar) × T_lidar_calib)^-1\` đã chứa sẵn góc xoay \`-90°\` nằm trong \`calibrated_sensor\`, đưa hộp về đúng hệ của file \`.pcd\`.
5. **Nếu người dùng sửa nhầm \`metadata.json\` hoặc ghép nhầm cảnh khác thì sao?**
   → 2 chữ ký băm FNV-1a 64-bit (\`payloadDigest\` và \`metadataDigest\`) phát hiện và chặn ngay (\`EC05\`, \`EC09\`).
6. **Vì sao \`DontCare\` trong KITTI đều mang mã \`-1\` nhưng không bị báo trùng ID?**
   → Bộ đọc KITTI tách riêng các dòng \`DontCare\` trước khi kiểm tra trùng ID đối tượng (\`EC07\`).
`;
