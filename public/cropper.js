/**
 * Lightweight Canvas Image Workbench
 * Supports interactive drag-to-crop, horizontal flip, 90-degree rotation, and lossless/clean export.
 */
export class ImageWorkbench {
  constructor(canvas, frameEl, onEditChange) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.frameEl = frameEl;
    this.onEditChange = onEditChange || (() => {});

    this.originalImg = null;
    this.originalDataUrl = null;
    this.originalMime = 'image/jpeg';

    this.workingCanvas = document.createElement('canvas');
    this.isEdited = false;

    // Interactive crop state
    this.cropMode = false;
    this.dragging = false;
    this.dragStart = null;
    this.cropRect = null; // normalized { x, y, w, h } in canvas pixels

    this.#bindEvents();
  }

  async loadFromDataUrl(dataUrl, mimeType = 'image/jpeg') {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không thể hiển thị hình ảnh này.'));
      el.src = dataUrl;
    });

    this.originalImg = img;
    this.originalDataUrl = dataUrl;
    this.originalMime = mimeType;
    this.reset();
    return { width: img.naturalWidth, height: img.naturalHeight };
  }

  reset() {
    if (!this.originalImg) return;
    this.workingCanvas.width = this.originalImg.naturalWidth;
    this.workingCanvas.height = this.originalImg.naturalHeight;
    const wctx = this.workingCanvas.getContext('2d');
    wctx.clearRect(0, 0, this.workingCanvas.width, this.workingCanvas.height);
    wctx.drawImage(this.originalImg, 0, 0);

    this.isEdited = false;
    this.cropRect = null;
    this.setCropMode(false);
    this.render();
    this.onEditChange(this.getState());
  }

  setCropMode(active) {
    this.cropMode = Boolean(active);
    this.frameEl.classList.toggle('crop-active', this.cropMode);
    if (!this.cropMode) {
      this.cropRect = null;
      this.dragging = false;
    }
    this.render();
  }

  flipHorizontal() {
    if (!this.workingCanvas.width) return;
    const tmp = document.createElement('canvas');
    tmp.width = this.workingCanvas.width;
    tmp.height = this.workingCanvas.height;
    const tctx = tmp.getContext('2d');
    tctx.translate(tmp.width, 0);
    tctx.scale(-1, 1);
    tctx.drawImage(this.workingCanvas, 0, 0);

    this.workingCanvas = tmp;
    this.isEdited = true;
    this.cropRect = null;
    this.render();
    this.onEditChange(this.getState());
  }

  rotate90() {
    if (!this.workingCanvas.width) return;
    const tmp = document.createElement('canvas');
    tmp.width = this.workingCanvas.height;
    tmp.height = this.workingCanvas.width;
    const tctx = tmp.getContext('2d');
    tctx.translate(tmp.width / 2, tmp.height / 2);
    tctx.rotate(Math.PI / 2);
    tctx.drawImage(this.workingCanvas, -this.workingCanvas.width / 2, -this.workingCanvas.height / 2);

    this.workingCanvas = tmp;
    this.isEdited = true;
    this.cropRect = null;
    this.render();
    this.onEditChange(this.getState());
  }

  applyCrop() {
    if (!this.cropRect || this.cropRect.w < 12 || this.cropRect.h < 12) return false;
    const scaleX = this.workingCanvas.width / this.canvas.width;
    const scaleY = this.workingCanvas.height / this.canvas.height;

    const sx = Math.max(0, Math.round(this.cropRect.x * scaleX));
    const sy = Math.max(0, Math.round(this.cropRect.y * scaleY));
    const sw = Math.min(this.workingCanvas.width - sx, Math.round(this.cropRect.w * scaleX));
    const sh = Math.min(this.workingCanvas.height - sy, Math.round(this.cropRect.h * scaleY));

    if (sw < 16 || sh < 16) return false;

    const tmp = document.createElement('canvas');
    tmp.width = sw;
    tmp.height = sh;
    tmp.getContext('2d').drawImage(this.workingCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

    this.workingCanvas = tmp;
    this.isEdited = true;
    this.cropRect = null;
    this.setCropMode(false);
    this.render();
    this.onEditChange(this.getState());
    return true;
  }

  getState() {
    return {
      isEdited: this.isEdited,
      width: this.workingCanvas.width,
      height: this.workingCanvas.height,
    };
  }

  exportDataUrl() {
    if (!this.isEdited && this.originalDataUrl) {
      return { dataUrl: this.originalDataUrl, mimeType: this.originalMime };
    }
    const mime = this.originalMime === 'image/png' ? 'image/png' : 'image/jpeg';
    const dataUrl = this.workingCanvas.toDataURL(mime, 0.94);
    return { dataUrl, mimeType: mime };
  }

  exportThumbnailDataUrl(maxDim = 120) {
    if (!this.workingCanvas.width) return null;
    const scale = Math.min(1, maxDim / Math.max(this.workingCanvas.width, this.workingCanvas.height));
    const w = Math.max(1, Math.round(this.workingCanvas.width * scale));
    const h = Math.max(1, Math.round(this.workingCanvas.height * scale));
    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    tmp.getContext('2d').drawImage(this.workingCanvas, 0, 0, w, h);
    return tmp.toDataURL('image/jpeg', 0.72);
  }

  render() {
    if (!this.workingCanvas.width) return;
    // Scale preview canvas to crisp max display size
    const maxW = 680;
    const maxH = 680;
    const ratio = Math.min(1, maxW / this.workingCanvas.width, maxH / this.workingCanvas.height);
    const dw = Math.max(1, Math.round(this.workingCanvas.width * ratio));
    const dh = Math.max(1, Math.round(this.workingCanvas.height * ratio));

    if (this.canvas.width !== dw || this.canvas.height !== dh) {
      this.canvas.width = dw;
      this.canvas.height = dh;
    }

    this.ctx.clearRect(0, 0, dw, dh);
    this.ctx.drawImage(this.workingCanvas, 0, 0, dw, dh);

    if (this.cropMode && this.cropRect) {
      const { x, y, w, h } = this.cropRect;
      this.ctx.save();
      this.ctx.fillStyle = 'rgba(0, 0, 0, 0.56)';
      this.ctx.fillRect(0, 0, dw, dh);
      this.ctx.clearRect(x, y, w, h);
      this.ctx.drawImage(
        this.workingCanvas,
        (x / dw) * this.workingCanvas.width,
        (y / dh) * this.workingCanvas.height,
        (w / dw) * this.workingCanvas.width,
        (h / dh) * this.workingCanvas.height,
        x,
        y,
        w,
        h
      );
      this.ctx.strokeStyle = '#ef532c';
      this.ctx.lineWidth = 2;
      this.ctx.strokeRect(x + 1, y + 1, Math.max(0, w - 2), Math.max(0, h - 2));
      this.ctx.restore();
    }
  }

  #pointerToCanvas(e) {
    const rect = this.canvas.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    const x = Math.max(0, Math.min(this.canvas.width, ((clientX - rect.left) / rect.width) * this.canvas.width));
    const y = Math.max(0, Math.min(this.canvas.height, ((clientY - rect.top) / rect.height) * this.canvas.height));
    return { x, y };
  }

  #bindEvents() {
    const onDown = (e) => {
      if (!this.cropMode) return;
      e.preventDefault();
      this.dragging = true;
      this.dragStart = this.#pointerToCanvas(e);
      this.cropRect = { x: this.dragStart.x, y: this.dragStart.y, w: 0, h: 0 };
    };

    const onMove = (e) => {
      if (!this.cropMode || !this.dragging || !this.dragStart) return;
      e.preventDefault();
      const pt = this.#pointerToCanvas(e);
      this.cropRect = {
        x: Math.min(this.dragStart.x, pt.x),
        y: Math.min(this.dragStart.y, pt.y),
        w: Math.abs(pt.x - this.dragStart.x),
        h: Math.abs(pt.y - this.dragStart.y),
      };
      this.render();
    };

    const onUp = () => {
      if (!this.cropMode || !this.dragging) return;
      this.dragging = false;
      this.applyCrop();
    };

    this.canvas.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);

    this.canvas.addEventListener('touchstart', onDown, { passive: false });
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onUp);
  }
}
