import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Kaze GT-17 — Pixel Racer" },
      { name: "description", content: "A pixel-art sprite-stacked racing game." },
    ],
  }),
  component: Index,
});

function Index() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let game: { destroy: () => void } | undefined;
    let cancelled = false;
    let raf = 0;
    import("@/racer/game/renderer").then(({ PixelRacerGame }) => {
      if (cancelled) return;
      raf = requestAnimationFrame(() => {
        game = new PixelRacerGame(canvas);
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      game?.destroy();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      tabIndex={0}
      aria-label="Kaze GT-17. Drive with WASD, arrow keys, or hold and drag. Hold Space, Shift or a second finger to drift. Tab or tap the minimap to expand it. R resets the car. M mutes the sound."
      className="pixelated fixed inset-0 block h-full w-full touch-none outline-hidden"
    />
  );
}
