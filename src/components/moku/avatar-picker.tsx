"use client";

import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { ImagePlus, RotateCcw, X } from "lucide-react";
import { avatarSize, cropGeometry, safePhotoDimensions } from "@/lib/moku/image-crop";
import { imageError } from "./client";

const centered = { x: 0, y: 0, zoom: 1, turns: 0 };
const clamp = (value: number) => Math.max(-1, Math.min(1, value));

function AvatarCrop({ file, close, apply }: { file: File; close: () => void; apply: (file: File) => void }) {
  const title = useId();
  const instructions = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: number; startX: number; startY: number; x: number; y: number } | null>(null);
  const [image, setImage] = useState<HTMLImageElement>();
  const [crop, setCrop] = useState(centered);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const geometry = image && cropGeometry(image.naturalWidth, image.naturalHeight, crop.turns, crop.zoom);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);

  useEffect(() => {
    const source = new Image();
    let url: string | undefined;
    let cancelled = false;
    async function load() {
      if (!safePhotoDimensions(await file.arrayBuffer())) throw new Error();
      if (cancelled) return;
      url = URL.createObjectURL(file);
      source.src = url;
      await source.decode();
      if (!cancelled) setImage(source);
    }
    void load().catch(() => {
      if (!cancelled) setError("Choose a readable JPEG, PNG, or WebP photo under 24 megapixels.");
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
      source.removeAttribute("src");
    };
  }, [file]);

  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context || !image) return;
    const frame = cropGeometry(image.naturalWidth, image.naturalHeight, crop.turns, crop.zoom);
    context.resetTransform();
    context.clearRect(0, 0, avatarSize, avatarSize);
    context.translate(avatarSize / 2 + frame.maxX * crop.x, avatarSize / 2 + frame.maxY * crop.y);
    context.rotate(crop.turns * Math.PI / 2);
    context.drawImage(image, -frame.width / 2, -frame.height / 2, frame.width, frame.height);
  }, [crop, image]);

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId || !geometry) return;
    const ratio = avatarSize / event.currentTarget.getBoundingClientRect().width;
    const x = geometry.maxX ? clamp(gesture.x + ratio * (event.clientX - gesture.startX) / geometry.maxX) : 0;
    const y = geometry.maxY ? clamp(gesture.y + ratio * (event.clientY - gesture.startY) / geometry.maxY) : 0;
    setCrop((value) => ({ ...value, x, y }));
  }

  function save() {
    if (!canvas.current || !image || saving) return;
    setSaving(true);
    canvas.current.toBlob((blob) => {
      if (!blob) {
        setSaving(false);
        setError("The crop could not be saved. Try again.");
        return;
      }
      apply(new File([blob], "profile-photo." + (blob.type === "image/webp" ? "webp" : "png"), { type: blob.type }));
    }, "image/webp", .89);
  }

  return (
    <dialog ref={dialog} className="moku-crop-dialog" aria-labelledby={title} aria-describedby={instructions} onCancel={(event) => {
      event.preventDefault();
      if (!saving) close();
    }}>
      <header><h2 id={title}>Crop profile photo</h2><button type="button" className="moku-icon-button" aria-label="Close crop" onClick={close} disabled={saving}><X size={19} /></button></header>
      <p id={instructions} className="moku-muted">Drag the photo or use the position sliders. The circle shows how it will appear.</p>
      {!image && !error && <p role="status">Loading photo…</p>}
      <canvas ref={canvas} className="moku-crop-preview" width={avatarSize} height={avatarSize} role="img" aria-label="Cropped profile photo preview" hidden={!image}
        onPointerDown={(event) => {
          if (!event.isPrimary || !image || saving) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: crop.x, y: crop.y };
        }}
        onPointerMove={move} onLostPointerCapture={() => { drag.current = null; }} />
      {image && (
        <fieldset className="moku-crop-controls" disabled={saving}>
          <legend className="sr-only">Crop controls</legend>
          <label>Zoom <input type="range" min="100" max="300" value={Math.round(crop.zoom * 100)} onChange={(e) => {
            const zoom = Number(e.currentTarget.value) / 100;
            setCrop((value) => ({ ...value, zoom }));
          }} /></label>
          <label>Horizontal position <input type="range" min="-100" max="100" value={Math.round(crop.x * 100)} disabled={!geometry?.maxX} onChange={(e) => {
            const x = Number(e.currentTarget.value) / 100;
            setCrop((value) => ({ ...value, x }));
          }} /></label>
          <label>Vertical position <input type="range" min="-100" max="100" value={Math.round(crop.y * 100)} disabled={!geometry?.maxY} onChange={(e) => {
            const y = Number(e.currentTarget.value) / 100;
            setCrop((value) => ({ ...value, y }));
          }} /></label>
        </fieldset>
      )}
      {error && <p className="moku-error" role="alert">{error}</p>}
      <div className="moku-inline-actions moku-crop-actions">
        {image && <>
          <button type="button" className="moku-button" disabled={saving} onClick={() => setCrop((value) => ({ ...value, turns: (value.turns + 1) % 4, x: 0, y: 0 }))}><RotateCcw size={16} aria-hidden="true" /> Rotate</button>
          <button type="button" className="moku-subtle-link" disabled={saving} onClick={() => setCrop(centered)}>Reset crop</button>
        </>}
        <button type="button" className="moku-button moku-button--primary" onClick={save} disabled={!image || saving}>{saving ? "Preparing…" : "Use photo"}</button>
      </div>
    </dialog>
  );
}

export function AvatarPicker({ label, disabled, onPick }: { label: string; disabled?: boolean; onPick: (file: File) => void }) {
  const [file, setFile] = useState<File>();
  const [error, setError] = useState("");
  function choose(next?: File) {
    if (!next || disabled) return;
    const issue = imageError(next);
    setError(issue ?? "");
    if (!issue) setFile(next);
  }
  return (
    <div className="moku-avatar-picker" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
      event.preventDefault();
      choose(event.dataTransfer.files[0]);
    }}>
      <label className="moku-button moku-photo-label">
        <ImagePlus size={17} aria-hidden="true" />{label}
        <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" disabled={disabled} onChange={(event) => {
          choose(event.currentTarget.files?.[0]);
          event.currentTarget.value = "";
        }} />
      </label>
      {error && <p className="moku-error" role="alert">{error}</p>}
      {file && <AvatarCrop file={file} close={() => setFile(undefined)} apply={(cropped) => { setFile(undefined); onPick(cropped); }} />}
    </div>
  );
}
