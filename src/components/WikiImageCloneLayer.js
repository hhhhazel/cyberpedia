"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export const FLYSWATTER_CURSOR_IDLE = "/public/images/flyswatter.gif";
export const FLYSWATTER_CURSOR_SWING = "/public/images/flyswatter-swing.gif";
export const WIKI_IMAGE_CLONE_MAX = 60;
const WIKI_IMAGE_COUNT = 63;
const MIN_LONG_EDGE = 22;
const MAX_LONG_EDGE = 34;
const IMAGE_CLONE_PACE_MS = 1000;
const SPAWN_IMMUNITY_MS = IMAGE_CLONE_PACE_MS;
const MIN_SPEED = 1.35;
const MAX_SPEED = 2.35;
const HERD_MAX_SPEED = 1.85;
const REPEL_RADIUS = 130;
const REPEL_STRENGTH = 0.42;
const SWATT_RADIUS = 110;
const SWATT_KILL_MIN = 3;
const SWATT_KILL_MAX = 4;
const SWING_GIF_MS = 650;
const IMAGE_CLONE_CONTROL_PAD = 48;
const FRAME_MS = 1000 / 60;

function isPointerNearImageCloneControl(clientX, clientY) {
  if (typeof document === "undefined") {
    return false;
  }

  const button = document.getElementById("wiki-image-clone-toggle");

  if (!button) {
    return false;
  }

  const rect = button.getBoundingClientRect();

  return (
    clientX >= rect.left - IMAGE_CLONE_CONTROL_PAD &&
    clientX <= rect.right + IMAGE_CLONE_CONTROL_PAD &&
    clientY >= rect.top - IMAGE_CLONE_CONTROL_PAD &&
    clientY <= rect.bottom + IMAGE_CLONE_CONTROL_PAD
  );
}

function getWikiPreviewImagePath(index) {
  return "/wiki/show (" + index + ").png";
}

function randomWikiImageIndex() {
  return 1 + Math.floor(Math.random() * WIKI_IMAGE_COUNT);
}

function clampVelocity(vx, vy) {
  const speed = Math.hypot(vx, vy) || MIN_SPEED;
  const target = MIN_SPEED + Math.random() * (MAX_SPEED - MIN_SPEED);
  const scale = target / speed;

  return {
    vx: vx * scale,
    vy: vy * scale
  };
}

function clampHerdVelocity(vx, vy) {
  const speed = Math.hypot(vx, vy) || 0.01;

  if (speed <= HERD_MAX_SPEED) {
    return { vx: vx, vy: vy };
  }

  const scale = HERD_MAX_SPEED / speed;

  return {
    vx: vx * scale,
    vy: vy * scale
  };
}

function randomDownwardVelocity() {
  return {
    vx: (Math.random() - 0.5) * 0.45,
    vy: 2.25 + Math.random() * 0.85
  };
}

function inheritVelocity(source) {
  return clampVelocity(
    source.vx + (Math.random() - 0.5) * 0.22,
    source.vy + (Math.random() - 0.5) * 0.22
  );
}

function averageVelocity(a, b) {
  return clampVelocity((a.vx + b.vx) / 2, (a.vy + b.vy) / 2);
}

function loadSpriteMetrics(src) {
  return new Promise(function (resolve, reject) {
    const img = new Image();

    img.onload = function () {
      const naturalWidth = img.naturalWidth || 1;
      const naturalHeight = img.naturalHeight || 1;
      const longEdge = Math.max(naturalWidth, naturalHeight);
      const targetLong =
        MIN_LONG_EDGE + Math.random() * (MAX_LONG_EDGE - MIN_LONG_EDGE);
      const scale = targetLong / longEdge;

      resolve({
        src: src,
        width: naturalWidth * scale,
        height: naturalHeight * scale
      });
    };

    img.onerror = reject;
    img.src = src;
  });
}

function boxesOverlap(a, b) {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

function separateSprites(a, b) {
  const overlapX =
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const overlapY =
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);

  if (overlapX <= 0 || overlapY <= 0) {
    return;
  }

  if (overlapX < overlapY) {
    const push = overlapX / 2 + 1;

    if (a.x <= b.x) {
      a.x -= push;
      b.x += push;
    } else {
      a.x += push;
      b.x -= push;
    }

    a.vx = -Math.abs(a.vx);
    b.vx = Math.abs(b.vx);
  } else {
    const push = overlapY / 2 + 1;

    if (a.y <= b.y) {
      a.y -= push;
      b.y += push;
    } else {
      a.y += push;
      b.y -= push;
    }

    a.vy = -Math.abs(a.vy);
    b.vy = Math.abs(b.vy);
  }
}

