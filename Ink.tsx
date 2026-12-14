import React, { useEffect, useState, useRef } from "react";
export default function Ink({ doc, row, patch }) {
  const [view, set] = useState<any>();
  const [tool, choose] = useState("Pen");
  const [weight, size] = useState(2);
  const [path, draw] = useState<any[]>([]);
  const target = useRef<HTMLDivElement>(null);
  const active = useRef(false);
  useEffect(() => {
    let cancelled = false,
      task;
    set(null);
    async function load() {
      const p = await doc.getPage(row.index + 1);
      if (cancelled) return;
      const unit = p.getViewport({ scale: 1 });
      const viewport = p.getViewport({
        scale: 720 / Math.max(unit.width, unit.height),
      });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      task = p.render({
        canvas,
        canvasContext: canvas.getContext("2d"),
        viewport,
      });
      await task.promise;
      if (!cancelled)
        set({ viewport, src: canvas.toDataURL("image/jpeg", 0.85) });
    }
    load().catch(() => {});
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [row.index, doc]);
  if (!view) return null;
  const { viewport, src } = view;
  function point(e) {
    const rect = target.current!.getBoundingClientRect();
    return viewport.convertToPdfPoint(
      ((e.clientX - rect.left) * viewport.width) / rect.width,
      ((e.clientY - rect.top) * viewport.height) / rect.height,
    );
  }
  function stroke(points, width, key) {
    return (
      <polyline
        key={key}
        stroke="#194475"
        fill="none"
        strokeWidth={width * viewport.scale}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points
          .map((p) => viewport.convertToViewportPoint(...p).join(","))
          .join(" ")}
      />
    );
  }
  return (
    <details>
      <summary>Draw on original page</summary>
      <button aria-pressed={tool === "Pen"} onClick={() => choose("Pen")}>
        Pen
      </button>
      <button aria-pressed={tool === "Erase"} onClick={() => choose("Erase")}>
        Erase stroke
      </button>
      <label>
        Thickness · {weight} pt
        <input
          type="range"
          min={1}
          max={12}
          value={weight}
          onChange={(e) => size(+e.target.value)}
        />
      </label>
      <div
        className="inkSheet"
        ref={target}
        onPointerDown={(e) => {
          const [x, y] = point(e);
          if (tool === "Erase") {
            const found = row.objects.findLastIndex(
              (o) =>
                o.kind === "Ink" &&
                o.points.some(([a, b]) => Math.hypot(x - a, y - b) < 12),
            );
            if (found >= 0)
              patch({ objects: row.objects.filter((_, i) => i !== found) });
            return;
          }
          e.currentTarget.setPointerCapture(e.pointerId);
          active.current = true;
          draw([[x, y]]);
        }}
        onPointerMove={(e) => {
          if (active.current && path.length < 3000) {
            const next = point(e);
            draw((old) => [...old, next]);
          }
        }}
        onPointerCancel={() => {
          active.current = false;
          draw([]);
        }}
        onPointerUp={() => {
          if (active.current && path.length > 1)
            patch({
              objects: [
                ...row.objects,
                { kind: "Ink", points: path, size: weight, x: 0, y: 0 },
              ],
            });
          active.current = false;
          draw([]);
        }}
      >
        <img draggable={false} src={src} alt="Original page for drawing" />
        <svg viewBox={"0 0 " + viewport.width + " " + viewport.height}>
          {row.objects.map(
            (o, i) => o.kind === "Ink" && stroke(o.points, o.size, i),
          )}
          {stroke(path, weight, "live")}
        </svg>
      </div>
    </details>
  );
}
