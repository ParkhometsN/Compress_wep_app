import React, { useEffect, useMemo, useRef, useState } from "react";
import { PDFDocument } from "pdf-lib";

const defaultSettings = {
  quality: 0.84,
  maxDimension: 1800,
  preserveSmallPages: true,
};

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(size >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function pickQualityLabel(quality) {
  if (quality >= 0.92) return "Ultra";
  if (quality >= 0.84) return "High";
  if (quality >= 0.72) return "Balanced";
  return "Compact";
}

async function loadPdfjs() {
  const pdfjs = await import("pdfjs-dist/build/pdf");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.mjs",
    import.meta.url,
  ).toString();
  return pdfjs;
}

async function compressPdf(file, settings, onProgress) {
  const { getDocument } = await loadPdfjs();
  const originalBytes = await file.arrayBuffer();
  const source = await getDocument({ data: originalBytes }).promise;
  const output = await PDFDocument.create();

  for (let pageIndex = 0; pageIndex < source.numPages; pageIndex += 1) {
    const pageNumber = pageIndex + 1;
    const page = await source.getPage(pageNumber);
    const viewportBase = page.getViewport({ scale: 1 });
    const longestSide = Math.max(viewportBase.width, viewportBase.height);
    const desiredScale = settings.maxDimension / longestSide;
    const targetScale = settings.preserveSmallPages
      ? Math.min(1, desiredScale)
      : clamp(desiredScale, 0.5, 2.2);
    const renderScale = clamp(targetScale, 0.5, 1.8);
    const viewport = page.getViewport({ scale: renderScale });

    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { alpha: false });
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);

    await page.render({
      canvasContext: context,
      viewport,
      intent: "print",
    }).promise;

    const blob = await new Promise((resolve) => {
      canvas.toBlob(resolve, "image/jpeg", clamp(settings.quality, 0.55, 0.97));
    });

    if (!blob) {
      throw new Error("Canvas export failed");
    }

    const imageBytes = await blob.arrayBuffer();
    const embedded = await output.embedJpg(imageBytes);
    const pageWidth = viewportBase.width;
    const pageHeight = viewportBase.height;
    const outputPage = output.addPage([pageWidth, pageHeight]);
    outputPage.drawImage(embedded, {
      x: 0,
      y: 0,
      width: pageWidth,
      height: pageHeight,
    });

    canvas.width = 1;
    canvas.height = 1;
    onProgress({ page: pageNumber, total: source.numPages });
  }

  const compressedBytes = await output.save({
    useObjectStreams: true,
    addDefaultPage: false,
  });

  return {
    bytes: compressedBytes,
    originalSize: file.size,
    compressedSize: compressedBytes.byteLength,
  };
}

