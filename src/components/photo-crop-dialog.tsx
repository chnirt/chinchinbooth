"use client";

import { useRef, useState, type PointerEvent } from "react";
import { useTranslations } from "next-intl";
import { Crop } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { PhotoCropRect } from "@/types";

const aspectRatio = 4 / 3;
const corners = [
  { x: -1, y: -1, className: "top-0 left-0 cursor-nwse-resize border-t-4 border-l-4 rounded-tl-sm" },
  { x: 1, y: -1, className: "top-0 right-0 cursor-nesw-resize border-t-4 border-r-4 rounded-tr-sm" },
  { x: -1, y: 1, className: "bottom-0 left-0 cursor-nesw-resize border-b-4 border-l-4 rounded-bl-sm" },
  { x: 1, y: 1, className: "bottom-0 right-0 cursor-nwse-resize border-b-4 border-r-4 rounded-br-sm" },
] as const;
type Corner = (typeof corners)[number];
const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value));

export function PhotoCropDialog({
  src,
  initialRect,
  onClose,
  onSave,
}: {
  src: string;
  initialRect?: PhotoCropRect;
  onClose: () => void;
  onSave: (src: string, rect: PhotoCropRect) => void;
}) {
  const t = useTranslations("HomePage.photoCrop");
  const imageRef = useRef<HTMLImageElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [crop, setCrop] = useState<PhotoCropRect | null>(initialRect ?? null);
  const [failed, setFailed] = useState(false);
  const drag = useRef<{
    pointerId: number;
    clientX: number;
    clientY: number;
    rect: PhotoCropRect;
    corner?: Corner;
  } | null>(null);

  const frameWidth = Math.min(size.width, size.height * aspectRatio);
  const { x, y, width } = crop ?? {
    x: (size.width - frameWidth) / 2,
    y: (size.height - frameWidth / aspectRatio) / 2,
    width: frameWidth,
  };
  const height = width / aspectRatio;
  const photoRatio = size.width ? size.width / size.height : aspectRatio;

  function startDrag(event: PointerEvent<HTMLElement>, corner?: Corner) {
    event.stopPropagation();
    if (event.button !== 0 || drag.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      rect: { x, y, width },
      corner,
    };
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const previous = drag.current;
    if (previous?.pointerId !== event.pointerId) return;
    const stage = stageRef.current?.getBoundingClientRect();
    if (!stage) return;
    const dx = (event.clientX - previous.clientX) * size.width / stage.width;
    const dy = (event.clientY - previous.clientY) * size.height / stage.height;
    const { rect, corner } = previous;
    if (!corner) {
      setCrop({
        x: clamp(rect.x + dx, size.width - rect.width),
        y: clamp(rect.y + dy, size.height - rect.width / aspectRatio),
        width: rect.width,
      });
      return;
    }

    const anchorX = corner.x < 0 ? rect.x + rect.width : rect.x;
    const anchorY = corner.y < 0 ? rect.y + rect.width / aspectRatio : rect.y;
    const maxWidth = Math.min(
      corner.x < 0 ? anchorX : size.width - anchorX,
      (corner.y < 0 ? anchorY : size.height - anchorY) * aspectRatio,
    );
    // Project the pointer movement onto the 4:3 diagonal from the fixed corner.
    const delta = (dx * corner.x + dy * corner.y / aspectRatio) / (1 + 1 / aspectRatio ** 2);
    const nextWidth = Math.min(maxWidth, Math.max(frameWidth / 4, rect.width + delta));
    setCrop({
      x: corner.x < 0 ? anchorX - nextWidth : anchorX,
      y: corner.y < 0 ? anchorY - nextWidth / aspectRatio : anchorY,
      width: nextWidth,
    });
  }

  const saveCrop = () => {
    if (!imageRef.current || !size.width) return;
    try {
      const canvas = document.createElement("canvas");
      canvas.height = Math.min(900, Math.max(3, Math.round(height / 3) * 3));
      canvas.width = (canvas.height * 4) / 3;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas unavailable");
      context.drawImage(imageRef.current, x, y, width, height, 0, 0, canvas.width, canvas.height);
      const cropped = canvas.toDataURL("image/png");
      if (cropped === "data:,") throw new Error("Canvas export failed");
      onSave(cropped, { x, y, width });
    } catch {
      setFailed(true);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        appearance="plain"
        className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden rounded-xl border-0 p-0 shadow-xl sm:max-w-[550px] md:max-w-[650px] lg:max-w-[750px]"
      >
        <DialogHeader className="border-b px-5 pt-5 pr-12 pb-4 text-left sm:pl-6">
          <DialogTitle className="flex items-center gap-2 text-xl font-bold text-primary">
            <Crop aria-hidden="true" className="size-5" />
            {t("title")}
          </DialogTitle>
          <DialogDescription className="mt-1 text-sm text-gray-600">{t("description")}</DialogDescription>
        </DialogHeader>
        <ScrollArea className="max-h-[70dvh] min-h-0">
          <div className="space-y-3 px-5 py-5 sm:px-6">
            <div
              ref={stageRef}
              className="relative mx-auto w-full overflow-hidden rounded-lg bg-neutral-900"
              style={{ aspectRatio: photoRatio, maxWidth: `min(36rem, ${52 * photoRatio}dvh)` }}
            >
              <img
                ref={imageRef}
                src={src}
                alt=""
                draggable={false}
                onError={() => setFailed(true)}
                onLoad={({ currentTarget }) => setSize({
                  width: currentTarget.naturalWidth,
                  height: currentTarget.naturalHeight,
                })}
                className="pointer-events-none absolute inset-0 size-full"
                style={size.width ? undefined : { visibility: "hidden" }}
              />
              {!!size.width && (
                <div
                  aria-hidden="true"
                  className="absolute grid aspect-[4/3] touch-none cursor-grab select-none grid-cols-3 grid-rows-3 outline-2 -outline-offset-2 outline-white shadow-[0_0_0_100vmax_rgba(0,0,0,0.55)] active:cursor-grabbing"
                  style={{
                    width: `${100 * width / size.width}%`,
                    left: `${100 * x / size.width}%`,
                    top: `${100 * y / size.height}%`,
                  }}
                  onPointerDown={(event) => startDrag(event)}
                  onPointerMove={moveDrag}
                  onLostPointerCapture={(event) => {
                    if (drag.current?.pointerId === event.pointerId) drag.current = null;
                  }}
                >
                  <div className="col-start-2 row-span-3 row-start-1 border-x border-white/50" />
                  <div className="col-span-3 col-start-1 row-start-2 border-y border-white/50" />
                  {corners.map((corner) => (
                    <span
                      key={`${corner.x}:${corner.y}`}
                      className={cn("absolute z-10 size-6 border-white", corner.className)}
                      onPointerDown={(event) => startDrag(event, corner)}
                    />
                  ))}
                </div>
              )}
            </div>
            {failed && <p role="alert" className="text-sm text-destructive">{t("error")}</p>}
          </div>
        </ScrollArea>
        <DialogFooter className="flex-row justify-end rounded-b-xl border-t bg-gray-50 px-6 py-4">
          <Button variant="outline" onClick={() => setCrop(null)}>{t("reset")}</Button>
          <Button onClick={saveCrop} disabled={!size.width}>{t("apply")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
