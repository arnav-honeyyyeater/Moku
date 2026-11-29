"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Eye, X } from "lucide-react";
import type { PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist";

export function PdfPreview({ url, title }: { url: string; title: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [pages, setPages] = useState(0);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let workerPort: Worker | undefined;
    let task: PDFDocumentLoadingTask | undefined;
    let drawing: RenderTask | undefined;

    async function showFirstPage() {
      try {
        const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
        if (!response.ok || response.headers.get("content-type") !== "application/pdf") throw new Error("Unavailable document");
        const data = new Uint8Array(await response.arrayBuffer());
        const pdf = await import("pdfjs-dist");
        if (controller.signal.aborted || !canvas.current) return;
        workerPort = new Worker(new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url), { type: "module" });
        const worker = pdf.PDFWorker.create({ port: workerPort });
        task = pdf.getDocument({ data, worker, enableXfa: false, useSystemFonts: true });
        const document = await task.promise;
        const page = await document.getPage(1);
        const element = canvas.current;
        if (controller.signal.aborted || !element) return;
        const measure = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(950 / measure.width, 1150 / measure.height) });
        element.width = Math.ceil(viewport.width);
        element.height = Math.ceil(viewport.height);
        drawing = page.render({ canvas: element, viewport, annotationMode: pdf.AnnotationMode.DISABLE });
        await drawing.promise;
        if (!controller.signal.aborted) { setPages(document.numPages); setStatus("ready"); }
      } catch {
        if (!controller.signal.aborted) setStatus("error");
      }
    }
    void showFirstPage();
    return () => {
      controller.abort();
      drawing?.cancel();
      if (task) void task.destroy().catch(() => {}).finally(() => workerPort?.terminate());
      else workerPort?.terminate();
    };
  }, [url, open]);

  return <>
    <button className="moku-subtle-link" type="button" onClick={() => {
      setStatus("loading");
      setOpen(true);
      dialog.current?.showModal();
    }}><Eye size={15} aria-hidden="true" /> Preview PDF</button>
    <dialog className="moku-pdf-dialog" ref={dialog} aria-labelledby={titleId} onClose={() => setOpen(false)}>
      <header><div><h2 id={titleId}>{title}</h2>
        {status === "ready" && <small>Page 1 of {pages}</small>}</div>
        <button type="button" className="moku-icon-button" onClick={() => dialog.current?.close()} aria-label="Close PDF preview"><X size={20} /></button>
      </header>
      {status === "loading" && <p role="status">Opening preview…</p>}
      {status === "error" && <p role="status">The preview could not open. Download the PDF to read it.</p>}
      {open && <canvas ref={canvas} aria-label="First page of the PDF" hidden={status !== "ready"} />}
      <a href={url} download className="moku-button">Download PDF</a>
    </dialog>
  </>;
}