function App() {
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [dragActive, setDragActive] = useState(false);
  const [settings, setSettings] = useState(defaultSettings);
  const [status, setStatus] = useState("drop");
  const [progress, setProgress] = useState({ page: 0, total: 0 });
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    return () => {
      if (result?.url) URL.revokeObjectURL(result.url);
    };
  }, [result]);

  const compressionStats = useMemo(() => {
    if (!result) return null;
    const saved = result.originalSize - result.compressedSize;
    const percent = result.originalSize
      ? Math.max(0, Math.round((saved / result.originalSize) * 100))
      : 0;
    return { saved, percent };
  }, [result]);

  const handleFile = (nextFile) => {
    if (!nextFile) return;
    if (nextFile.type !== "application/pdf") {
      setError("Выбери именно PDF-файл.");
      return;
    }
    setError("");
    setResult(null);
    setFile(nextFile);
    setStatus("ready");
  };

  const handleCompress = async () => {
    if (!file || busy) return;
    setBusy(true);
    setError("");
    setStatus("processing");
    setProgress({ page: 0, total: 0 });

    try {
      const output = await compressPdf(file, settings, setProgress);
      const blob = new Blob([output.bytes], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);

      setResult({
        url,
        originalSize: output.originalSize,
        compressedSize: output.compressedSize,
      });
      setStatus("done");
    } catch (cause) {
      console.error(cause);
      setError("Не удалось сжать PDF. Попробуй файл поменьше или другой документ.");
      setStatus("ready");
    } finally {
      setBusy(false);
    }
  };

  const onDrop = (event) => {
    event.preventDefault();
    setDragActive(false);
    handleFile(event.dataTransfer.files?.[0]);
  };

  return (
    <div className="shell">
      <div className="bg-orb orb-one" />
      <div className="bg-orb orb-two" />
      <main className="app">
        <section className="hero">
          <div className="hero-copy">
            <span className="eyebrow">PDF Squeezer Studio</span>
            <h1>Красивый компрессор PDF с упором на качество.</h1>
            <p>
              Перетяни PDF, задай качество и размер страницы, а затем получи
              аккуратно сжатую версию в одном клике.
            </p>

            <div className="hero-badges">
              <span>React + Vite</span>
              <span>JS only</span>
              <span>{pickQualityLabel(settings.quality)} quality</span>
            </div>
          </div>

          <div className="hero-card">
            <div
              className={`dropzone ${dragActive ? "active" : ""} ${
                file ? "has-file" : ""
              }`}
              onDragEnter={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragOver={(e) => e.preventDefault()}
              onDragLeave={() => setDragActive(false)}
              onDrop={onDrop}
              onClick={() => inputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") inputRef.current?.click();
              }}
            >
              <input
                ref={inputRef}
                type="file"
                accept="application/pdf"
                onChange={(e) => handleFile(e.target.files?.[0])}
              />
              <div className="drop-icon">PDF</div>
              <h2>{file ? file.name : "Drop your PDF here"}</h2>
              <p>
                {file
                  ? `${formatBytes(file.size)} · готов к сжатию`
                  : "Нажми или перетащи файл сюда"}
              </p>
            </div>

            <div className="stats-grid">
              <div className="stat">
                <span>Качество</span>
                <strong>{Math.round(settings.quality * 100)}%</strong>
              </div>
              <div className="stat">
                <span>Макс. размер</span>
                <strong>{settings.maxDimension}px</strong>
              </div>
              <div className="stat">
                <span>Режим</span>
                <strong>{settings.preserveSmallPages ? "Smart" : "Force"}</strong>
              </div>
            </div>
          </div>
        </section>

        <section className="control-panel">
          <div className="panel-card">
            <div className="panel-head">
              <h3>Настройки компрессии</h3>
              <span>Максимум качества, но без лишнего веса.</span>
            </div>
            <p className="method-note">
              Режим пересобирает PDF в компактный image-based файл. Это дает
              сильное сжатие и чистую картинку, особенно для сканов и
              презентаций.
            </p>

            <label className="slider-group">
              <div className="slider-label">
                <span>Качество изображения</span>
                <strong>{Math.round(settings.quality * 100)}%</strong>
              </div>
              <input
                type="range"
                min="0.6"
                max="0.97"
                step="0.01"
                value={settings.quality}
                onChange={(e) =>
                  setSettings((current) => ({
                    ...current,
                    quality: Number(e.target.value),
                  }))
                }
              />
              <p>
                Выше качество = лучше текстуры и фото. Ниже качество = сильнее
                сжатие.
              </p>
            </label>

            <label className="slider-group">
              <div className="slider-label">
                <span>Максимальная сторона страницы</span>
                <strong>{settings.maxDimension}px</strong>
              </div>
              <input
                type="range"
                min="1200"
                max="2800"
                step="50"
                value={settings.maxDimension}
                onChange={(e) =>
                  setSettings((current) => ({
                    ...current,
                    maxDimension: Number(e.target.value),
                  }))
                }
              />
              <p>
                Меньше значение = сильнее уменьшение размера. Для максимального
                качества держи ближе к 2400-2800.
              </p>
            </label>

            <label className="toggle">
              <input
                type="checkbox"
                checked={settings.preserveSmallPages}
                onChange={(e) =>
                  setSettings((current) => ({
                    ...current,
                    preserveSmallPages: e.target.checked,
                  }))
                }
              />
              <span>
                Smart mode для небольших страниц и чистых макетов
              </span>
            </label>

            <button
              className="compress-btn"
              onClick={handleCompress}
              disabled={!file || busy}
            >
              {busy ? "Compressing..." : "Compress PDF"}
            </button>

            {status === "processing" && (
              <div className="progress-block">
                <div className="progress-meta">
                  <span>Обработка страниц</span>
                  <strong>
                    {progress.page}/{progress.total || "?"}
                  </strong>
                </div>
                <div className="progress-bar">
                  <div
                    className="progress-fill"
                    style={{
                      width: progress.total
                        ? `${(progress.page / progress.total) * 100}%`
                        : "0%",
                    }}
                  />
                </div>
              </div>
            )}

            {error && <p className="error">{error}</p>}
          </div>

          <div className="panel-card result-card">
            <div className="panel-head">
              <h3>Результат</h3>
              <span>Сжатый файл появится здесь.</span>
            </div>

            {result ? (
              <>
                <div className="result-summary">
                  <div>
                    <span>Исходный размер</span>
                    <strong>{formatBytes(result.originalSize)}</strong>
                  </div>
                  <div>
                    <span>Новый размер</span>
                    <strong>{formatBytes(result.compressedSize)}</strong>
                  </div>
                  <div>
                    <span>Экономия</span>
                    <strong>{compressionStats.saved ? formatBytes(compressionStats.saved) : "0 B"}</strong>
                  </div>
                  <div>
                    <span>Сжатие</span>
                    <strong>{compressionStats.percent}%</strong>
                  </div>
                </div>

                <a className="download-link" href={result.url} download="compressed.pdf">
                  Download compressed PDF
                </a>
              </>
            ) : (
              <div className="empty-state">
                <p>Здесь будет ссылка на скачивание после обработки файла.</p>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

export default App;
