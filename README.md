<div align="center">

# 3D Label Bridge

### Kết nối dữ liệu gán nhãn 3D — chuyển đổi rõ ràng, kiểm chứng trực quan.

**nuScenes · KITTI Tracking · CVAT 3D · 3D-BAT**

</div>

3D Label Bridge là ứng dụng web hỗ trợ chuyển đổi nhãn **3D cuboid** giữa các bộ dữ liệu tự lái và công cụ gán nhãn. Thay vì chép trực tiếp các giá trị vốn dùng quy ước khác nhau, ứng dụng chuẩn hóa dữ liệu qua **Canonical IR**, giúp xử lý nhất quán hệ tọa độ, kích thước, hướng xoay và định danh đối tượng.

<p align="center">
  <img src="./src/docs/readme-overview.svg" alt="Sơ đồ luồng chuyển đổi và kiểm chứng của 3D Label Bridge" width="100%">
</p>

| Chuyển đổi linh hoạt | Bảo toàn thông tin | Kiểm chứng trực quan |
| --- | --- | --- |
| Kết nối nuScenes, KITTI Tracking, CVAT 3D (Datumaro) và 3D-BAT (OpenLABEL). | Ghi nhận dữ liệu đích không biểu diễn được vào metadata để hỗ trợ khôi phục khi chuyển đổi ngược. | Xem scene 3D, phép chiếu camera, thông số ma trận và báo cáo round-trip. |

Ứng dụng đi kèm **browser extension** giúp nạp scene vào CVAT 3D hoặc 3D-BAT ngay từ side panel của Chrome/Edge.

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Run the app:
   `npm run dev`

## Dataset

Project data is hosted separately on [Google Drive](https://drive.google.com/drive/folders/1aGDOEWqi4F4s15XzKcOynvxFofaynpgL?usp=sharing).
The `data/` directory is ignored by Git and is not included when pushing this repository.

## Browser extension (Chrome / Edge)

1. Download [`extension_3d_label_bridge.zip`](./extension_3d_label_bridge.zip) and extract it.
2. Open `chrome://extensions` in Chrome or `edge://extensions` in Microsoft Edge.
3. Turn on **Developer mode**, select **Load unpacked**, and choose the extracted folder containing `manifest.json`.
4. Open a CVAT 3D or 3D-BAT tab, then select the extension icon to open its side panel.

After replacing the extension files with a newer version, select **Reload** on the extensions page.
