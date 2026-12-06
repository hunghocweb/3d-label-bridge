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
