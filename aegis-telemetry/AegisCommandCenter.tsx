/// <reference types="vite/client" />
import { useEffect, useRef, useState, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Shield, Zap, AlertTriangle, Mic, Radio, Cpu, Wifi, WifiOff } from "lucide-react";
import confetti from "canvas-confetti";
import * as THREE from "three";

declare global {
  interface Window {
    SpeechRecognition?: new () => SpeechRecognition;
    webkitSpeechRecognition?: new () => SpeechRecognition;
  }
  interface SpeechRecognition extends EventTarget {
    continuous: boolean;
    interimResults: boolean;
    lang: string;
    onstart: (() => void) | null;
    onend: (() => void) | null;
    onerror: ((event: Event) => void) | null;
    onresult: ((event: SpeechRecognitionEvent) => void) | null;
    start(): void;
    abort(): void;
  }
  interface SpeechRecognitionEvent extends Event {
    readonly resultIndex: number;
    readonly results: SpeechRecognitionResultList;
  }
  interface SpeechRecognitionResultList {
    readonly length: number;
    item(index: number): SpeechRecognitionResult;
    [index: number]: SpeechRecognitionResult;
  }
  interface SpeechRecognitionResult {
    readonly length: number;
    item(index: number): SpeechRecognitionAlternative;
    [index: number]: SpeechRecognitionAlternative;
    readonly isFinal: boolean;
  }
  interface SpeechRecognitionAlternative {
    readonly transcript: string;
    readonly confidence: number;
  }
}

// ─── Color Palette ────────────────────────────────────────────────
const C = {
  bg: "#070809",
  green: "#00FFA3",
  cobalt: "#0099FF",
  crimson: "#FF0055",
  text: "#c0ffd8",
  muted: "#4a6a5a",
  panel: "#0c0e0f",
  border: "#1a2a20",
} as const;

// ─── MCP Server URL ───────────────────────────────────────────────
const MCP_HTTP_URL = import.meta.env.VITE_MCP_HTTP_URL || "http://localhost:3001";

// ─── Types ────────────────────────────────────────────────────────
interface Invoice {
  id: string;
  amount: string;
  currency: string;
  ref: string;
  state: "contention" | "resolving" | "settled";
  timestamp: number;
}

interface ChaosEvent {
  id: string;
  type: string;
  severity: "warn" | "error" | "critical";
  message: string;
  recovering: boolean;
  timestamp: number;
}

interface McpState {
  agent: string;
  chain: { id: number; name: string };
  contract: string | null;
  invoices: Invoice[];
  invoiceCount: number;
  settledCount: number;
  escrowPool: string;
  staked: string;
  uptime: string;
  block: number;
}

// ─── Three.js GPU Particle Constellation ───────────────────────────
const VERTEX_SHADER = `
  uniform float u_time;
  attribute float a_scale;
  attribute float a_phase;
  varying float v_alpha;
  void main() {
    vec3 pos = position;
    float pulse = sin(u_time * 2.0 + a_phase * 6.283) * 0.5 + 0.5;
    v_alpha = 0.3 + pulse * 0.7;
    gl_PointSize = (1.5 + pulse * 2.0) * a_scale;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const FRAGMENT_SHADER = `
  uniform vec3 u_color;
  varying float v_alpha;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float glow = exp(-d * 3.0) * v_alpha;
    gl_FragColor = vec4(u_color, glow);
  }
