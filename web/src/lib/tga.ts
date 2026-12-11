/**
 * Decode a TGA image (uncompressed or RLE; 8-bit grey, 24-bit or 32-bit
 * true color) into ImageData. Browsers can't show TGA, but game projects
 * are full of them.
 */
export function decodeTga(buf: ArrayBuffer): ImageData {
  const d = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const idLength = d.getUint8(0);
  const colorMapType = d.getUint8(1);
  const imageType = d.getUint8(2);
  const width = d.getUint16(12, true);
  const height = d.getUint16(14, true);
  const bpp = d.getUint8(16);
  const descriptor = d.getUint8(17);
  if (colorMapType !== 0) throw new Error("color-mapped TGA is not supported");
  const rle = imageType === 10 || imageType === 11;
  const grey = imageType === 3 || imageType === 11;
  if (![2, 3, 10, 11].includes(imageType)) throw new Error(`TGA image type ${imageType} is not supported`);
  const pxBytes = bpp / 8;
  if (![1, 3, 4].includes(pxBytes)) throw new Error(`TGA with ${bpp} bits per pixel is not supported`);
  const out = new ImageData(width, height);
  const total = width * height;
  let p = 18 + idLength;
  const topOrigin = (descriptor & 0x20) !== 0;

  const put = (i: number) => {
    const x = i % width;
    const row = Math.floor(i / width);
    const y = topOrigin ? row : height - 1 - row;
    const o = (y * width + x) * 4;
    if (grey) {
      out.data[o] = out.data[o + 1] = out.data[o + 2] = bytes[p]!;
      out.data[o + 3] = 255;
    } else {
      out.data[o] = bytes[p + 2]!;
      out.data[o + 1] = bytes[p + 1]!;
      out.data[o + 2] = bytes[p]!;
      out.data[o + 3] = pxBytes === 4 ? bytes[p + 3]! : 255;
    }
  };

  let i = 0;
  if (!rle) {
    for (; i < total; i++, p += pxBytes) put(i);
  } else {
    while (i < total) {
      const header = bytes[p++]!;
      const count = (header & 0x7f) + 1;
      if (header & 0x80) {
        for (let k = 0; k < count && i < total; k++) put(i++);
        p += pxBytes;
      } else {
        for (let k = 0; k < count && i < total; k++, p += pxBytes) put(i++);
      }
    }
  }
  return out;
}

/** Load any image the UI can show (including TGA) into a canvas-ready bitmap. */
export async function loadImage(url: string): Promise<ImageBitmap> {
  const res = await fetch(url, { headers: userHeader() });
  if (!res.ok) throw new Error(`could not load image (${res.status})`);
  if (/\.tga(&|$)/i.test(decodeURIComponent(url))) {
    return createImageBitmap(decodeTga(await res.arrayBuffer()));
  }
  return createImageBitmap(await res.blob());
}

function userHeader(): Record<string, string> {
  const u = localStorage.getItem("lorescope.user");
  return u ? { "x-lorescope-user": u } : {};
}
