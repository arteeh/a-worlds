(function (root) {
  'use strict';

  function decodeTga(inputBytes) {
    const u8 = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
    if (u8.byteLength < 18) {
      throw new Error('TGA file is too small.');
    }

    const idLength = u8[0];
    const colorMapType = u8[1];
    const imageType = u8[2];
    const colorMapFirst = u8[3] | (u8[4] << 8);
    const colorMapLen = u8[5] | (u8[6] << 8);
    const colorMapDepth = u8[7];
    const width = u8[12] | (u8[13] << 8);
    const height = u8[14] | (u8[15] << 8);
    const pixelDepth = u8[16];
    const descriptor = u8[17];

    if (width <= 0 || height <= 0 || width > 16384 || height > 16384) {
      throw new Error('Invalid TGA dimensions: ' + width + 'x' + height);
    }

    const originTop = (descriptor & 0x20) !== 0;
    const originRight = (descriptor & 0x10) !== 0;

    let offset = 18 + idLength;
    let colorMap = null;
    if (colorMapType === 1 && colorMapLen > 0) {
      const cmapBpp = Math.ceil(colorMapDepth / 8);
      colorMap = u8.subarray(offset, offset + colorMapLen * cmapBpp);
      offset += colorMapLen * cmapBpp;
    }

    const isRle = imageType === 9 || imageType === 10 || imageType === 11;
    const baseType = isRle ? imageType - 8 : imageType;
    if (baseType !== 1 && baseType !== 2 && baseType !== 3) {
      throw new Error('Unsupported TGA imageType: ' + imageType);
    }

    const bpp = Math.ceil(pixelDepth / 8);
    const pixelCount = width * height;
    const rawPixels = isRle ? new Uint8Array(pixelCount * bpp) : null;

    if (isRle) {
      let dst = 0;
      const totalBytes = pixelCount * bpp;
      while (dst < totalBytes && offset < u8.length) {
        const hdr = u8[offset++];
        const count = (hdr & 0x7f) + 1;
        if (hdr & 0x80) {
          for (let c = 0; c < count && dst < totalBytes; c++) {
            for (let b = 0; b < bpp; b++) {
              rawPixels[dst++] = u8[offset + b] || 0;
            }
          }
          offset += bpp;
        } else {
          const byteLen = count * bpp;
          const copyLen = Math.min(byteLen, totalBytes - dst, u8.length - offset);
          rawPixels.set(u8.subarray(offset, offset + copyLen), dst);
          dst += copyLen;
          offset += byteLen;
        }
      }
    }

    const src = isRle ? rawPixels : u8;
    const srcStart = isRle ? 0 : offset;
    const rgba = new Uint8ClampedArray(pixelCount * 4);
    const cmapBpp = Math.ceil(colorMapDepth / 8);
    let hasAlpha = false;

    function writeColor(dstIdx, srcBuf, p, depth) {
      if (depth === 32) {
        const a = srcBuf[p + 3];
        rgba[dstIdx] = srcBuf[p + 2];
        rgba[dstIdx + 1] = srcBuf[p + 1];
        rgba[dstIdx + 2] = srcBuf[p];
        rgba[dstIdx + 3] = a;
        if (a < 250) hasAlpha = true;
      } else if (depth === 24) {
        rgba[dstIdx] = srcBuf[p + 2];
        rgba[dstIdx + 1] = srcBuf[p + 1];
        rgba[dstIdx + 2] = srcBuf[p];
        rgba[dstIdx + 3] = 255;
      } else if (depth === 16) {
        const v = srcBuf[p] | (srcBuf[p + 1] << 8);
        rgba[dstIdx] = (((v >> 10) & 0x1f) * 255) / 31;
        rgba[dstIdx + 1] = (((v >> 5) & 0x1f) * 255) / 31;
        rgba[dstIdx + 2] = ((v & 0x1f) * 255) / 31;
        const a = v & 0x8000 ? 255 : 255;
        rgba[dstIdx + 3] = a;
      } else {
        const g = srcBuf[p];
        rgba[dstIdx] = g;
        rgba[dstIdx + 1] = g;
        rgba[dstIdx + 2] = g;
        rgba[dstIdx + 3] = 255;
      }
    }

    for (let y = 0; y < height; y++) {
      const dstY = originTop ? y : height - 1 - y;
      for (let x = 0; x < width; x++) {
        const dstX = originRight ? width - 1 - x : x;
        const dstIdx = (dstY * width + dstX) * 4;
        const p = srcStart + (y * width + x) * bpp;

        if (baseType === 1 && colorMap) {
          const ci = (src[p] - colorMapFirst) * cmapBpp;
          writeColor(dstIdx, colorMap, Math.max(0, ci), colorMapDepth);
        } else if (baseType === 3) {
          const g = src[p];
          const a = pixelDepth === 16 ? src[p + 1] : 255;
          rgba[dstIdx] = g;
          rgba[dstIdx + 1] = g;
          rgba[dstIdx + 2] = g;
          rgba[dstIdx + 3] = a;
          if (a < 250) hasAlpha = true;
        } else {
          writeColor(dstIdx, src, p, pixelDepth);
        }
      }
    }

    return { width, height, rgba, hasAlpha };
  }

  function computeTargetSize(w, h, maxDim) {
    const cap = maxDim && maxDim > 0 ? maxDim : 1024;
    if (w <= cap && h <= cap) return { width: w, height: h };
    const scale = cap / Math.max(w, h);
    return {
      width: Math.max(1, Math.round(w * scale)),
      height: Math.max(1, Math.round(h * scale))
    };
  }

  function mimeFromExt(ext) {
    if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
    if (ext === '.webp') return 'image/webp';
    return 'image/png';
  }

  function decodeBlobImageElement(blob) {
    return new Promise(function (resolve, reject) {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('Failed to decode image texture.'));
      };
      img.src = url;
    });
  }

  function inspectCanvasAlpha(ctx, width, height) {
    const data = ctx.getImageData(0, 0, width, height).data;
    const step = Math.max(4, Math.floor(data.length / 65536) * 4);
    for (let i = 3; i < data.length; i += step) {
      if (data[i] < 248) return true;
    }
    return false;
  }

  async function decodeToCanvas(texAsset, maxDim) {
    const ext = (texAsset.ext || '').toLowerCase();

    if (ext === '.tga') {
      const decoded = decodeTga(texAsset.bytes);
      const srcCanvas = document.createElement('canvas');
      srcCanvas.width = decoded.width;
      srcCanvas.height = decoded.height;
      const srcCtx = srcCanvas.getContext('2d');
      srcCtx.putImageData(new ImageData(decoded.rgba, decoded.width, decoded.height), 0, 0);

      const target = computeTargetSize(decoded.width, decoded.height, maxDim);
      if (target.width === decoded.width && target.height === decoded.height) {
        return {
          canvas: srcCanvas,
          width: target.width,
          height: target.height,
          origWidth: decoded.width,
          origHeight: decoded.height,
          hasAlpha: decoded.hasAlpha
        };
      }
      const dstCanvas = document.createElement('canvas');
      dstCanvas.width = target.width;
      dstCanvas.height = target.height;
      const dstCtx = dstCanvas.getContext('2d');
      dstCtx.imageSmoothingEnabled = true;
      dstCtx.imageSmoothingQuality = 'high';
      dstCtx.drawImage(srcCanvas, 0, 0, target.width, target.height);
      srcCanvas.width = 1;
      srcCanvas.height = 1;
      return {
        canvas: dstCanvas,
        width: target.width,
        height: target.height,
        origWidth: decoded.width,
        origHeight: decoded.height,
        hasAlpha: decoded.hasAlpha
      };
    }

    const mime = mimeFromExt(ext);
    const blob = new Blob([texAsset.bytes], { type: mime });
    let bitmap = null;
    let imgEl = null;
    let origWidth = 0;
    let origHeight = 0;

    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(blob);
        origWidth = bitmap.width;
        origHeight = bitmap.height;
      } catch (_err) {
        bitmap = null;
      }
    }
    if (!bitmap) {
      imgEl = await decodeBlobImageElement(blob);
      origWidth = imgEl.naturalWidth || imgEl.width;
      origHeight = imgEl.naturalHeight || imgEl.height;
    }

    const target = computeTargetSize(origWidth, origHeight, maxDim);
    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (bitmap) {
      ctx.drawImage(bitmap, 0, 0, target.width, target.height);
      bitmap.close();
    } else {
      ctx.drawImage(imgEl, 0, 0, target.width, target.height);
    }

    const hasAlpha = ext === '.jpg' || ext === '.jpeg' ? false : inspectCanvasAlpha(ctx, target.width, target.height);

    return {
      canvas,
      width: target.width,
      height: target.height,
      origWidth,
      origHeight,
      hasAlpha
    };
  }

  function canvasToBytes(canvas, mimeType, quality) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(
        function (blob) {
          if (!blob) {
            reject(new Error('Canvas encoding returned null for ' + mimeType));
            return;
          }
          blob.arrayBuffer().then(function (buf) {
            resolve(new Uint8Array(buf));
          }, reject);
        },
        mimeType,
        quality
      );
    });
  }

  async function encodeCanvasForRole(canvas, role, formatPref, hasAlpha) {
    let mime;
    let quality;

    if (formatPref === 'webp') {
      mime = 'image/webp';
      quality = role === 'normal' || role === 'metallicRoughness' ? 0.95 : 0.88;
    } else if (formatPref === 'png') {
      mime = 'image/png';
    } else {
      if (hasAlpha) {
        mime = 'image/png';
      } else if (role === 'normal' || role === 'metallicRoughness') {
        mime = 'image/jpeg';
        quality = 0.93;
      } else {
        mime = 'image/jpeg';
        quality = 0.88;
      }
    }

    const bytes = await canvasToBytes(canvas, mime, quality);
    return { bytes, mimeType: mime, width: canvas.width, height: canvas.height };
  }

  function createTextureEncoder(options) {
    const maxDim = (options && options.maxTextureSize) || 1024;
    const formatPref = (options && options.textureFormat) || 'auto';
    const encodedCache = new Map();
    const images = [];
    let usesWebp = false;

    async function registerEncoded(cacheKey, encoded) {
      const idx = images.length;
      if (encoded.mimeType === 'image/webp') usesWebp = true;
      images.push({
        bytes: encoded.bytes,
        mimeType: encoded.mimeType,
        width: encoded.width,
        height: encoded.height
      });
      encodedCache.set(cacheKey, idx);
      return idx;
    }

    async function encodeStandardTexture(texAsset, role, forceAlpha) {
      if (!texAsset) return null;
      const key = texAsset.guid + '|' + role + '|' + (forceAlpha ? 'a' : 'o') + '|' + maxDim + '|' + formatPref;
      if (encodedCache.has(key)) return encodedCache.get(key);

      const decoded = await decodeToCanvas(texAsset, maxDim);
      const needsAlpha = Boolean(forceAlpha && decoded.hasAlpha);
      const encoded = await encodeCanvasForRole(decoded.canvas, role, formatPref, needsAlpha);
      decoded.canvas.width = 1;
      decoded.canvas.height = 1;
      return registerEncoded(key, encoded);
    }

    async function encodeUnityMetallicSmoothness(texAsset, glossScale, metallicScale) {
      if (!texAsset) return null;
      const gScale = Number.isFinite(glossScale) ? Math.max(0, Math.min(1, glossScale)) : 1;
      const mScale = Number.isFinite(metallicScale) ? Math.max(0, Math.min(1, metallicScale)) : 1;
      const key =
        texAsset.guid + '|mr|' + gScale.toFixed(2) + '|' + mScale.toFixed(2) + '|' + maxDim + '|' + formatPref;
      if (encodedCache.has(key)) return encodedCache.get(key);

      const decoded = await decodeToCanvas(texAsset, maxDim);
      const ctx = decoded.canvas.getContext('2d');
      const imgData = ctx.getImageData(0, 0, decoded.width, decoded.height);
      const d = imgData.data;

      for (let i = 0; i < d.length; i += 4) {
        const metallic = Math.round((d[i] / 255) * mScale * 255);
        const smoothness = (d[i + 3] / 255) * gScale;
        const roughness = Math.max(0, Math.min(255, Math.round((1 - smoothness) * 255)));
        d[i] = 255;
        d[i + 1] = roughness;
        d[i + 2] = metallic;
        d[i + 3] = 255;
      }
      ctx.putImageData(imgData, 0, 0);

      const encoded = await encodeCanvasForRole(
        decoded.canvas,
        'metallicRoughness',
        formatPref === 'webp' ? 'webp' : 'png',
        false
      );
      decoded.canvas.width = 1;
      decoded.canvas.height = 1;
      return registerEncoded(key, encoded);
    }

    async function encodeEmbeddedThreeTexture(threeTex, role, forceAlpha) {
      if (!threeTex || !threeTex.image) return null;
      const img = threeTex.image;
      const w = img.naturalWidth || img.width || 0;
      const h = img.naturalHeight || img.height || 0;
      if (w <= 2 && h <= 2) return null;

      const key = 'three|' + (threeTex.uuid || '') + '|' + role + '|' + maxDim + '|' + formatPref;
      if (encodedCache.has(key)) return encodedCache.get(key);

      const target = computeTargetSize(w, h, maxDim);
      const canvas = document.createElement('canvas');
      canvas.width = target.width;
      canvas.height = target.height;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, target.width, target.height);

      const hasAlpha = forceAlpha ? inspectCanvasAlpha(ctx, target.width, target.height) : false;
      const encoded = await encodeCanvasForRole(canvas, role, formatPref, hasAlpha);
      canvas.width = 1;
      canvas.height = 1;
      return registerEncoded(key, encoded);
    }

    return {
      encodeStandardTexture,
      encodeUnityMetallicSmoothness,
      encodeEmbeddedThreeTexture,
      getImages: function () {
        return images;
      },
      usesWebp: function () {
        return usesWebp;
      }
    };
  }

  root.AWVrmTextures = {
    decodeTga,
    decodeToCanvas,
    createTextureEncoder
  };
})(window);