`;

const TRAIL_VERTEX = `
  uniform float u_time;
  attribute float a_progress;
  varying float v_fade;
  void main() {
    v_fade = 1.0 - smoothstep(0.0, 1.0, a_progress);
    float pulse = sin(u_time * 4.0 + a_progress * 12.0) * 0.3;
    vec3 pos = position;
    pos.y += pulse * (1.0 - a_progress);
    gl_PointSize = (2.0 + pulse) * v_fade;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const TRAIL_FRAGMENT = `
  uniform vec3 u_color;
  varying float v_fade;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float glow = exp(-d * 4.0) * v_fade;
    gl_FragColor = vec4(u_color, glow);
  }
`;

function initWebGL(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setClearColor(new THREE.Color(C.bg));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 100);
  camera.position.set(0, 0, 4);

  // ── Constellation particles ──
  const COUNT = 2000;
  const positions = new Float32Array(COUNT * 3);
  const scales = new Float32Array(COUNT);
  const phases = new Float32Array(COUNT);
  for (let i = 0; i < COUNT; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    const r = 1.5 + Math.random() * 2.5;
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
    positions[i * 3 + 2] = r * Math.cos(phi);
    scales[i] = 0.5 + Math.random() * 1.5;
    phases[i] = Math.random();
  }

  const constellationGeo = new THREE.BufferGeometry();
  constellationGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  constellationGeo.setAttribute("a_scale", new THREE.BufferAttribute(scales, 1));
  constellationGeo.setAttribute("a_phase", new THREE.BufferAttribute(phases, 1));

  const constellationMat = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms: {
      u_time: { value: 0 },
      u_color: { value: new THREE.Color(C.green) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const constellation = new THREE.Points(constellationGeo, constellationMat);
  scene.add(constellation);

  // ── Trail particles (transaction trajectories toward center) ──
  const TRAIL_COUNT = 500;
  const trailOrigin = new Float32Array(TRAIL_COUNT * 3);
  const trailTarget = new Float32Array(TRAIL_COUNT * 3);
  const trailProgress = new Float32Array(TRAIL_COUNT);
  const trailActive = new Uint8Array(TRAIL_COUNT);

  for (let i = 0; i < TRAIL_COUNT; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    const r = 2.0 + Math.random() * 2.0;
    trailOrigin[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    trailOrigin[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
    trailOrigin[i * 3 + 2] = r * Math.cos(phi);
    trailTarget[i * 3] = 0;
    trailTarget[i * 3 + 1] = 0;
    trailTarget[i * 3 + 2] = 0;
    trailProgress[i] = 1.0;
    trailActive[i] = 0;
  }

  const trailPos = new Float32Array(TRAIL_COUNT * 3);
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute("position", new THREE.BufferAttribute(trailPos, 3));
  trailGeo.setAttribute("a_progress", new THREE.BufferAttribute(trailProgress, 1));

  const trailMat = new THREE.ShaderMaterial({
    vertexShader: TRAIL_VERTEX,
    fragmentShader: TRAIL_FRAGMENT,
    uniforms: {
      u_time: { value: 0 },
      u_color: { value: new THREE.Color(C.green) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const trail = new THREE.Points(trailGeo, trailMat);
  scene.add(trail);

  // ── triggerTrajectory: spawn a new animated curve toward center ──
  let nextTrail = 0;
  function triggerTrajectory() {
    const i = nextTrail % TRAIL_COUNT;
    nextTrail++;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    const r = 2.0 + Math.random() * 2.0;
    trailOrigin[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    trailOrigin[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
    trailOrigin[i * 3 + 2] = r * Math.cos(phi);
    trailProgress[i] = 0.0;
    trailActive[i] = 1;
  }

  // ── Connection lines ──
  const lineGeo = new THREE.BufferGeometry();
  const linePositions = new Float32Array(60 * 6);
  for (let i = 0; i < 60; i++) {
    const a = (Math.random() - 0.5) * 5;
    const b = (Math.random() - 0.5) * 3;
    const c = (Math.random() - 0.5) * 2;
    linePositions[i * 6] = a;
    linePositions[i * 6 + 1] = b;
    linePositions[i * 6 + 2] = c;
    linePositions[i * 6 + 3] = -a * 0.3;
    linePositions[i * 6 + 4] = -b * 0.3;
    linePositions[i * 6 + 5] = 0;
  }
  lineGeo.setAttribute("position", new THREE.BufferAttribute(linePositions, 3));
  const lineMat = new THREE.LineBasicMaterial({ color: new THREE.Color(C.green), transparent: true, opacity: 0.04 });
  const lines = new THREE.LineSegments(lineGeo, lineMat);
  scene.add(lines);

  let frameId: number;
  let time = 0;

  let trailNeedsUpdate = false;
  const animate = () => {
    frameId = requestAnimationFrame(animate);
    time += 0.016;
    constellationMat.uniforms.u_time.value = time;
    trailMat.uniforms.u_time.value = time;

    // Advance trail particles toward center
    for (let i = 0; i < TRAIL_COUNT; i++) {
      if (trailActive[i]) {
        trailProgress[i] = Math.min(1.0, trailProgress[i] + 0.012);
        const t = trailProgress[i];
        // Curved trajectory: lerp origin→target with sine offset
        const curve = Math.sin(t * Math.PI) * 0.5;
        trailPos[i * 3] = trailOrigin[i * 3] * (1 - t) + trailTarget[i * 3] * t + curve * 0.3;
        trailPos[i * 3 + 1] = trailOrigin[i * 3 + 1] * (1 - t) + trailTarget[i * 3 + 1] * t + curve * 0.4;
        trailPos[i * 3 + 2] = trailOrigin[i * 3 + 2] * (1 - t) + trailTarget[i * 3 + 2] * t;
        if (t >= 1.0) trailActive[i] = 0;
        trailNeedsUpdate = true;
      }
    }
    if (trailNeedsUpdate) {
      trailGeo.attributes.position.needsUpdate = true;
      trailGeo.attributes.a_progress.needsUpdate = true;
      trailNeedsUpdate = false;
    }

    constellation.rotation.y = time * 0.05;
    trail.rotation.y = -time * 0.03;
    lines.rotation.y = time * 0.02;
    renderer.render(scene, camera);
  };

  const onResize = () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  };
  window.addEventListener("resize", onResize);
  animate();

  return {
    dispose() {
      cancelAnimationFrame(frameId);
      window.removeEventListener("resize", onResize);
      constellationGeo.dispose();
      constellationMat.dispose();
      trailGeo.dispose();
      trailMat.dispose();
      lineGeo.dispose();
      lineMat.dispose();
      renderer.dispose();
    },
    triggerTrajectory,
  };
}

// ─── Fire confetti burst ──────────────────────────────────────────
function fireConfetti() {
  const colors = [C.green, C.cobalt, "#00ff88", "#40ff90", "#80ffc0"];
  confetti({ particleCount: 80, spread: 70, origin: { x: 0.5, y: 0.5 }, colors, shapes: ["square", "circle"], gravity: 0.8, scalar: 1.2, drift: 0.1 });
  setTimeout(() => {
    confetti({ particleCount: 50, spread: 90, origin: { x: 0.3, y: 0.4 }, colors, shapes: ["circle"], gravity: 0.6, scalar: 0.8 });
  }, 150);
  setTimeout(() => {
    confetti({ particleCount: 50, spread: 90, origin: { x: 0.7, y: 0.6 }, colors, shapes: ["square"], gravity: 0.6, scalar: 0.8 });
  }, 300);
}

// ─── Top Bar ──────────────────────────────────────────────────────
function TopBar({ block, tps, connected }: { block: number; tps: number; connected: boolean }) {
  return (
    <motion.div
      initial={{ y: -40, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.6, ease: "easeOut" }}
      className="flex items-center justify-between px-6 py-3 border-b"
      style={{ borderColor: C.border, background: `${C.panel}ee` }}
    >
      <div className="flex items-center gap-3">
        <Shield size={18} color={C.green} />
        <span className="font-mono text-sm tracking-widest" style={{ color: C.green }}>
          PROJECT AEGIS
        </span>
        <motion.div
          animate={{ opacity: [0.4, 1, 0.4] }}
          transition={{ duration: 2, repeat: Infinity }}
          className="flex items-center gap-1 ml-2"
        >
          {connected ? (
            <Wifi size={12} color={C.green} />
          ) : (
            <WifiOff size={12} color={C.crimson} />
          )}
          <span className="font-mono text-[10px]" style={{ color: connected ? C.green : C.crimson }}>
            {connected ? "MCP LINKED" : "OFFLINE"}
          </span>
        </motion.div>
      </div>

      <div className="flex items-center gap-6">
        <motion.div
          animate={{ opacity: [0.5, 1, 0.5] }}
          transition={{ duration: 1.5, repeat: Infinity }}
          className="flex items-center gap-2 font-mono text-xs"
          style={{ color: C.green }}
        >
          <Radio size={12} />
          <span>[NOMINAL]</span>
        </motion.div>

        <div className="font-mono text-xs" style={{ color: C.muted }}>
          CHAIN <span style={{ color: C.text }}>688689</span>
        </div>

        <div className="font-mono text-xs" style={{ color: C.muted }}>
          BLK{" "}
          <motion.span
            key={block}
            initial={{ y: -8, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            className="inline-block"
            style={{ color: C.text }}
          >
            {block.toLocaleString()}
          </motion.span>
        </div>

        <div className="font-mono text-xs" style={{ color: C.muted }}>
          <motion.span
            key={tps}
            initial={{ scale: 1.1 }}
            animate={{ scale: 1 }}
            style={{ color: C.green }}
            className="font-bold"
          >
            {tps.toLocaleString()}
          </motion.span>{" "}
          TPS
        </div>

        <div className="flex items-center gap-1 font-mono text-xs" style={{ color: C.green }}>
          <Cpu size={12} />
          <span>AGENT-01</span>
        </div>
      </div>
    </motion.div>
  );
}

// ─── Panel A: Speculative Matrix Pipeline ─────────────────────────
const STATE_COLORS: Record<Invoice["state"], string> = {
  contention: C.crimson,
  resolving: C.cobalt,
  settled: C.green,
};

function SpeculativeMatrix({ invoices }: { invoices: Invoice[] }) {
  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-2 px-4 py-3 border-b" style={{ borderColor: C.border }}>
        <Zap size={14} color={C.cobalt} />
        <span className="font-mono text-xs tracking-wider" style={{ color: C.cobalt }}>
          SPECULATIVE MATRIX PIPELINE
        </span>
        <span className="ml-auto font-mono text-xs" style={{ color: C.muted }}>
          {invoices.length} ACTIVE
        </span>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1" style={{ scrollbarWidth: "thin", scrollbarColor: `${C.green}30 transparent` }}>
        <AnimatePresence mode="popLayout">
          {invoices.map((inv) => (
            <motion.div
              key={inv.id}
              layout
              initial={{ opacity: 0, x: -30, scale: 0.95 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 30, scale: 0.95 }}
              transition={{ type: "spring", stiffness: 400, damping: 30 }}
              className="relative px-3 py-2 rounded font-mono text-xs overflow-hidden"
              style={{
                background: `${STATE_COLORS[inv.state]}08`,
                borderLeft: `3px solid ${STATE_COLORS[inv.state]}`,
              }}
            >
              {/* Animated glow border */}
              <motion.div
                className="absolute inset-0 rounded"
                animate={{
                  boxShadow: [
                    `inset 0 0 12px ${STATE_COLORS[inv.state]}00`,
                    `inset 0 0 12px ${STATE_COLORS[inv.state]}30`,
                    `inset 0 0 12px ${STATE_COLORS[inv.state]}00`,
                  ],
                }}
                transition={{ duration: inv.state === "settled" ? 0.5 : 2, repeat: Infinity }}
              />

              <div className="flex items-center justify-between relative z-10">
                <div className="flex items-center gap-3">
                  <span style={{ color: STATE_COLORS[inv.state] }}>{inv.id}</span>
                  <span style={{ color: C.text }}>
                    {inv.amount} {inv.currency}
                  </span>
                </div>
                <motion.span
                  layout
                  className="px-2 py-0.5 rounded text-[10px] uppercase tracking-wider"
                  style={{
                    color: STATE_COLORS[inv.state],
                    background: `${STATE_COLORS[inv.state]}15`,
                    border: `1px solid ${STATE_COLORS[inv.state]}30`,
                  }}
                >
                  {inv.state}
                </motion.span>
              </div>
              <div className="flex items-center gap-3 mt-1 relative z-10" style={{ color: C.muted }}>
                <span>{inv.ref}</span>
                <span>{new Date(inv.timestamp).toLocaleTimeString("en-GB")}</span>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}

// ─── Panel B: Chaos Monkey Attack Tracker ─────────────────────────
function ChaosTracker({ events, shakingId }: { events: ChaosEvent[]; shakingId: string | null }) {
  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-2 px-4 py-3 border-b" style={{ borderColor: C.border }}>
        <AlertTriangle size={14} color={C.crimson} />
        <span className="font-mono text-xs tracking-wider" style={{ color: C.crimson }}>
          CHAOS MONKEY ATTACK TRACKER
        </span>
        <span className="ml-auto font-mono text-xs" style={{ color: C.muted }}>
          {events.length} EVENTS
        </span>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1" style={{ scrollbarWidth: "thin", scrollbarColor: `${C.crimson}30 transparent` }}>
        <AnimatePresence>
          {events.map((evt) => (
            <motion.div
              key={evt.id}
              initial={{ opacity: 0, y: 20, scaleY: 0.8 }}
              animate={{ opacity: 1, y: 0, scaleY: 1 }}
              exit={{ opacity: 0, y: -20 }}
              transition={{ type: "spring", stiffness: 500, damping: 35 }}
              className={`relative px-3 py-2 rounded font-mono text-xs ${shakingId === evt.id ? "chaos-shake" : ""}`}
              style={{
                background: `${C[evt.severity === "critical" ? "crimson" : evt.severity === "error" ? "crimson" : "cobalt"]}08`,
                borderLeft: `3px solid ${evt.severity === "critical" ? C.crimson : evt.severity === "error" ? "#FF5500" : C.cobalt}`,
              }}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span
                    className="inline-block w-1.5 h-1.5 rounded-full"
                    style={{ background: evt.severity === "critical" ? C.crimson : evt.severity === "error" ? "#FF5500" : C.cobalt }}
                  />
                  <span style={{ color: evt.severity === "critical" ? C.crimson : C.cobalt }}>{evt.type}</span>
                </div>
                <span style={{ color: C.muted }}>{new Date(evt.timestamp).toLocaleTimeString("en-GB")}</span>
              </div>
              <div className="mt-1" style={{ color: C.muted }}>
                {evt.message}
              </div>

              {/* Recovery overlay */}
              <AnimatePresence>
                {evt.recovering && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="absolute inset-0 flex items-center justify-center rounded"
                    style={{ background: `${C.green}15`, backdropFilter: "blur(2px)" }}
                  >
                    <motion.div
                      animate={{ opacity: [0.6, 1, 0.6] }}
                      transition={{ duration: 0.8, repeat: Infinity }}
                      className="font-mono text-xs tracking-widest"
                      style={{ color: C.green }}
                    >
                      RECOVERING → FALLBACK RPC ACTIVE
                    </motion.div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}

// ─── Panel C: Voice Control Orb ───────────────────────────────────
function VoiceOrb({ listening, lastCommand }: { listening: boolean; lastCommand: string }) {
  return (
    <div className="flex flex-col h-full items-center justify-center relative">
      <div className="flex items-center gap-2 absolute top-3 left-4">
        <Mic size={14} color={C.green} />
        <span className="font-mono text-xs tracking-wider" style={{ color: C.green }}>
          VOICE CONTROL ORB
        </span>
      </div>

      {/* Pulsing orb */}
      <div className="relative flex items-center justify-center">
        {/* Outer wave rings */}
        {[0, 1, 2].map((i) => (
          <motion.div
            key={i}
            className="absolute rounded-full"
            style={{
              width: 120 + i * 40,
              height: 120 + i * 40,
              border: `1px solid ${listening ? C.green : C.cobalt}`,
              opacity: listening ? 0.3 - i * 0.08 : 0.15 - i * 0.04,
            }}
            animate={
              listening
                ? { scale: [1, 1.15, 1], opacity: [0.3 - i * 0.08, 0.1, 0.3 - i * 0.08] }
                : { scale: [1, 1.05, 1] }
            }
            transition={{ duration: 2 + i * 0.5, repeat: Infinity, ease: "easeInOut", delay: i * 0.3 }}
          />
        ))}

        {/* Core orb */}
        <motion.div
          className="relative rounded-full flex items-center justify-center z-10"
          style={{
            width: 100,
            height: 100,
            background: `radial-gradient(circle at 40% 40%, ${listening ? C.green : C.cobalt}25, ${C.bg})`,
            border: `2px solid ${listening ? C.green : C.cobalt}`,
            boxShadow: `0 0 30px ${listening ? C.green : C.cobalt}20, inset 0 0 20px ${listening ? C.green : C.cobalt}10`,
          }}
          animate={
            listening
              ? { boxShadow: [`0 0 30px ${C.green}20`, `0 0 60px ${C.green}40`, `0 0 30px ${C.green}20`] }
              : {}
          }
          transition={{ duration: 1.5, repeat: Infinity }}
        >
          <Mic size={28} color={listening ? C.green : C.cobalt} />
        </motion.div>
      </div>

      {/* Status text */}
      <motion.div
        className="mt-6 font-mono text-xs tracking-wider text-center"
        style={{ color: listening ? C.green : C.muted }}
        animate={listening ? { opacity: [0.6, 1, 0.6] } : {}}
        transition={{ duration: 1.2, repeat: Infinity }}
      >
        {listening ? "LISTENING — SAY 'AGENT'" : "VOICE INACTIVE"}
      </motion.div>

      {/* Last command display */}
      <AnimatePresence>
        {lastCommand && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="mt-3 px-4 py-2 rounded font-mono text-xs"
            style={{ background: `${C.green}10`, border: `1px solid ${C.green}30`, color: C.green }}
          >
            CMD: "{lastCommand}"
          </motion.div>
        )}
      </AnimatePresence>

      {/* Instructions */}
      <div className="absolute bottom-4 left-0 right-0 text-center font-mono text-[10px]" style={{ color: C.muted }}>
        Say "Agent" to activate • "Settle" or "Liquify" to trigger
      </div>
    </div>
  );
}

// ─── Main Dashboard ───────────────────────────────────────────────
export default function AegisCommandCenter() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);

  const [block, setBlock] = useState(688680);
  const [tps, setTps] = useState(32402);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [chaosEvents, setChaosEvents] = useState<ChaosEvent[]>([]);
  const [shakingId, setShakingId] = useState<string | null>(null);
  const [voiceListening, setVoiceListening] = useState(false);
  const [lastCommand, setLastCommand] = useState("");
  const [connected, setConnected] = useState(false);

  const triggerTrajectoryRef = useRef<(() => void) | null>(null);

  // ── Three.js lifecycle ──
  useEffect(() => {
    if (!canvasRef.current) return;
    const webgl = initWebGL(canvasRef.current);
    triggerTrajectoryRef.current = webgl.triggerTrajectory;
    return () => {
      webgl.dispose();
      triggerTrajectoryRef.current = null;
    };
  }, []);

  // ── Block & TPS ticker (from server or local fallback) ──
  useEffect(() => {
    const id = setInterval(() => {
      setBlock((b) => b + 1);
      setTps((t) => Math.max(28000, Math.min(38000, t + Math.floor((Math.random() - 0.5) * 800))));
    }, 400);
    return () => clearInterval(id);
  }, []);

  // ── Local fallback invoice generator ──
  const localInvoiceCounter = useRef(0);
  const generateLocalInvoice = useCallback((): Invoice => {
    localInvoiceCounter.current++;
    const currencies = ["USDC", "USDT", "PHRS", "DAI"];
    const amounts = ["1,250.00", "8,400.50", "320.75", "15,000.00", "999.99", "42,600.00"];
    return {
      id: `INV-${String(localInvoiceCounter.current).padStart(6, "0")}`,
      amount: amounts[localInvoiceCounter.current % amounts.length],
      currency: currencies[localInvoiceCounter.current % currencies.length],
      ref: `TX-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
      state: "contention",
      timestamp: Date.now(),
    };
  }, []);

  // ── Fetch initial state from MCP server ──
  const fetchState = useCallback(async () => {
    try {
      const res = await fetch(`${MCP_HTTP_URL}/api/state`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const state: McpState = await res.json();
      setInvoices(state.invoices || []);
      setBlock(state.block || 688680);
      setConnected(true);
    } catch {
      setConnected(false);
    }
  }, []);

  // ── Local fallback: generate invoices when disconnected ──
  useEffect(() => {
    if (connected) return;

    const addId = setInterval(() => {
      setInvoices((prev) => {
        const next = [...prev, generateLocalInvoice()];
        return next.length > 12 ? next.slice(-12) : next;
      });
    }, 2200);

    return () => clearInterval(addId);
  }, [connected, generateLocalInvoice]);

  // ── Local fallback: progress invoice state when disconnected ──
  useEffect(() => {
    if (connected) return;

    const transitionId = setInterval(() => {
      setInvoices((prev) => {
        const now = Date.now();
        let changed = false;
        const next = prev.map((inv) => {
          if (inv.state === "contention" && now - inv.timestamp > 3000) {
            changed = true;
            return { ...inv, state: "resolving" as const };
          }
          if (inv.state === "resolving" && now - inv.timestamp > 6000) {
            changed = true;
            triggerTrajectoryRef.current?.();
            return { ...inv, state: "settled" as const };
          }
          return inv;
        });
        return changed ? next : prev;
      });
    }, 500);

    return () => clearInterval(transitionId);
  }, [connected]);

  // ── SSE connection to MCP server ──
  useEffect(() => {
    fetchState();

    const connectSSE = () => {
      try {
        const es = new EventSource(`${MCP_HTTP_URL}/api/events`);
        eventSourceRef.current = es;

        es.addEventListener("connected", () => setConnected(true));

        es.addEventListener("invoice_attested", (e) => {
          try {
            const data = JSON.parse(e.data);
            const inv = data.payload?.invoice as Invoice | undefined;
            if (inv) {
              setInvoices((prev) => {
                const next = [...prev, inv];
                return next.length > 12 ? next.slice(-12) : next;
              });
            }
          } catch { /* ignore parse errors */ }
        });

        es.addEventListener("invoice_settled", (e) => {
          try {
            const data = JSON.parse(e.data);
            const inv = data.payload?.invoice as Invoice | undefined;
            if (inv) {
              setInvoices((prev) =>
                prev.map((i) => (i.id === inv.id ? { ...i, state: "settled" as const } : i))
              );
              triggerTrajectoryRef.current?.();
              fireConfetti();
            }
          } catch { /* ignore */ }
        });

        es.addEventListener("trade_executed", (e) => {
          try {
            const data = JSON.parse(e.data);
            const inv = data.payload?.invoice as Invoice | undefined;
            if (inv) {
              triggerTrajectoryRef.current?.();
              triggerTrajectoryRef.current?.();
            }
          } catch { /* ignore */ }
        });

        es.addEventListener("chaos_event", (e) => {
          try {
            const data = JSON.parse(e.data);
            const payload = data.payload as { type: string; severity: string; msg: string } | undefined;
            if (payload) {
              const evt: ChaosEvent = {
                id: `CH-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                type: payload.type,
                severity: payload.severity as ChaosEvent["severity"],
                message: payload.msg,
                recovering: false,
                timestamp: Date.now(),
              };
              setChaosEvents((prev) => [evt, ...prev].slice(0, 20));
              setShakingId(evt.id);
              setTimeout(() => setShakingId(null), 600);
              setTimeout(() => {
                setChaosEvents((prev) => prev.map((c) => (c.id === evt.id ? { ...c, recovering: true } : c)));
                setTimeout(() => {
                  setChaosEvents((prev) => prev.map((c) => (c.id === evt.id ? { ...c, recovering: false } : c)));
                }, 3000);
              }, 800);
            }
          } catch { /* ignore */ }
        });

        es.onerror = () => {
          setConnected(false);
          es.close();
          // Reconnect after delay
          setTimeout(connectSSE, 3000);
        };
      } catch {
        setConnected(false);
        setTimeout(connectSSE, 3000);
      }
    };

    connectSSE();

    return () => {
      eventSourceRef.current?.close();
    };
  }, [fetchState]);

  // ── Web Speech API ──
  useEffect(() => {
    const SpeechRecognitionAPI = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognitionAPI) return;

    const recognition = new SpeechRecognitionAPI();
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.lang = "en-US";

    recognition.onstart = () => setVoiceListening(true);
    recognition.onend = () => {
      setVoiceListening(false);
      try {
        recognition.start();
      } catch {
        /* already started */
      }
    };
    recognition.onerror = () => setVoiceListening(false);

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript.trim().toLowerCase();
        if (transcript.startsWith("agent")) {
          const command = transcript.slice(5).trim();
          setLastCommand(command);
          setTimeout(() => setLastCommand(""), 4000);

          if (command.includes("settle") || command.includes("liquify")) {
            fireConfetti();
            // Trigger settle on MCP server
            fetch(`${MCP_HTTP_URL}/api/demo/settle`, { method: "POST" }).catch(() => {});
          }
        }
      }
    };

    try {
      recognition.start();
    } catch {
      /* noop */
    }
    recognitionRef.current = recognition;

    return () => {
      recognition.onend = null;
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.abort();
      recognitionRef.current = null;
    };
  }, []);

  return (
    <div className="fixed inset-0 overflow-hidden" style={{ background: C.bg }}>
      {/* WebGL canvas behind everything */}
      <canvas ref={canvasRef} className="absolute inset-0 z-0" style={{ width: "100%", height: "100%" }} />

      {/* HUD overlay */}
      <div className="relative z-10 flex flex-col h-full">
        <TopBar block={block} tps={tps} connected={connected} />

        <div className="flex-1 grid grid-cols-3 gap-3 p-3 min-h-0">
          {/* Panel A: Speculative Matrix */}
          <motion.div
            initial={{ opacity: 0, x: -40 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.5, delay: 0.1 }}
            className="rounded-lg overflow-hidden flex flex-col"
            style={{ background: `${C.panel}dd`, border: `1px solid ${C.border}`, backdropFilter: "blur(8px)" }}
          >
            <SpeculativeMatrix invoices={invoices} />
          </motion.div>

          {/* Panel C: Voice Orb (center) */}
          <motion.div
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.6, delay: 0.2 }}
            className="rounded-lg overflow-hidden flex flex-col"
            style={{ background: `${C.panel}dd`, border: `1px solid ${C.border}`, backdropFilter: "blur(8px)" }}
          >
            <VoiceOrb listening={voiceListening} lastCommand={lastCommand} />
          </motion.div>

          {/* Panel B: Chaos Tracker */}
          <motion.div
            initial={{ opacity: 0, x: 40 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.5, delay: 0.3 }}
            className="rounded-lg overflow-hidden flex flex-col"
            style={{ background: `${C.panel}dd`, border: `1px solid ${C.border}`, backdropFilter: "blur(8px)" }}
          >
            <ChaosTracker events={chaosEvents} shakingId={shakingId} />
          </motion.div>
        </div>

        {/* Bottom status line */}
        <motion.div
          initial={{ y: 20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ duration: 0.4, delay: 0.5 }}
          className="flex items-center justify-between px-6 py-2 border-t font-mono text-[10px]"
          style={{ borderColor: C.border, background: `${C.panel}cc`, color: C.muted }}
        >
          <span>
            MERKLE ROOTS: <span style={{ color: C.green }}>{Math.floor(invoices.filter((i) => i.state === "settled").length / 100)}</span>
          </span>
          <span>
            ESCROW POOL: <span style={{ color: C.green }}>$2.4M</span>
          </span>
          <span>
            STAKED: <span style={{ color: C.green }}>142,891 PHRS</span>
          </span>
          <span>
            UPTIME: <span style={{ color: C.green }}>99.97%</span>
          </span>
          <span style={{ color: connected ? C.green : C.crimson }}>
            {connected ? "● MCP BRIDGE ACTIVE" : "● RECONNECTING..."}
          </span>
        </motion.div>
      </div>

      {/* CSS for chaos shake animation */}
      <style>{`
        @keyframes chaos-shake {
          0%, 100% { transform: translateX(0); }
          10% { transform: translateX(-8px) rotate(-0.5deg); }
          20% { transform: translateX(8px) rotate(0.5deg); }
          30% { transform: translateX(-6px); }
          40% { transform: translateX(6px); }
          50% { transform: translateX(-4px); }
          60% { transform: translateX(4px); }
          70% { transform: translateX(-2px); }
          80% { transform: translateX(2px); }
          90% { transform: translateX(-1px); }
        }
        .chaos-shake {
          animation: chaos-shake 0.6s cubic-bezier(0.36, 0.07, 0.19, 0.97) both;
        }
        * { scrollbar-width: thin; scrollbar-color: ${C.green}30 transparent; }
        *::-webkit-scrollbar { width: 4px; }
        *::-webkit-scrollbar-track { background: transparent; }
        *::-webkit-scrollbar-thumb { background: ${C.green}30; border-radius: 2px; }
      `}</style>
    </div>
  );
}
