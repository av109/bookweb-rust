import { createCanvas } from "@napi-rs/canvas";
import { writeFileSync, mkdirSync } from "node:fs";
mkdirSync("src-tauri/target", { recursive: true });
const canvas = createCanvas(1000, 240),
  ctx = canvas.getContext("2d");
ctx.fillStyle = "white";
ctx.fillRect(0, 0, 1000, 240);
ctx.font = "72px Arial";
ctx.fillStyle = "black";
ctx.fillText("Library Books", 48, 140);
writeFileSync(
  "src-tauri/target/ocr-test.jpg",
  canvas.toBuffer("image/jpeg", 98),
);
