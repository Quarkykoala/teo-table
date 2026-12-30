/**
 * The Identity Map, alive (spec 009). Things breathe and can be dragged, and one light travels between them.
 * Up to SKY_MAX things every quote is on show, joined by a single line; tapping one shows what it really connects to. Past that it becomes quiet lights, and the map wakes a thought
 * and its neighbours every few seconds.
 *
 * React draws the shapes; one animation loop moves them by writing attributes directly.
 */

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { Pause, Play } from 'lucide-react';
import { MAP_WIDTH, mapLabel, markPath, placeMemory, placeNodes, SKY_MAX, type MapItem } from '../lovemap/layout';

export interface Star extends MapItem {
  rarity: number;
  /** How often it has come up. Things that keep coming back are bigger. */
  mentions?: number;
}

interface LivingMapProps {
  stars: readonly Star[];
  links: ReadonlyArray<readonly [string, string]>;
  title: string;
  selected?: string | null;
  onSelect?: (id: string) => void;
  /** Sits under the map, beside the pause button. */
  children?: ReactNode;
}

interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
  homeX: number;
  homeY: number;
  phase: number;
  bornAt: number;
  /** How far the mark reaches, and where the words under it end. */
  edge: number;
  foot: number;
}

const WANDER_MS = 4200;
const NEWBORN_MS = 9000;
const SPRING = 26;
const DAMPING = 6;
/** Room one label needs, in map units. */
const LABEL_WIDTH = 98;
const LABEL_HEIGHT = 74;
/** At most this many neighbours show their words while the map wanders. */
const WAKE_NEIGHBOURS = 3;

const neighboursOf = (id: string, links: LivingMapProps['links']): string[] =>
  links.flatMap(([a, b]) => (a === id ? [b] : b === id ? [a] : []));

const radiusOf = (star: Star): number =>
  5 + Math.min(1.5, star.rarity) * 1.7 + Math.min(3, (star.mentions ?? 1) - 1) * 1.1;

const LINE_HEIGHT = 16;
const LABEL_TOP = 20;

/** Where a line leaves `a` for `b`: past the mark, or below the words when heading down. */
function leave(a: Body, b: Body, words: boolean): [number, number] {
  if (words && b.y - a.y > 60 && Math.abs(b.x - a.x) < 90) return [a.x, a.y + a.foot];
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return [a.x + ((b.x - a.x) / length) * a.edge, a.y + ((b.y - a.y) / length) * a.edge];
}

