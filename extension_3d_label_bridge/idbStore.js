// IndexedDB storage helper for large converted cuboid bundles & pointcloud ZIPs in MV3 Extension

const DB_NAME = 'n1_03b_extension_store';
const DB_VERSION = 1;
const STORE_NAME = 'payloads';
const LATEST_KEY = 'latest_converted_bundle';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Không thể mở IndexedDB của Extension.'));
  });
}

export async function saveLatestBundle(bundle) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(bundle, LATEST_KEY);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Lỗi lưu dữ liệu vào Extension IndexedDB.'));
    };
  });
}

export async function loadLatestBundle() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(LATEST_KEY);
    req.onsuccess = () => {
      db.close();
      resolve(req.result || null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('Lỗi đọc dữ liệu từ Extension IndexedDB.'));
    };
  });
}

export async function clearLatestBundle() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.delete(LATEST_KEY);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Lỗi xóa dữ liệu Extension.'));
    };
  });
}
