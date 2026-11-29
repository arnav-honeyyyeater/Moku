const maxPixels = 24_000_000;
export const avatarSize = 512;

function jpegSize(bytes: DataView) {
  let offset = 2;
  while (offset + 4 < bytes.byteLength && bytes.getUint8(offset) === 0xff) {
    while (offset < bytes.byteLength && bytes.getUint8(offset) === 0xff) offset++;
    if (offset + 3 > bytes.byteLength) break;
    const marker = bytes.getUint8(offset++);
    if (marker === 0xda || marker === 0xd9) break;
    const length = bytes.getUint16(offset);
    if (length < 2 || offset + length > bytes.byteLength) break;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 8) {
      return [bytes.getUint16(offset + 5), bytes.getUint16(offset + 3)];
    }
    offset += length;
  }
}

export function safePhotoDimensions(buffer: ArrayBuffer) {
  const bytes = new DataView(buffer);
  if (bytes.byteLength < 26) return false;
  let dimensions: number[] | undefined;
  if (bytes.getUint16(0) === 0xffd8) {
    dimensions = jpegSize(bytes);
  } else if (bytes.getUint32(0) === 0x89504e47 && bytes.getUint32(4) === 0x0d0a1a0a && bytes.getUint32(12) === 0x49484452) {
    dimensions = [bytes.getUint32(16), bytes.getUint32(20)];
  } else if (bytes.byteLength >= 30 && bytes.getUint32(0) === 0x52494646 && bytes.getUint32(8) === 0x57454250) {
    const variant = bytes.getUint32(12);
    if (variant === 0x56503858 && (bytes.getUint8(20) & 0x02) === 0) {
      const dimension = (offset: number) => 1 + bytes.getUint16(offset, true) + (bytes.getUint8(offset + 2) << 16);
      dimensions = [dimension(24), dimension(27)];
    } else if (variant === 0x5650384c && bytes.getUint8(20) === 0x2f) {
      const packed = bytes.getUint32(21, true);
      dimensions = [(packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1];
    } else if (variant === 0x56503820 && bytes.getUint16(23) === 0x9d01 && bytes.getUint8(25) === 0x2a) {
      dimensions = [bytes.getUint16(26, true) & 0x3fff, bytes.getUint16(28, true) & 0x3fff];
    }
  }
  if (!dimensions) return false;
  const [width, height] = dimensions;
  return width > 0 && height > 0 && width * height <= maxPixels && Math.max(width, height) <= 12_000;
}

export function cropGeometry(width: number, height: number, turns: number, zoom: number) {
  const [rotatedWidth, rotatedHeight] = turns % 2 ? [height, width] : [width, height];
  const scale = avatarSize * zoom / Math.min(rotatedWidth, rotatedHeight);
  return {
    width: width * scale,
    height: height * scale,
    maxX: Math.max(0, (rotatedWidth * scale - avatarSize) / 2),
    maxY: Math.max(0, (rotatedHeight * scale - avatarSize) / 2),
  };
}
