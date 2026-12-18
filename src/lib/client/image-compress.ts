"use client";

export interface CompressResult {
  file: File;
  originalBytes: number;
  compressedBytes: number;
  wasCompressed: boolean;
}

const TARGET_MAX_BYTES = 450 * 1024; // Target ~300–500 KB max while remaining legible
const MAX_DIMENSION = 1920;

export async function prepareUploadFile(file: File): Promise<CompressResult> {
  const originalBytes = file.size;

  if (file.type === "application/pdf") {
    return {
      file,
      originalBytes,
      compressedBytes: originalBytes,
      wasCompressed: false,
    };
  }

  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("Unsupported file type. Upload JPEG, PNG, WebP, or PDF.");
  }

  // If already <= 350 KB, keep original bytes cleanly
  if (originalBytes <= 350 * 1024) {
    return {
      file,
      originalBytes,
      compressedBytes: originalBytes,
      wasCompressed: false,
    };
  }

  const img = await loadImage(file);
  const scale = Math.min(1, MAX_DIMENSION / Math.max(img.width, img.height));
  const targetWidth = Math.max(1, Math.round(img.width * scale));
  const targetHeight = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Browser image compression unavailable");
  }

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

  const outputMime = file.type === "image/webp" ? "image/webp" : "image/jpeg";
  let bestBlob: Blob | null = null;

  for (const quality of [0.85, 0.72, 0.6, 0.48, 0.36]) {
    const blob = await canvasToBlob(canvas, outputMime, quality);
    bestBlob = blob;
    if (blob.size <= TARGET_MAX_BYTES) {
      break;
    }
  }

  if (!bestBlob) {
    throw new Error("Failed to compress image");
  }

  // If still > 500 KB, scale down dimensions once more while maintaining legibility
  if (bestBlob.size > 500 * 1024) {
    canvas.width = Math.max(1, Math.round(targetWidth * 0.72));
    canvas.height = Math.max(1, Math.round(targetHeight * 0.72));
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    bestBlob = await canvasToBlob(canvas, outputMime, 0.65);
  }

  const ext = outputMime === "image/webp" ? "webp" : "jpg";
  const baseName = file.name.replace(/\.[^.]+$/, "");
  const compressedFile = new File([bestBlob], `${baseName}.${ext}`, {
    type: outputMime,
    lastModified: Date.now(),
  });

  return {
    file: compressedFile,
    originalBytes,
    compressedBytes: compressedFile.size,
    wasCompressed: true,
  };
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Invalid or unreadable image file"));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error("Failed to encode image"));
        else resolve(blob);
      },
      mime,
      quality
    );
  });
}