function placementForEdgeClone(source, edge, viewportWidth, viewportHeight) {
  const gap = Math.max(source.width, source.height) + 10;

  if (edge === "bottom") {
    const goLeft = Math.random() < 0.5;
    const x = goLeft
      ? Math.max(0, source.x - gap)
      : Math.min(viewportWidth - source.width, source.x + gap);

    return {
      x: x,
      y: Math.max(0, source.y - source.height - 8),
      velocity: clampVelocity(
        goLeft ? -MIN_SPEED * 0.7 : MIN_SPEED * 0.7,
        -MIN_SPEED * 0.55
      )
    };
  }

  if (edge === "left") {
    return {
      x: Math.min(viewportWidth - source.width, source.x + gap),
      y: source.y,
      velocity: clampVelocity(MIN_SPEED * 0.75, (Math.random() - 0.5) * 0.35)
    };
  }

  return {
    x: Math.max(0, source.x - gap),
    y: source.y,
    velocity: clampVelocity(-MIN_SPEED * 0.75, (Math.random() - 0.5) * 0.35)
  };
}

export default function WikiImageCloneLayer({ cloning, onCountChange }) {
  const [sprites, setSprites] = useState([]);
  const [swatterVisible, setSwatterVisible] = useState(false);
  const [swatterPos, setSwatterPos] = useState({ x: 0, y: 0 });
  const [isSwatterSwing, setIsSwatterSwing] = useState(false);
  const [swatterSwingKey, setSwatterSwingKey] = useState(0);
  const spritesRef = useRef([]);
  const frameRef = useRef(null);
  const cloningRef = useRef(cloning);
  const spriteIdRef = useRef(0);
  const lastGlobalCloneAtRef = useRef(0);
  const lastFrameTimeRef = useRef(0);
  const swingTimeoutRef = useRef(null);
  const swatterModeRef = useRef(false);
  const mouseRef = useRef({
    x: 0,
    y: 0,
    lastX: 0,
    lastY: 0,
    active: false
  });

  function syncSprites(nextSprites, notifyCount) {
    spritesRef.current = nextSprites;
    setSprites(nextSprites);
    updateSwatterActiveState(nextSprites.length > 0, cloningRef.current);

    if (notifyCount !== false) {
      onCountChange(nextSprites.length);
    }
  }

  function canSpawnCloneNow(now, sprite) {
    if (spritesRef.current.length >= WIKI_IMAGE_CLONE_MAX) {
      return false;
    }

    if (now - lastGlobalCloneAtRef.current < IMAGE_CLONE_PACE_MS) {
      return false;
    }

    if (now - sprite.lastEdgeCloneAt < IMAGE_CLONE_PACE_MS) {
      return false;
    }

    return true;
  }

  function buildClone(source, x, y, velocity, now) {
    return {
      id: "wiki-image-clone-" + spriteIdRef.current++,
      src: source.src,
      width: source.width,
      height: source.height,
      x: x,
      y: y,
      vx: velocity.vx,
      vy: velocity.vy,
      opacity: 1,
      lastEdgeCloneAt: 0,
      spawnedAt: now
    };
  }

  async function createSprite(options) {
    const metrics = await loadSpriteMetrics(options.src);
    const viewportWidth = window.innerWidth;
    const id = "wiki-image-clone-" + spriteIdRef.current++;
    const velocity = options.velocity || inheritVelocity({ vx: 0, vy: MIN_SPEED });
    const now = performance.now();

    return {
      id: id,
      src: metrics.src,
      width: metrics.width,
      height: metrics.height,
      x:
        options.x ??
        Math.random() * Math.max(viewportWidth - metrics.width, 0),
      y: options.y ?? 0,
      vx: velocity.vx,
      vy: velocity.vy,
      opacity: 1,
      lastEdgeCloneAt: 0,
      spawnedAt: now
    };
  }

  async function spawnSeedSprite() {
    const src = getWikiPreviewImagePath(randomWikiImageIndex());
    const sprite = await createSprite({
      src: src,
      y: 0,
      velocity: randomDownwardVelocity()
    });

    const viewportWidth = window.innerWidth;
    sprite.x = Math.random() * Math.max(viewportWidth - sprite.width, 0);

    return sprite;
  }

  function trySpawnOneClone(nextSprites, now, buildSpawn) {
    if (now - lastGlobalCloneAtRef.current < IMAGE_CLONE_PACE_MS) {
      return nextSprites;
    }

    const spawn = buildSpawn();

    if (!spawn) {
      return nextSprites;
    }

    lastGlobalCloneAtRef.current = now;
    spawn.source.lastEdgeCloneAt = now;

    return nextSprites.concat(
      buildClone(
        spawn.source,
        spawn.x,
        spawn.y,
        spawn.velocity,
        now
      )
    );
  }

  function applySwatterRepel(sprite, frameScale, mouseX, mouseY) {
    const centerX = sprite.x + sprite.width / 2;
    const centerY = sprite.y + sprite.height / 2;
    const dx = centerX - mouseX;
    const dy = centerY - mouseY;
    const distance = Math.hypot(dx, dy) || 1;

    if (distance >= REPEL_RADIUS) {
      return;
    }

    const force = (1 - distance / REPEL_RADIUS) * REPEL_STRENGTH;

    sprite.vx += (dx / distance) * force * frameScale * 16;
    sprite.vy += (dy / distance) * force * frameScale * 16;

    const clamped = clampHerdVelocity(sprite.vx, sprite.vy);
    sprite.vx = clamped.vx;
    sprite.vy = clamped.vy;
  }

  function removeSpritesNearSwatter(clickX, clickY) {
    const killCount =
      SWATT_KILL_MIN +
      Math.floor(Math.random() * (SWATT_KILL_MAX - SWATT_KILL_MIN + 1));
    const ranked = spritesRef.current
      .map(function (sprite) {
        const centerX = sprite.x + sprite.width / 2;
        const centerY = sprite.y + sprite.height / 2;

        return {
          sprite: sprite,
          distance: Math.hypot(centerX - clickX, centerY - clickY)
        };
      })
      .filter(function (entry) {
        return entry.distance <= SWATT_RADIUS;
      })
      .sort(function (a, b) {
        return a.distance - b.distance;
      });

    const removeIds = new Set(
      ranked.slice(0, killCount).map(function (entry) {
        return entry.sprite.id;
      })
    );

    if (!removeIds.size) {
      return;
    }

    syncSprites(
      spritesRef.current.filter(function (sprite) {
        return !removeIds.has(sprite.id);
      })
    );
  }

  function playSwatterSwing(clickX, clickY) {
    setIsSwatterSwing(true);
    setSwatterSwingKey(function (value) {
      return value + 1;
    });
    removeSpritesNearSwatter(clickX, clickY);

    if (swingTimeoutRef.current) {
      window.clearTimeout(swingTimeoutRef.current);
    }

    swingTimeoutRef.current = window.setTimeout(function () {
      setIsSwatterSwing(false);
      swingTimeoutRef.current = null;
    }, SWING_GIF_MS);
  }

  function getFallbackPointerPosition() {
    if (typeof window === "undefined") {
      return { x: 0, y: 0 };
    }

    const mouse = mouseRef.current;

    if (mouse.active && (mouse.x > 0 || mouse.y > 0)) {
      return { x: mouse.x, y: mouse.y };
    }

    return {
      x: window.innerWidth * 0.5,
      y: window.innerHeight * 0.5
    };
  }

  function refreshFlyswatterUi(hasSprites, isCloning, pointerX, pointerY) {
    const sessionActive = isCloning || hasSprites;
    const nearControl = isPointerNearImageCloneControl(pointerX, pointerY);
    const showFlyswatter = sessionActive && !nearControl;

    swatterModeRef.current = showFlyswatter;
    setSwatterVisible(showFlyswatter);
    document.body.classList.toggle("wiki-flyswatter-active", showFlyswatter);

    if (showFlyswatter) {
      setSwatterPos({ x: pointerX, y: pointerY });
    }
  }

  function updateSwatterActiveState(hasSprites, isCloning) {
    const mouse = mouseRef.current;
    const point = getFallbackPointerPosition();

    refreshFlyswatterUi(
      hasSprites,
      isCloning,
      mouse.active ? mouse.x : point.x,
      mouse.active ? mouse.y : point.y
    );
  }

  function stepSprites(frameScale) {
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const now = performance.now();
    const isCloning = cloningRef.current;
    const sessionActive = isCloning || spritesRef.current.length > 0;
    const mouse = mouseRef.current;
    const nearControl = isPointerNearImageCloneControl(mouse.x, mouse.y);
    const flyswatterMode = sessionActive && !nearControl && mouse.active;
    let nextSprites = spritesRef.current.map(function (sprite) {
      return { ...sprite };
    });
    let edgeSpawnCandidate = null;

    nextSprites.forEach(function (sprite) {
      if (flyswatterMode && mouse.active) {
        applySwatterRepel(sprite, frameScale, mouse.x, mouse.y);
      }

      sprite.x += sprite.vx * frameScale;
      sprite.y += sprite.vy * frameScale;

      if (sprite.x <= 0) {
        sprite.x = 0;
        sprite.vx = Math.abs(sprite.vx);

        if (isCloning && !edgeSpawnCandidate && canSpawnCloneNow(now, sprite)) {
          edgeSpawnCandidate = { source: sprite, edge: "left" };
        }
      } else if (sprite.x + sprite.width >= viewportWidth) {
        sprite.x = viewportWidth - sprite.width;
        sprite.vx = -Math.abs(sprite.vx);

        if (isCloning && !edgeSpawnCandidate && canSpawnCloneNow(now, sprite)) {
          edgeSpawnCandidate = { source: sprite, edge: "right" };
        }
      }

      if (sprite.y + sprite.height >= viewportHeight) {
        sprite.y = viewportHeight - sprite.height;
        sprite.vy = -Math.abs(sprite.vy);

        if (isCloning && !edgeSpawnCandidate && canSpawnCloneNow(now, sprite)) {
          edgeSpawnCandidate = { source: sprite, edge: "bottom" };
        }
      } else if (sprite.y <= 0) {
        sprite.y = 0;
        sprite.vy = Math.abs(sprite.vy);
      }
    });

    for (let i = 0; i < nextSprites.length; i += 1) {
      for (let j = i + 1; j < nextSprites.length; j += 1) {
        const a = nextSprites[i];
        const b = nextSprites[j];

        if (boxesOverlap(a, b)) {
          separateSprites(a, b);
        }
      }
    }

    if (isCloning && edgeSpawnCandidate) {
      const candidate = edgeSpawnCandidate;
      const placement = placementForEdgeClone(
        candidate.source,
        candidate.edge,
        viewportWidth,
        viewportHeight
      );

      nextSprites = trySpawnOneClone(nextSprites, now, function () {
        return {
          source: candidate.source,
          x: placement.x,
          y: placement.y,
          velocity: placement.velocity
        };
      });
    } else if (
      isCloning &&
      now - lastGlobalCloneAtRef.current >= IMAGE_CLONE_PACE_MS
    ) {
      for (let i = 0; i < nextSprites.length; i += 1) {
        let spawned = false;

        for (let j = i + 1; j < nextSprites.length; j += 1) {
          const a = nextSprites[i];
          const b = nextSprites[j];

          if (now - a.spawnedAt < SPAWN_IMMUNITY_MS) {
            continue;
          }

          if (now - b.spawnedAt < SPAWN_IMMUNITY_MS) {
            continue;
          }

          if (!boxesOverlap(a, b)) {
            continue;
          }

          const spawnX = Math.min(
            viewportWidth - a.width,
            Math.max(0, (a.x + b.x) / 2)
          );
          const spawnY = Math.min(
            viewportHeight - a.height,
            Math.max(0, (a.y + b.y) / 2)
          );
          const spawnVelocity = averageVelocity(a, b);

          nextSprites = trySpawnOneClone(nextSprites, now, function () {
            return {
              source: a,
              x: spawnX,
              y: spawnY,
              velocity: spawnVelocity
            };
          });

          spawned = true;
          break;
        }

        if (spawned) {
          break;
        }
      }
    }

    syncSprites(nextSprites);
  }

  function tick(now) {
    const hasSprites = spritesRef.current.length > 0;
    const shouldRun = cloningRef.current || hasSprites;

    if (!shouldRun) {
      stopLoop();
      return;
    }

    const previousTime = lastFrameTimeRef.current || now;
    const delta = Math.min(now - previousTime, 48);
    lastFrameTimeRef.current = now;
    const frameScale = delta / FRAME_MS;

    stepSprites(frameScale);
    frameRef.current = window.requestAnimationFrame(tick);
  }

  function startLoop() {
    if (frameRef.current) {
      return;
    }

    lastFrameTimeRef.current = 0;
    frameRef.current = window.requestAnimationFrame(tick);
  }

  function stopLoop() {
    if (frameRef.current) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }

    lastFrameTimeRef.current = 0;
  }

  useEffect(function () {
    [FLYSWATTER_CURSOR_IDLE, FLYSWATTER_CURSOR_SWING].forEach(function (src) {
      const img = new Image();
      img.src = src;
    });
  }, []);

  useEffect(function () {
    function handlePointerMove(event) {
      const mouse = mouseRef.current;

      if (!mouse.active) {
        mouse.lastX = event.clientX;
        mouse.lastY = event.clientY;
      }

      mouse.x = event.clientX;
      mouse.y = event.clientY;
      mouse.active = true;

      refreshFlyswatterUi(
        spritesRef.current.length > 0,
        cloningRef.current,
        event.clientX,
        event.clientY
      );
    }

    function handlePointerDown(event) {
      if (event.target.closest("#wiki-image-clone-toggle, .wiki-appearance-btn")) {
        return;
      }

      if (isPointerNearImageCloneControl(event.clientX, event.clientY)) {
        return;
      }

      if (!cloningRef.current && spritesRef.current.length === 0) {
        return;
      }

      setSwatterPos({ x: event.clientX, y: event.clientY });
      playSwatterSwing(event.clientX, event.clientY);
    }

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("pointerdown", handlePointerDown);

    return function () {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerdown", handlePointerDown);
      document.body.classList.remove("wiki-flyswatter-active");
      swatterModeRef.current = false;

      if (swingTimeoutRef.current) {
        window.clearTimeout(swingTimeoutRef.current);
        swingTimeoutRef.current = null;
      }
    };
  }, []);

  useEffect(
    function () {
      cloningRef.current = cloning;
      updateSwatterActiveState(spritesRef.current.length > 0, cloning);

      if (cloning) {
        startLoop();
      }

      if (cloning && spritesRef.current.length === 0) {
        let cancelled = false;

        spawnSeedSprite()
          .then(function (seed) {
            if (cancelled) {
              return;
            }

            syncSprites([seed]);
            startLoop();
          })
          .catch(function () {
            if (!cancelled) {
              startLoop();
            }
          });

        return function () {
          cancelled = true;
        };
      }

      if (cloning || spritesRef.current.length > 0) {
        startLoop();
      }

      return undefined;
    },
    [cloning]
  );

  useEffect(function () {
    return function () {
      stopLoop();
    };
  }, []);

  return (
    <>
      {sprites.length > 0 ? (
        <div className="wiki-image-clone-layer" aria-hidden="true">
          {sprites.map(function (sprite) {
            return (
              <div
                key={sprite.id}
                className="wiki-image-clone"
                style={{
                  left: sprite.x + "px",
                  top: sprite.y + "px",
                  width: sprite.width + "px",
                  height: sprite.height + "px",
                  opacity: sprite.opacity ?? 1
                }}
              >
                <img src={sprite.src} alt="" draggable={false} />
              </div>
            );
          })}
        </div>
      ) : null}
      {swatterVisible && typeof document !== "undefined"
        ? createPortal(
            <img
              key={isSwatterSwing ? "swing-" + swatterSwingKey : "idle"}
              className={
                "wiki-flyswatter-cursor" +
                (isSwatterSwing ? " wiki-flyswatter-cursor--swing" : "")
              }
              src={
                isSwatterSwing ? FLYSWATTER_CURSOR_SWING : FLYSWATTER_CURSOR_IDLE
              }
              style={{
                left: swatterPos.x + "px",
                top: swatterPos.y + "px"
              }}
              alt=""
              draggable={false}
            />,
            document.body
          )
        : null}
    </>
  );
}
