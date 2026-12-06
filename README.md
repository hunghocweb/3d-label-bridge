<div align="center">

# 3D Label Bridge

### Kết nối dữ liệu gán nhãn 3D — chuyển đổi rõ ràng, kiểm chứng trực quan.

**nuScenes · KITTI Tracking · CVAT 3D · 3D-BAT**

</div>

3D Label Bridge là ứng dụng web hỗ trợ chuyển đổi nhãn **hộp 3D** giữa các bộ dữ liệu xe tự hành và công cụ gán nhãn. Thay vì chép trực tiếp các giá trị vốn theo những quy ước khác nhau, ứng dụng chuẩn hóa dữ liệu qua **Biểu diễn trung gian chuẩn (Canonical IR)** để thống nhất hệ tọa độ, kích thước, hướng xoay và định danh đối tượng.

<p align="center">
  <img src="./src/docs/readme-overview.svg" alt="Sơ đồ quy trình chuyển đổi và kiểm chứng của 3D Label Bridge" width="100%">
</p>

| Kết nối linh hoạt | Lưu giữ thông tin | Kiểm chứng trực quan |
| --- | --- | --- |
| Kết nối nuScenes, KITTI Tracking, CVAT 3D (Datumaro) và 3D-BAT (OpenLABEL). | Lưu các trường mà định dạng đích không hỗ trợ vào siêu dữ liệu để hỗ trợ khôi phục khi chuyển đổi ngược. | Xem cảnh 3D, phép chiếu camera, ma trận và báo cáo chuyển đổi khứ hồi. |

Ứng dụng đi kèm **tiện ích mở rộng trình duyệt** giúp nạp cảnh vào CVAT 3D hoặc 3D-BAT ngay từ bảng điều khiển bên của Chrome/Edge.

## Chạy ứng dụng trên máy

**Yêu cầu:** Node.js


1. Cài đặt các gói phụ thuộc:
   `npm install`
2. Khởi chạy ứng dụng:
   `npm run dev`

## Dữ liệu

Dữ liệu dự án được lưu riêng trên [Google Drive](https://drive.google.com/drive/folders/1aGDOEWqi4F4s15XzKcOynvxFofaynpgL?usp=sharing).
Git bỏ qua thư mục `data/`, nên thư mục này không được đưa lên GitHub khi đẩy mã nguồn.

## Tiện ích mở rộng trình duyệt (Chrome / Edge)

1. Tải [`extension_3d_label_bridge.zip`](./extension_3d_label_bridge.zip) rồi giải nén.
2. Mở `chrome://extensions` trên Chrome hoặc `edge://extensions` trên Microsoft Edge.
3. Bật **Chế độ nhà phát triển**, chọn **Tải tiện ích đã giải nén**, rồi chọn thư mục vừa giải nén có chứa `manifest.json`.
4. Mở một thẻ CVAT 3D hoặc 3D-BAT, sau đó nhấn biểu tượng tiện ích để mở bảng điều khiển bên.

Sau khi thay các tệp tiện ích bằng phiên bản mới, nhấn **Tải lại** trên trang quản lý tiện ích.
