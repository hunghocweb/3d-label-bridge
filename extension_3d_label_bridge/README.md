# N1-03B Cuboid Injector (Chrome / Edge Extension)

Extension mở dưới dạng **Side Panel ngay bên cạnh tab CVAT 3D / 3D-BAT**, cho phép chuyển đổi và nạp trực tiếp **toàn bộ 100% frame của scene** (.PCD + 6 camera + nhãn 3D) mà không cần tạo Task thủ công.

## Cài đặt nhanh
1. Mở Chrome hoặc Microsoft Edge và vào `chrome://extensions` (hoặc `edge://extensions`).
2. Bật **Developer mode (Chế độ nhà phát triển)** ở góc trên bên phải.
3. Bấm **Load unpacked** và chọn thư mục vừa giải nén từ `n1-03b-extension.zip` (hoặc bấm **Reload ↻** nếu cập nhật bản mới).

## Cách sử dụng
1. Mở tab **CVAT 3D** (`https://app.cvat.ai` hoặc `http://localhost:8080`) hoặc **3D-BAT** (`http://localhost:3001`), sau đó bấm biểu tượng Extension để mở Side Panel ngay bên phải (không nhảy sang tab mới).
2. Extension **tự động lấy link tab CVAT/3D-BAT đang mở** và tự cập nhật dữ liệu mới nhất từ tab Web N1-03B — hoặc bạn bấm **"Chọn tệp .JSON / .ZIP"** trực tiếp ngay trong Side Panel (hỗ trợ cả nuScenes ZIP64 >4GB).
3. Nhấn **Nạp trực tiếp vào trang web** — Extension tự tạo Task 3D, đẩy đủ toàn bộ frame + hộp 3D và mở thẳng giao diện làm việc không cần bấm F5.
