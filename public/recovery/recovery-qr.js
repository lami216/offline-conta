// Local transport only. The caller still has to authenticate the request or response.
(() => {
  'use strict';
  const valid = text => typeof text === 'string' && /^[\x20-\x7e]{1,2953}$/.test(text);
  function render(text) {
    if (!valid(text)) throw new Error('INVALID_QR_TEXT');
    const mode = /^[0-9A-Z $%*+\-./:]+$/.test(text) ? 'Alphanumeric' : 'Byte';
    const code = window.qrcode(0, text.length > 2331 ? 'L' : 'M');
    code.addData(text, mode);
    code.make();
    const canvas = document.createElement('canvas');
    const n = code.getModuleCount(), margin = 4, cell = 8;
    canvas.width = canvas.height = (n + margin * 2) * cell;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (code.isDark(y, x)) ctx.fillRect((x + margin) * cell, (y + margin) * cell, cell, cell);
    }
    return canvas;
  }

  async function read(file) {
    if (!(file instanceof Blob) || file.size < 12 || file.size > 12 * 1024 * 1024) throw new Error('INVALID_IMAGE');
    const head = new DataView(await file.slice(0, 12).arrayBuffer());
    const png = head.getUint32(0) === 0x89504e47 && head.getUint32(4) === 0x0d0a1a0a;
    const jpeg = head.getUint16(0) === 0xffd8 && head.getUint8(2) === 0xff;
    const webp = head.getUint32(0) === 0x52494646 && head.getUint32(8) === 0x57454250;
    if (!png && !jpeg && !webp) throw new Error('INVALID_IMAGE');
    const url = URL.createObjectURL(file.slice(0, file.size, png ? 'image/png' : jpeg ? 'image/jpeg' : 'image/webp'));
    const image = new Image();
    try {
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error('INVALID_IMAGE'));
        image.src = url;
      });
      const w = image.naturalWidth, h = image.naturalHeight;
      const longest = Math.max(w, h);
      if (Math.min(w, h) < 21 || longest > 16384 || w * h > 64e6) throw new Error('INVALID_IMAGE');
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', {willReadFrequently:true});
      // Try a phone photo at screen resolution before attempting a small code in a large picture.
      for (const limit of [1440, 2304]) {
        const ratio = Math.min(1, limit / longest);
        canvas.width = Math.round(w * ratio);
        canvas.height = Math.round(h * ratio);
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = window.jsQR(pixels.data, pixels.width, pixels.height, {inversionAttempts:'dontInvert'});
        if (decoded && valid(decoded.data)) return decoded.data;
        if (ratio === 1) break;
      }
      throw new Error('QR_NOT_FOUND');
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  window.AlkarnaQR = Object.freeze({render, read});
})();
