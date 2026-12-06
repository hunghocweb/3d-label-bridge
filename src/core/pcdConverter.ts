/**
 * Converts nuScenes LIDAR_TOP binary point cloud (.pcd.bin: float32[N][5] = x, y, z, intensity, ring_index)
 * or KITTI Velodyne binary (.bin: float32[N][4] = x, y, z, intensity)
 * into PCD v0.7 (FIELDS x y z intensity):
 * - 'binary': native for CVAT 3D
 * - 'ascii': required by 3D-BAT (walzimmer/3d-bat)
 */
export function convertPcdBinToPcd(
  binBytes: Uint8Array,
  format: 'binary' | 'ascii' = 'binary',
  pointStride?: 4 | 5
): Uint8Array {
  const totalFloats = Math.floor(binBytes.byteLength / 4);
  if (totalFloats === 0) {
    throw new Error('Tệp .pcd.bin rỗng.');
  }
  if (pointStride && binBytes.byteLength % (pointStride * 4) !== 0) {
    throw new Error('Kích thước tệp LiDAR không khớp với số trường float32 trên mỗi điểm.');
  }

  // nuScenes LIDAR_TOP stores 5 float32 values per point [x, y, z, intensity, ring_index]
  // Fallback to 4 float32 values per point [x, y, z, intensity] if divisible by 16 but not 20
  const stride = pointStride ?? (binBytes.byteLength % 20 === 0 ? 5 : binBytes.byteLength % 16 === 0 ? 4 : 5);
  const rawCount = Math.floor(totalFloats / stride);

  const inView = new DataView(binBytes.buffer, binBytes.byteOffset, binBytes.byteLength);

  // Filter valid finite points in one pass into packed [x, y, z, intensity] float32 buffer
  const packedPoints = new Float32Array(rawCount * 4);
  let validCount = 0;

  for (let i = 0; i < rawCount; i++) {
    const byteBase = i * stride * 4;
    const x = inView.getFloat32(byteBase, true);
    const y = inView.getFloat32(byteBase + 4, true);
    const z = inView.getFloat32(byteBase + 8, true);
    const intensity = inView.getFloat32(byteBase + 12, true);

    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      continue;
    }

    const outBase = validCount * 4;
    packedPoints[outBase] = x;
    packedPoints[outBase + 1] = y;
    packedPoints[outBase + 2] = z;
    packedPoints[outBase + 3] = Number.isFinite(intensity) ? intensity : 0;
    validCount++;
  }

  const headerText =
    `# .PCD v0.7 - Point Cloud Data file format\n` +
    `VERSION 0.7\n` +
    `FIELDS x y z intensity\n` +
    `SIZE 4 4 4 4\n` +
    `TYPE F F F F\n` +
    `COUNT 1 1 1 1\n` +
    `WIDTH ${validCount}\n` +
    `HEIGHT 1\n` +
    `VIEWPOINT 0 0 0 1 0 0 0\n` +
    `POINTS ${validCount}\n` +
    `DATA ${format}\n`;

  const encoder = new TextEncoder();
  const headerBytes = encoder.encode(headerText);

  if (format === 'ascii') {
    const lines: string[] = [];
    for (let i = 0; i < validCount; i++) {
      const base = i * 4;
      lines.push(
        `${packedPoints[base].toFixed(6)} ${packedPoints[base + 1].toFixed(6)} ${packedPoints[base + 2].toFixed(6)} ${packedPoints[base + 3].toFixed(3)}`
      );
    }
    const bodyBytes = encoder.encode(lines.join('\n') + (validCount > 0 ? '\n' : ''));
    const outBytes = new Uint8Array(headerBytes.byteLength + bodyBytes.byteLength);
    outBytes.set(headerBytes, 0);
    outBytes.set(bodyBytes, headerBytes.byteLength);
    return outBytes;
  }

  const bodyByteLength = validCount * 16;
  const outBytes = new Uint8Array(headerBytes.byteLength + bodyByteLength);
  outBytes.set(headerBytes, 0);

  const packedBytes = new Uint8Array(packedPoints.buffer, 0, bodyByteLength);
  outBytes.set(packedBytes, headerBytes.byteLength);

  return outBytes;
}