const prefersStill = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function LivingMap({ stars, links, title, selected = null, onSelect, children }: LivingMapProps) {
  const glowId = `glow${useId().replace(/\W/g, '')}`;
  const [still, setStill] = useState(prefersStill);
  const [awake, setAwake] = useState<string | null>(null);
  const memory = stars.length > SKY_MAX;
  const { placed, height } = useMemo(() => (memory ? placeMemory(stars) : placeNodes(stars)), [memory, stars]);

  const focus = selected ?? (memory && !still ? awake : null);
  const near = focus === null ? [] : neighboursOf(focus, links);
  const speaking = memory ? (focus === null ? [] : [focus, ...near.slice(0, WAKE_NEIGHBOURS)]) : stars.map((star) => star.id);

  // At rest the sky is one line through everything. Tapping something shows only what it belongs with.
  const threads = useMemo<LivingMapProps['links']>(
    () =>
      memory
        ? links
        : focus !== null
        ? links.filter((link) => link.includes(focus))
        : placed.slice(1).map(({ node }, i): [string, string] => [placed[i].node.id, node.id]),
    [memory, focus, links, placed],
  );

  const svgRef = useRef<SVGSVGElement>(null);
  const bodies = useRef(new Map<string, Body>());
  const starEls = useRef(new Map<string, SVGGElement>());
  const lineEls = useRef(new Map<string, SVGGElement>());
  const drag = useRef<{ id: string; startX: number; startY: number; moved: boolean } | null>(null);
  const scene = { stars, links, threads, height, memory, focus, near, speaking };
  const latest = useRef(scene);
  latest.current = scene;

  /** One step of the physics. `t` is null when the map holds still. */
  const step = (dt: number, t: number | null): void => {
    const { memory: spread, focus: centre, near: close, speaking: shown, links: ties, height: bottom } = latest.current;
    const all = bodies.current;
    const pull = 95 * dt;
    // In the sky layout the homes already keep labels apart.
    for (let i = 0; spread && i < shown.length; i += 1) {
      const a = all.get(shown[i]);
      for (const id of shown.slice(i + 1)) {
        const b = all.get(id);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const overX = LABEL_WIDTH - Math.abs(dx);
        const overY = LABEL_HEIGHT - Math.abs(dy);
        if (overX <= 0 || overY <= 0) continue;
        if (overX / LABEL_WIDTH < overY / LABEL_HEIGHT) {
          const push = Math.sign(dx || 1) * overX * pull;
          a.vx -= push;
          b.vx += push;
        } else {
          const push = Math.sign(dy || 1) * overY * pull;
          a.vy -= push;
          b.vy += push;
        }
      }
    }
    const held = drag.current?.moved ? drag.current.id : null;
    const heldBody = held ? all.get(held) : undefined;
    const centreBody = centre ? all.get(centre) : undefined;
    for (const [id, body] of all) {
      if (id === held) continue;
      let x = body.homeX;
      let y = body.homeY;
      if (t !== null) {
        x += Math.sin(t * 0.6 + body.phase) * 4;
        y += Math.cos(t * 0.47 + body.phase * 1.7) * 4;
      }
      if (centreBody && close.includes(id)) {
        x += (centreBody.x - x) * 0.12;
        y += (centreBody.y - y) * 0.12;
      }
      if (heldBody && held && ties.some(([a, b]) => (a === id && b === held) || (b === id && a === held))) {
        x += (heldBody.x - heldBody.homeX) * 0.35;
        y += (heldBody.y - heldBody.homeY) * 0.35;
      }
      body.vx += ((x - body.x) * SPRING - body.vx * DAMPING) * dt;
      body.vy += ((y - body.y) * SPRING - body.vy * DAMPING) * dt;
      body.x = Math.max(46, Math.min(MAP_WIDTH - 46, body.x + body.vx * dt));
      body.y = Math.max(14, Math.min(bottom - 60, body.y + body.vy * dt));
    }
  };

  const draw = (now: number, t: number | null): void => {
    const { threads: lines, focus: centre, memory: spread, speaking: shown } = latest.current;
    const often = new Map(latest.current.stars.map((star) => [star.id, Math.min(3, (star.mentions ?? 1) - 1)]));
    for (const [id, body] of bodies.current) {
      const el = starEls.current.get(id);
      if (!el) continue;
      el.setAttribute('transform', `translate(${body.x.toFixed(1)} ${body.y.toFixed(1)})`);
      const breath = t === null ? 0.4 : 0.5 + 0.5 * Math.sin(t * 1.5 + body.phase);
      const newborn = t === null ? 0 : Math.max(0, 1 - (now - body.bornAt) / NEWBORN_MS);
      const glow = el.querySelector('.star-glow');
      glow?.setAttribute('r', (13 + 5 * breath + 16 * newborn + (id === centre ? 6 : 0)).toFixed(1));
      glow?.setAttribute('opacity', Math.min(1, 0.2 + 0.3 * breath + newborn + 0.12 * (often.get(id) ?? 0) + (id === centre ? 0.3 : 0)).toFixed(2));
    }
    // One light, passed along the line from each thing to the next.
    const turn = t === null ? -1 : (t * 0.4) % Math.max(1, lines.length);
    lines.forEach(([from, to], i) => {
      const a = bodies.current.get(from);
      const b = bodies.current.get(to);
      const el = lineEls.current.get(`${from} ${to}`);
      if (!a || !b || !el) return;
      const [line, light] = el.children;
      const [x1, y1] = leave(a, b, !spread || shown.includes(from));
      const [x2, y2] = leave(b, a, !spread || shown.includes(to));
      line.setAttribute('x1', x1.toFixed(1));
      line.setAttribute('y1', y1.toFixed(1));
      line.setAttribute('x2', x2.toFixed(1));
      line.setAttribute('y2', y2.toFixed(1));
      const lit = from === centre || to === centre;
      const resting = !spread && centre === null && Math.floor(turn) === i;
      const along = t === null || (!lit && !resting) ? 0 : lit ? (t * 0.45 + i * 0.37) % 1 : turn % 1;
      light.setAttribute('cx', (x1 + (x2 - x1) * along).toFixed(1));
      light.setAttribute('cy', (y1 + (y2 - y1) * along).toFixed(1));
      light.setAttribute('opacity', Math.sin(along * Math.PI).toFixed(2));
    });
  };

  // Runs after every render: new things start where their neighbour is, and drift out from there.
  useLayoutEffect(() => {
    const all = bodies.current;
    const first = all.size === 0;
    const ids = new Set(stars.map((star) => star.id));
    for (const id of all.keys()) if (!ids.has(id)) all.delete(id);
    placed.forEach(({ node, x, y }, i) => {
      const radius = radiusOf(node) * (memory ? 0.8 : 1);
      const edge = radius + 7;
      const foot = radius + LABEL_TOP + mapLabel(node.quote).length * LINE_HEIGHT - 6;
      const body = all.get(node.id);
      if (body) {
        body.edge = edge;
        body.foot = foot;
        body.homeX = x;
        body.homeY = y;
        return;
      }
      const parent = first ? undefined : neighboursOf(node.id, links).map((id) => all.get(id)).find(Boolean);
      all.set(node.id, {
        x: parent?.x ?? x,
        y: parent?.y ?? y,
        vx: 0,
        vy: 0,
        homeX: x,
        homeY: y,
        phase: i * 2.4,
        bornAt: first ? -Infinity : performance.now(),
        edge,
        foot,
      });
    });
    if (still) for (let i = 0; i < 240; i += 1) step(0.03, null);
    draw(performance.now(), still ? null : performance.now() / 1000);
  });

  useEffect(() => {
    if (still) return;
    let frame = 0;
    let before = performance.now();
    const tick = (now: number): void => {
      step(Math.min(0.033, Math.max(0, now - before) / 1000), now / 1000);
      before = now;
      draw(now, now / 1000);
      frame = requestAnimationFrame(tick);
    };
    // Nothing runs while the map is off screen.
    const watcher = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      if (!entry.isIntersecting) return;
      before = performance.now();
      frame = requestAnimationFrame(tick);
    });
    if (svgRef.current) watcher.observe(svgRef.current);
    return () => {
      watcher.disconnect();
      cancelAnimationFrame(frame);
    };
    // step and draw read everything through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [still]);

  useEffect(() => {
    if (!memory || still || selected !== null) return;
    const wander = (): void =>
      setAwake((current) => {
        const { stars: now, links: ties } = latest.current;
        const next = current === null ? [] : neighboursOf(current, ties);
        // Usually one thought leads to the next; now and then something else comes to mind.
        const from = next.length > 0 && Math.random() < 0.8 ? next : now.map((star) => star.id);
        return from[Math.floor(Math.random() * from.length)] ?? null;
      });
    wander();
    const timer = window.setInterval(wander, WANDER_MS);
    return () => window.clearInterval(timer);
  }, [memory, still, selected]);

  const onPointerMove = (event: PointerEvent<SVGGElement>): void => {
    const held = drag.current;
    const body = held && bodies.current.get(held.id);
    const box = svgRef.current?.getBoundingClientRect();
    if (!held || !body || !box) return;
    if (Math.hypot(event.clientX - held.startX, event.clientY - held.startY) > 6) held.moved = true;
    if (!held.moved) return;
    body.x = ((event.clientX - box.left) * MAP_WIDTH) / box.width;
    body.y = ((event.clientY - box.top) * MAP_WIDTH) / box.width;
    body.vx = 0;
    body.vy = 0;
  };
  /** A click still follows a drag; it must not count as a tap. */
  const dragged = useRef(false);
  const letGo = (): void => {
    dragged.current = drag.current?.moved ?? false;
    drag.current = null;
  };

  return (
    <div className="living-map">
      <svg
        ref={svgRef}
        className={memory ? 'star-map is-memory' : 'star-map'}
        viewBox={`0 0 ${MAP_WIDTH} ${height}`}
        role={onSelect ? 'group' : 'img'}
        aria-label={title}
      >
        <defs>
          <radialGradient id={glowId}>
            <stop offset="0" stopColor="var(--color-terracotta)" stopOpacity="0.55" />
            <stop offset="1" stopColor="var(--color-terracotta)" stopOpacity="0" />
          </radialGradient>
        </defs>
        {threads.map(([from, to]) => {
          const key = `${from} ${to}`;
          const lit = from === focus || to === focus;
          return (
            <g
              key={key}
              className={lit ? 'star-thread is-lit' : selected !== null ? 'star-thread is-far' : 'star-thread'}
              ref={(el) => {
                if (el) lineEls.current.set(key, el);
                else lineEls.current.delete(key);
              }}
            >
              <line />
              <circle r={2.2} opacity={0} />
            </g>
          );
        })}
        {placed.map(({ node }) => {
          const radius = radiusOf(node) * (memory ? 0.8 : 1);
          const state = node.id === focus ? ' is-active' : near.includes(node.id) ? ' is-near' : selected !== null ? ' is-far' : '';
          const pick = onSelect && {
            role: 'button',
            tabIndex: 0,
            'aria-pressed': selected === node.id,
            'aria-label': `“${node.quote}”, ${node.category}`,
            onClick: () => {
              if (dragged.current) dragged.current = false;
              else onSelect(node.id);
            },
            onKeyDown: (event: KeyboardEvent) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onSelect(node.id);
              }
            },
            onPointerDown: (event: PointerEvent<SVGGElement>) => {
              dragged.current = false;
              if (still || event.button !== 0) return;
              drag.current = { id: node.id, startX: event.clientX, startY: event.clientY, moved: false };
              event.currentTarget.setPointerCapture(event.pointerId);
            },
            onPointerMove,
            onPointerUp: letGo,
            onPointerCancel: letGo,
          };
          return (
            <g
              key={node.id}
              className={`star${state}${speaking.includes(node.id) ? '' : ' is-quiet'}`}
              ref={(el) => {
                if (el) starEls.current.set(node.id, el);
                else starEls.current.delete(node.id);
              }}
              {...pick}
            >
              {memory ? <circle r={22} fill="transparent" /> : <rect x={-50} y={-24} width={100} height={96} fill="transparent" />}
              <circle className="star-halo" r={radius + 5} />
              <circle className="star-glow" r={18} fill={`url(#${glowId})`} />
              <path className="star-mark" d={markPath(node.category, radius)} fillRule="evenodd" />
              <text textAnchor="middle" fontSize={16}>
                {mapLabel(node.quote).map((line, i) => (
                  <tspan key={i} x={0} y={radius + LABEL_TOP + i * LINE_HEIGHT}>{`${line} `}</tspan>
                ))}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="living-map-foot">
        {children}
        {/* Anything that moves on its own for more than a few seconds needs a way to stop it. */}
        <button
          type="button"
          className="living-map-hold"
          aria-label="Hold still"
          title={still ? 'Let it move' : 'Hold still'}
          aria-pressed={still}
          onClick={() => setStill((value) => !value)}
        >
          {still ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}
