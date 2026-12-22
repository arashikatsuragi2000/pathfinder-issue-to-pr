import { useRef } from "react";

const STEP = 16;
const STEP_LARGE = 48;

/** 領域の境界。ドラッグ、左右の矢印キー、ダブルクリック(初期の幅に戻す)で幅を変える */
export function PaneResizer({ pane, label, value, min, max, onChange, onDragging, onReset }: {
  pane: "left" | "mid";
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  onDragging: (dragging: boolean) => void;
  onReset: () => void;
}) {
  const start = useRef<{ x: number; value: number } | undefined>(undefined);
  return (
    <div
      className={`resizer resizer-${pane}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, value };
        onDragging(true);
      }}
      onPointerMove={(e) => {
        if (start.current) onChange(start.current.value + e.clientX - start.current.x);
      }}
      onPointerUp={() => { start.current = undefined; onDragging(false); }}
      onPointerCancel={() => { start.current = undefined; onDragging(false); }}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        const step = e.shiftKey ? STEP_LARGE : STEP;
        onChange(value + (e.key === "ArrowRight" ? step : -step));
      }}
      onDoubleClick={onReset}
    />
  );
}
