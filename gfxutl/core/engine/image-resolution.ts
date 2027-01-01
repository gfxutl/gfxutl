export function fitImageSize(width: number, height: number, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(1, width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Read image headers so preview resizing does not require a full-sized intermediate bitmap. */
export async function rasterImageSize(blob: Blob): Promise<{ width: number; height: number } | undefined> {
  const bytes = new Uint8Array(await blob.slice(0, 256 * 1024).arrayBuffer());
  const data = new DataView(bytes.buffer);
  const ascii = (offset: number, length: number) => String.fromCharCode(...bytes.subarray(offset, offset + length));
  if (bytes.length >= 24 && data.getUint32(0) === 0x89504e47 && ascii(12, 4) === "IHDR")
    return { width: data.getUint32(16), height: data.getUint32(20) };
  if (bytes.length >= 30 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") {
    const kind = ascii(12, 4);
    if (kind === "VP8X")
      return {
        width: 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16),
        height: 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16),
      };
    if (kind === "VP8 ") return { width: data.getUint16(26, true) & 0x3fff, height: data.getUint16(28, true) & 0x3fff };
    if (kind === "VP8L" && bytes[20] === 0x2f)
      return {
        width: 1 + ((bytes[21] | (bytes[22] << 8)) & 0x3fff),
        height: 1 + (((bytes[22] >> 6) | (bytes[23] << 2) | (bytes[24] << 10)) & 0x3fff),
      };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let swapAxes = false;
    for (let offset = 2; offset + 9 < bytes.length;) {
      if (bytes[offset++] !== 0xff) break;
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) break;
      const length = data.getUint16(offset);
      if (length < 2) break;
      if (marker === 0xe1 && offset + length <= bytes.length && length >= 16 && ascii(offset + 2, 6) === "Exif\0\0") {
        const tiff = offset + 8;
        const little = ascii(tiff, 2) === "II";
        const directory = tiff + data.getUint32(tiff + 4, little);
        if (directory + 2 <= offset + length) {
          const count = data.getUint16(directory, little);
          for (let index = 0; index < count; index++) {
            const entry = directory + 2 + index * 12;
            if (entry + 12 > offset + length) break;
            if (
              data.getUint16(entry, little) === 0x112 &&
              data.getUint16(entry + 2, little) === 3 &&
              data.getUint32(entry + 4, little) === 1
            ) {
              const orientation = data.getUint16(entry + 8, little);
              swapAxes = orientation >= 5 && orientation <= 8;
            }
          }
        }
      }
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker))
        return swapAxes
          ? { width: data.getUint16(offset + 3), height: data.getUint16(offset + 5) }
          : { height: data.getUint16(offset + 3), width: data.getUint16(offset + 5) };
      offset += length;
    }
  }
  return undefined;
}

export async function decodeRasterImage(source: Blob, maxSide: number) {
  const size = await rasterImageSize(source);
  if (size && size.width > 0 && size.height > 0) {
    const fitted = fitImageSize(size.width, size.height, maxSide);
    return {
      bitmap: await createImageBitmap(source, {
        imageOrientation: "from-image",
        resizeWidth: fitted.width,
        resizeHeight: fitted.height,
        resizeQuality: "high",
      }),
      width: size.width,
      height: size.height,
    };
  }
  const decoded = await createImageBitmap(source, { imageOrientation: "from-image" });
  const fitted = fitImageSize(decoded.width, decoded.height, maxSide);
  if (fitted.width === decoded.width && fitted.height === decoded.height)
    return { bitmap: decoded, width: decoded.width, height: decoded.height };
  try {
    return {
      bitmap: await createImageBitmap(decoded, {
        resizeWidth: fitted.width,
        resizeHeight: fitted.height,
        resizeQuality: "high",
      }),
      width: decoded.width,
      height: decoded.height,
    };
  } finally {
    decoded.close();
  }
}
