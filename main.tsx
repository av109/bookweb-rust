import { reading, defaults } from "./reading";
import Manager from "./Manager";
import { usePreview } from "./preview";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Group } from "three";
import gsap from "gsap";
import { hardcover } from "./book";
import { invoke } from "@tauri-apps/api/core";
import { createRoot } from "react-dom/client";
import React from "react";
import {
  library as initialBooks,
  label,
  shortTitle,
  type Volume,
} from "./library";
import Reader from "./Reader";
import "./style.css";

const modulo = (n: number, count: number) => ((n % count) + count) % count;
function Model({ volume, index, motion, click }) {
  const info = usePreview(volume);
  const book = useMemo(
    () =>
      hardcover(info?.image ?? null, {
        ...volume,
        title:
          volume.custom_title ||
          info?.title ||
          volume.embedded_title ||
          volume.title,
        author:
          volume.custom_author ||
          info?.author ||
          volume.embedded_author ||
          volume.author,
      }),
    [volume, info],
  );
  useEffect(() => {
    return () => {
      book.traverse((o) => {
        if (!o.isMesh) return;
        o.geometry.dispose();
        for (const mat of [o.material].flat()) {
          mat.map?.dispose();
          mat.dispose();
        }
      });
    };
  }, [book, index, motion]);
  return (
    <primitive
      object={book}
      onClick={(e) => {
        e.stopPropagation();
        click();
      }}
    />
  );
}
function Shelf({
  motion,
  select,
  library,
}: {
  motion: Motion;
  select: (i: number, position: number) => void;
  library: Volume[];
}) {
  const width = useThree((s) => s.viewport.width);
  const gap = 1.21 * Math.min(1, width / 5.6);
  const count = library.length;
  const radius = Math.ceil(width / gap / 2) + 2;
  const slots = radius * 2 + 1;
  const center = Math.round(motion.at);
  const copies = Array.from({ length: slots }, (_, i) => center + i - radius);
  const root = useRef<Group>(null!);
  const { invalidate } = useThree();
  useEffect(() => {
    motion.draw = invalidate;
    invalidate();
  }, [motion, invalidate, center, library]);
  useFrame(() => {
    const { at, open, yaw, pitch } = motion;
    motion.step = (gap * innerWidth) / width;
    root.current.children.forEach((slot, i) => {
      const d = slot.userData.pos - at;
      slot.userData.position = Math.round(at + d);
      const focus = Math.abs(d) < 0.5 ? open : 0;
      const scale =
        Math.min(1, width / 5.6) * (1 - focus) +
        Math.min(1, width / 3.85) * focus;
      slot.scale.setScalar(scale);
      slot.position.set(
        (d + 0.14 * Math.tanh(3 * d)) * gap * (1 + open),
        0.12,
        focus * 2.15 - 0.62 * Math.min(1, Math.abs(d)),
      );
      const book = slot.children.find((child) => child.type === "Group");
      if (!book) return;
      book.rotation.set(
        0.09 + focus * (pitch - 0.09),
        1.44 -
          0.49 * Math.exp(-5 * d * d) -
          Math.atan((d * gap) / 10.62) * (1 - focus) +
          focus * (yaw - 0.95),
        0,
      );
      slot.visible =
        (focus > 0 || open < 0.94) && Math.abs(d) * gap < width / 2 + 2;
      slot.scale.multiplyScalar(focus ? 1 : Math.max(0.001, 1 - open));
    });
  });
  return (
    <group ref={root}>
      {copies.map((pos, i) => (
        <group key={pos} userData={{ pos }}>
          <Model
            volume={library[modulo(pos, count)]}
            index={modulo(pos, count)}
            motion={motion}
            click={() => select(modulo(pos, count), pos)}
          />
          <mesh
            position={[0, -1.77, 0]}
            scale={[3, 0.38, 1]}
            raycast={() => null}
          >
            <planeGeometry />
            <shaderMaterial
              transparent
              depthWrite={false}
              fragmentShader={`varying vec2 v;void main(){vec2 p=v-.5;gl_FragColor=vec4(.19,.14,.08,.22*exp(-dot(p,p)*18.));}`}
              vertexShader={`varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
}
function initial() {
  return {
    step: 180,
    reading: false,
    at: 0,
    target: 0,
    open: 0,
    yaw: 0.62,
    pitch: 0.21,
    inspecting: false,
    moved: false,
    draw: () => {},
  };
}
type Motion = ReturnType<typeof initial>;
function decorate(rows: Volume[]): Volume[] {
  return rows.map((v) => ({
    ...v,
    content: v.id,
    author: v.available ? (v.pdf ? "PDF" : "EPUB") : "Unavailable",
    thickness: 28,
    color: ["#23443e", "#753737", "#253346", "#634865"][
      parseInt(v.id[0], 16) % 4
    ],
  }));
}
export default function Page() {
  const [prefs, setPrefs] = useState(defaults);
  const [prefError, setPrefError] = useState("");
  const dark = !!prefs.dark;
  useEffect(() => {
    reading({ kind: "settings" })
      .then((saved) =>
        setPrefs((p) => ({
          ...defaults,
          ...saved,
          ...Object.fromEntries(
            Object.entries(p).filter(([k, v]) => v !== defaults[k]),
          ),
        })),
      )
      .catch(() => setPrefError("Could not load preferences"));
  }, []);
  function preference(key: string, value: number) {
    setPrefs((old) => ({ ...old, [key]: value }));
    reading({ kind: "set", key, value })
      .then(() => setPrefError(""))
      .catch(() => setPrefError("Could not save preferences"));
  }
  function toggle() {
    preference("dark", dark ? 0 : 1);
  }
  const m = useRef(initial()).current;
  const [library, setLibrary] = useState(initialBooks);
  const [status, setStatus] = useState("");
  const [managing, manage] = useState(false);
  const [busy, setBusy] = useState(false);
  const confirmRemoval = useRef<HTMLDialogElement>(null);
  const count = library.length;
  const mod = (n: number) => modulo(n, count || 1);
  useEffect(() => {
    add("scan");
  }, []);
  async function add(kind: string) {
    setBusy(true);
    setStatus("Scanning library…");
    try {
      const rows = await invoke<Volume[]>("library", { kind });
      gsap.killTweensOf(m);
      m.at = m.target = 0;
      setLibrary(decorate(rows));
      setIndex(0);
      setStatus("");
    } catch (err) {
      setStatus(String(err));
    } finally {
      setBusy(false);
    }
  }
  const [cursor, setIndex] = useState(0);
  const index = mod(cursor);
  const [active, setActive] = useState(false);
  const [entryPage, setEntryPage] = useState<number | undefined>();
  const [cover, setCover] = useState("");
  const nextCheck = useRef(Date.now() + 60000);
  const refreshNeeded = useRef(false);
  useEffect(() => {
    if (busy || active || managing) return;
    let cancelled = false,
      running = false;
    const idle = () =>
      !cancelled &&
      !m.inspecting &&
      !m.reading &&
      start.current.id === -1 &&
      !gsap.isTweening(m);
    async function tick() {
      if (running || !idle()) return;
      running = true;
      try {
        const periodic = Date.now() >= nextCheck.current;
        if (
          !periodic &&
          !refreshNeeded.current &&
          !(await invoke<boolean>("changed"))
        )
          return;
        refreshNeeded.current = true;
        if (!idle()) return;
        const rows = await invoke<Volume[]>("library", {
          kind: periodic ? "scan" : "refresh",
        });
        if (!idle()) return;
        if (periodic) nextCheck.current = Date.now() + 60000;
        refreshNeeded.current = false;
        if (
          rows.length === library.length &&
          rows.every((r, i) => {
            const old = library[i];
            return (
              r.id === old.id &&
              r.available === old.available &&
              r.title === old.title &&
              r.pdf === old.pdf
            );
          })
        )
          return;
        const at = Math.round(m.at);
        const selected = library[modulo(at, library.length || 1)]?.id;
        const target = Math.max(
          0,
          rows.findIndex((r) => r.id === selected),
        );
        m.at = m.target = target;
        setIndex(target);
        setLibrary(decorate(rows));
        setStatus("");
      } catch {
        if (!cancelled) {
          setStatus("Automatic refresh failed. Use Rescan to retry.");
          nextCheck.current = Date.now() + 60000;
          refreshNeeded.current = false;
        }
      } finally {
        running = false;
      }
    }
    const timer = window.setInterval(tick, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [library, busy, active, m, managing]);
  async function remove() {
    if (busy) return;
    setBusy(true);
    try {
      await invoke("update", { id: v.id, position: null });
      const next = library.filter((_, i) => i !== index);
      gsap.killTweensOf(m);
      m.inspecting = false;
      m.open = 0;
      m.yaw = 0.62;
      m.pitch = 0.21;
      m.at = m.target = Math.max(0, Math.min(index, next.length - 1));

      setIndex(m.target);
      setLibrary(next);
      setActive(false);
      setStatus("");
    } catch {
      setStatus("Could not remove this book. Try again.");
    } finally {
      confirmRemoval.current?.close();
      setBusy(false);
    }
  }
  function exitReader() {
    if (!m.reading) return;
    m.reading = false;
    setCover("");
    setEntryPage(undefined);
    tween({ yaw: 0.62, pitch: 0.21 });
  }
  const start = useRef({ x: 0, y: 0, at: 0, yaw: 0, pitch: 0, id: -1 });
  function tween(values: gsap.TweenVars, duration = 0.55) {
    gsap.to(m, {
      ...values,
      duration: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? 0
        : duration,
      ease: "power3.out",
      overwrite: "auto",
      onUpdate: () => {
        m.draw();
        setIndex(Math.round(m.at));
      },
    });
  }
  function go(target: number) {
    if (m.inspecting || !count || busy) return;
    m.target = target;
    tween({ at: target });
  }
  function close() {
    m.inspecting = false;
    setActive(false);
    tween({ open: 0, yaw: 0.62, pitch: 0.21 });
  }
  function inspect(i: number, position?: number) {
    if (busy || !count) return;
    if (m.moved || m.reading) return;
    if (m.inspecting) {
      if (i !== mod(m.target) || m.open < 0.98) return;
      if (!library[i].available) {
        setStatus("Book unavailable. Reconnect the drive and rescan.");
        return;
      }
      m.reading = true;
      const front = library[i].id;
      const yaw = Math.round(m.yaw / (2 * Math.PI)) * 2 * Math.PI;
      tween(
        {
          yaw,
          pitch: 0,
          onComplete: () => {
            if (m.reading) setCover(front);
          },
        },
        0.42,
      );
      return;
    }
    m.inspecting = true;
    setActive(true);
    m.target = position ?? i + count * Math.round((m.at - i) / count);
    tween(
      {
        at: m.target,
        onComplete: () => {
          if (m.inspecting) tween({ open: 1 }, 0.7);
        },
      },
      Math.abs(m.at - m.target) < 0.01 ? 0 : 0.36,
    );
  }
  useEffect(() => {
    let settle: number;
    function wheel(e: WheelEvent) {
      if (managing) return;
      const delta =
        Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!count || e.ctrlKey || m.inspecting || busy || !delta) return;
      clearTimeout(settle);
      const pixels =
        delta * (e.deltaMode === 1 ? 28 : e.deltaMode === 2 ? innerHeight : 1);
      m.target += gsap.utils.clamp(-3, 3, pixels / 115);
      tween({ at: m.target }, 0.32);
      settle = window.setTimeout(() => go(Math.round(m.target)), 135);
    }
    function key(e: KeyboardEvent) {
      if (managing) return;
      if (e.ctrlKey && e.key.toLowerCase() === "f" && !m.inspecting && !busy) {
        e.preventDefault();
        manage(true);
        return;
      }
      if (confirmRemoval.current?.open || busy || !count) return;
      if (m.reading) {
        if (!cover && e.key === "Escape") exitReader();
        return;
      }
      if (e.key === "Escape") close();
      if (e.key === "ArrowLeft") go(Math.round(m.target) - 1);
      if (e.key === "ArrowRight") go(Math.round(m.target) + 1);
      if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) {
        m.moved = false;
        inspect(mod(Math.round(m.target)));
      }
    }
    window.addEventListener("wheel", wheel);
    window.addEventListener("keydown", key);
    return () => {
      clearTimeout(settle);
      window.removeEventListener("wheel", wheel);
      window.removeEventListener("keydown", key);
      gsap.killTweensOf(m);
    };
  }, [m, count, busy, cover, managing]);
  const original = library[index];
  const details = usePreview(original);
  const v = original && {
    ...original,
    title:
      original.custom_title ||
      details?.title ||
      original.embedded_title ||
      original.title,
    author: original.available
      ? original.custom_author ||
        details?.author ||
        original.embedded_author ||
        original.author
      : "Unavailable",
  };
  return (
    <main className={dark ? "dark" : ""}>
      {managing && (
        <Manager
          close={(rows, id, entry) => {
            manage(false);
            if (!rows) return;
            const target = Math.max(
              0,
              rows.findIndex((row) => row.id === (id || original?.id)),
            );
            m.at = m.target = target;
            setIndex(target);
            setLibrary(decorate(rows));
            if (entry !== undefined && id) {
              m.inspecting = true;
              m.reading = true;
              m.open = 1;
              setActive(true);
              setEntryPage(entry);
              setCover(id);
            }
            setStatus("");
          }}
        />
      )}
      <div inert={!!cover || managing} style={{ height: "100%" }}>
        <header>
          <span>Library</span>
          {active ? (
            <div className="tools">
              <button
                disabled={busy || (m.open < 0.98 && index !== mod(m.target))}
                onClick={() => confirmRemoval.current?.showModal()}
              >
                Remove book
              </button>
              <button onClick={close}>× &nbsp; Back to shelf</button>
            </div>
          ) : (
            <div className="tools">
              <span>
                {String(count ? index + 1 : 0).padStart(2, "0")} &nbsp; / &nbsp;{" "}
                {String(count).padStart(2, "0")}
              </span>
              <button
                aria-label="Dark mode"
                aria-pressed={dark}
                onClick={toggle}
              >
                {dark ? "☀ Light" : "☾ Dark"}
              </button>
              <button
                disabled={busy}
                title="Ctrl+F"
                onClick={() => manage(true)}
              >
                Search &amp; manage
              </button>
              <button disabled={busy} onClick={() => add("scan")}>
                Rescan
              </button>
              <button disabled={busy} onClick={() => add("folder")}>
                ＋ Add folder
              </button>
              <button disabled={busy} onClick={() => add("book")}>
                ＋ Add book
              </button>
            </div>
          )}
        </header>
        {(status || prefError) && (
          <div role="status">{status || prefError}</div>
        )}
        {count === 0 ? (
          <div className="empty">
            Your shelf is empty. Add a PDF or EPUB to start reading.
          </div>
        ) : (
          <>
            <section
              onPointerDown={(e) => {
                if (m.reading) return;
                m.moved = false;
                start.current = {
                  x: e.clientX,
                  y: e.clientY,
                  at: m.at,
                  yaw: m.yaw,
                  pitch: m.pitch,
                  id: e.pointerId,
                };
                (e.target as HTMLElement).setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (m.reading) return;
                const s = start.current;
                if (s.id !== e.pointerId) return;
                const dx = e.clientX - s.x,
                  dy = e.clientY - s.y;
                if (Math.hypot(dx, dy) < 5 && !m.moved) return;
                m.moved = true;
                if (m.inspecting)
                  tween(
                    {
                      yaw: s.yaw + dx * 0.01,
                      pitch: gsap.utils.clamp(-1.55, 1.55, s.pitch + dy * 0.01),
                    },
                    0.16,
                  );
                else {
                  m.target = s.at - dx / m.step;
                  tween({ at: m.target }, 0.12);
                }
              }}
              onLostPointerCapture={() => {
                start.current.id = -1;
                if (m.moved && !m.inspecting) go(Math.round(m.target));
              }}
            >
              <Canvas
                frameloop="demand"
                flat
                camera={{ position: [0, 0, 10], fov: 35 }}
                gl={{ antialias: true }}
              >
                <hemisphereLight
                  intensity={1.65}
                  color="#fffaf3"
                  groundColor="#e0d5c6"
                />
                <directionalLight position={[-4, 6, 4]} intensity={2.35} />
                <directionalLight position={[4, 2, -3]} intensity={1.25} />
                <Suspense fallback={null}>
                  <Shelf library={library} motion={m} select={inspect} />
                </Suspense>
              </Canvas>
            </section>
            <footer>
              {!active && (
                <button
                  aria-label="Previous book"
                  onClick={() => go(Math.round(m.target) - 1)}
                >
                  ←
                </button>
              )}
              <div aria-live="polite" key={index}>
                <button
                  className="title"
                  title={label(v)}
                  onClick={() => {
                    m.moved = false;
                    inspect(index);
                  }}
                >
                  {shortTitle(v)}
                </button>
                <small>
                  {active
                    ? "Drag to rotate · Click to read"
                    : (v.author ?? v.artwork?.caption)}
                </small>
              </div>
              {!active && (
                <button
                  aria-label="Next book"
                  onClick={() => go(Math.round(m.target) + 1)}
                >
                  →
                </button>
              )}
            </footer>
          </>
        )}
      </div>
      {v && (
        <dialog
          className="removeDialog"
          ref={confirmRemoval}
          aria-labelledby="removeTitle"
        >
          <h2 id="removeTitle">Remove book?</h2>
          <p>{label(v)}</p>
          <p>
            This hides all identical copies from the shelf. Original files stay
            in place.
          </p>
          <div>
            <button
              disabled={busy}
              onClick={() => confirmRemoval.current?.close()}
            >
              Cancel
            </button>
            <button disabled={busy} onClick={remove}>
              Remove
            </button>
          </div>
        </dialog>
      )}
      {cover && (
        <Reader
          entryPage={entryPage}
          dark={dark}
          prefs={prefs}
          preference={preference}
          prefError={prefError}
          toggle={toggle}
          volume={original}
          displayTitle={v.title}
          cover={cover}
          exit={exitReader}
        />
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
