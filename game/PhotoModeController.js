/**
 * Standalone Pause-Screen Free Orbit Photo Mode camera controller.
 * Dependency-free: receives the Three.js namespace as its first argument.
 */

const LIMITS = Object.freeze({
    distanceMin: 1.6,
    distanceMax: 12.0,
    heightMin: -0.4,
    heightMax: 2.2,
    fovMin: 28,
    fovMax: 85,
    rollMin: -25,
    rollMax: 25,
    pitchMin: -0.35,
    pitchMax: 1.48,
    groundClearance: 0.25,
});

const PRESETS = Object.freeze({
    hero: Object.freeze({
        yawOffset: 0.72,
        pitch: 0.14,
        distance: 3.4,
        heightOffset: 0.55,
        fov: 46,
        rollDeg: -5,
    }),
    whip: Object.freeze({
        yawOffset: Math.PI * 0.5,
        pitch: 0.12,
        distance: 3.8,
        heightOffset: 0.75,
        fov: 50,
        rollDeg: 6,
    }),
    wheel: Object.freeze({
        yawOffset: 0.95,
        pitch: 0.04,
        distance: 1.8,
        heightOffset: 0.15,
        fov: 58,
        rollDeg: -3,
    }),
    top: Object.freeze({
        yawOffset: 0.25,
        pitch: 1.28,
        distance: 9.8,
        heightOffset: 0.8,
        fov: 52,
        rollDeg: 0,
    }),
    front: Object.freeze({
        yawOffset: Math.PI,
        pitch: 0.1,
        distance: 3.2,
        heightOffset: 0.48,
        fov: 42,
        rollDeg: 0,
    }),
});

const DAMPING_RATE = 10.0;
const ORBIT_SENSITIVITY_MOUSE = 0.0065;
const ORBIT_SENSITIVITY_TOUCH = 0.0075;
const HEIGHT_PAN_SENSITIVITY = 0.0045;
const WHEEL_ZOOM_SENSITIVITY = 0.0022;
const PINCH_ZOOM_SENSITIVITY = 0.015;

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function wrapAngleDiff(target, current) {
    let diff = (target - current) % (Math.PI * 2);
    if (diff > Math.PI) diff -= Math.PI * 2;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return diff;
}

function parseTargetPose(raw) {
    if (!raw || typeof raw !== 'object') {
        return { x: 0, y: 0, z: 0, heading: 0 };
    }
    const pos = raw.position || raw.pos || raw;
    const x = Number.isFinite(pos.x) ? pos.x : 0;
    const y = Number.isFinite(pos.y) ? pos.y : 0;
    const z = Number.isFinite(pos.z) ? pos.z : 0;

    let heading = 0;
    if (Number.isFinite(raw.heading)) {
        heading = raw.heading;
    } else if (Number.isFinite(raw.yaw)) {
        heading = raw.yaw;
    } else if (Number.isFinite(raw.rotationY)) {
        heading = raw.rotationY;
    } else if (raw.forward && Number.isFinite(raw.forward.x) && Number.isFinite(raw.forward.z)) {
        heading = Math.atan2(raw.forward.x, raw.forward.z);
    }

    return { x, y, z, heading };
}

/**
 * Creates a standalone 3D orbit photo-mode camera controller.
 *
 * @param {object} THREE Three.js module namespace
 * @param {object} options
 * @param {object} options.camera Three.js PerspectiveCamera
 * @param {HTMLElement} options.domElement Renderer canvas or input target element
 * @param {function} options.getTargetPose Returns bike/rider pose ({ position: {x,y,z}, heading })
 * @param {function} [options.getGroundHeight] Returns terrain height (y) for given (x, z)
 */
export function createPhotoModeController(THREE, options = {}) {
    const {
        camera,
        domElement,
        getTargetPose = () => ({ position: { x: 0, y: 0, z: 0 }, heading: 0 }),
        getGroundHeight = () => -Infinity,
    } = options;

    if (!THREE || !camera) {
        throw new Error('createPhotoModeController requires THREE and options.camera');
    }

    let active = false;
    let listenersAttached = false;
    let savedState = null;

    // Reusable scratch vectors/quaternions to avoid per-frame allocations
    const lookTarget = new THREE.Vector3();
    const desiredPos = new THREE.Vector3();
    const rollAxis = new THREE.Vector3(0, 0, 1);
    const rollQuat = new THREE.Quaternion();

    // Target (user-driven / preset) and current (smoothly damped) camera parameters
    const target = {
        yaw: PRESETS.hero.yawOffset,
        pitch: PRESETS.hero.pitch,
        distance: PRESETS.hero.distance,
        heightOffset: PRESETS.hero.heightOffset,
        fov: PRESETS.hero.fov,
        rollDeg: PRESETS.hero.rollDeg,
    };

    const current = { ...target };

    // Interaction state
    let dragMode = null; // 'orbit' | 'pan' | null
    let lastMouseX = 0;
    let lastMouseY = 0;
    let lastTouchX = 0;
    let lastTouchY = 0;
    let lastPinchDist = 0;
    let activeTouchCount = 0;

    function applyCameraTransform() {
        const pose = parseTargetPose(getTargetPose());
        lookTarget.set(pose.x, pose.y + current.heightOffset, pose.z);

        const cosPitch = Math.cos(current.pitch);
        const camX = lookTarget.x + Math.sin(current.yaw) * cosPitch * current.distance;
        let camY = lookTarget.y + Math.sin(current.pitch) * current.distance;
        const camZ = lookTarget.z + Math.cos(current.yaw) * cosPitch * current.distance;

        // Strictly clamp camera Y above terrain surface
        const groundY = typeof getGroundHeight === 'function' ? getGroundHeight(camX, camZ) : -Infinity;
        if (Number.isFinite(groundY)) {
            const minCamY = groundY + LIMITS.groundClearance;
            if (camY < minCamY) {
                camY = minCamY;
            }
        }

        desiredPos.set(camX, camY, camZ);
        camera.position.copy(desiredPos);
        camera.lookAt(lookTarget);

        if (Math.abs(current.rollDeg) > 1e-4) {
            const rollRad = THREE.MathUtils
                ? THREE.MathUtils.degToRad(current.rollDeg)
                : (current.rollDeg * Math.PI) / 180;
            rollQuat.setFromAxisAngle(rollAxis, rollRad);
            camera.quaternion.multiply(rollQuat);
        }

        if (Math.abs(camera.fov - current.fov) > 1e-3) {
            camera.fov = current.fov;
            if (typeof camera.updateProjectionMatrix === 'function') {
                camera.updateProjectionMatrix();
            }
        }
    }

    // --- Event Handlers ---

    function onMouseDown(e) {
        if (!active) return;
        if (e.button === 0) {
            dragMode = 'orbit';
        } else if (e.button === 2) {
            dragMode = 'pan';
        } else {
            return;
        }
        lastMouseX = e.clientX;
        lastMouseY = e.clientY;
        e.preventDefault();
    }

    function onMouseMove(e) {
        if (!active || !dragMode) return;
        const dx = e.clientX - lastMouseX;
        const dy = e.clientY - lastMouseY;
        lastMouseX = e.clientX;
        lastMouseY = e.clientY;

        if (dragMode === 'orbit') {
            target.yaw -= dx * ORBIT_SENSITIVITY_MOUSE;
            target.pitch = clamp(target.pitch + dy * ORBIT_SENSITIVITY_MOUSE, LIMITS.pitchMin, LIMITS.pitchMax);
        } else if (dragMode === 'pan') {
            target.heightOffset = clamp(
                target.heightOffset + dy * HEIGHT_PAN_SENSITIVITY,
                LIMITS.heightMin,
                LIMITS.heightMax
            );
        }
        e.preventDefault();
    }

    function onMouseUp() {
        dragMode = null;
    }

    function onContextMenu(e) {
        if (active) {
            e.preventDefault();
        }
    }

    function onWheel(e) {
        if (!active) return;
        e.preventDefault();
        const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 120 : 1);
        target.distance = clamp(
            target.distance + delta * WHEEL_ZOOM_SENSITIVITY * (target.distance * 0.35 + 0.65),
            LIMITS.distanceMin,
            LIMITS.distanceMax
        );
    }

    function getTouchDistance(touches) {
        const dx = touches[0].clientX - touches[1].clientX;
        const dy = touches[0].clientY - touches[1].clientY;
        return Math.hypot(dx, dy);
    }

    function onTouchStart(e) {
        if (!active) return;
        e.preventDefault();
        activeTouchCount = e.touches.length;
        if (activeTouchCount === 1) {
            lastTouchX = e.touches[0].clientX;
            lastTouchY = e.touches[0].clientY;
            lastPinchDist = 0;
        } else if (activeTouchCount >= 2) {
            lastPinchDist = getTouchDistance(e.touches);
        }
    }

    function onTouchMove(e) {
        if (!active) return;
        e.preventDefault();
        if (e.touches.length === 1) {
            const tx = e.touches[0].clientX;
            const ty = e.touches[0].clientY;
            if (activeTouchCount === 1) {
                const dx = tx - lastTouchX;
                const dy = ty - lastTouchY;
                target.yaw -= dx * ORBIT_SENSITIVITY_TOUCH;
                target.pitch = clamp(
                    target.pitch + dy * ORBIT_SENSITIVITY_TOUCH,
                    LIMITS.pitchMin,
                    LIMITS.pitchMax
                );
            }
            lastTouchX = tx;
            lastTouchY = ty;
            activeTouchCount = 1;
        } else if (e.touches.length >= 2) {
            const pinchDist = getTouchDistance(e.touches);
            if (activeTouchCount >= 2 && lastPinchDist > 0) {
                const diff = lastPinchDist - pinchDist;
                target.distance = clamp(
                    target.distance + diff * PINCH_ZOOM_SENSITIVITY * (target.distance * 0.2 + 0.8),
                    LIMITS.distanceMin,
                    LIMITS.distanceMax
                );
            }
            lastPinchDist = pinchDist;
            activeTouchCount = e.touches.length;
        }
    }

    function onTouchEnd(e) {
        if (!active) return;
        activeTouchCount = e.touches.length;
        if (activeTouchCount === 1) {
            lastTouchX = e.touches[0].clientX;
            lastTouchY = e.touches[0].clientY;
            lastPinchDist = 0;
        } else {
            lastPinchDist = 0;
        }
    }

    function attachListeners() {
        if (!domElement || listenersAttached) return;
        domElement.addEventListener('mousedown', onMouseDown, { passive: false });
        domElement.addEventListener('wheel', onWheel, { passive: false });
        domElement.addEventListener('contextmenu', onContextMenu, { passive: false });
        domElement.addEventListener('touchstart', onTouchStart, { passive: false });
        domElement.addEventListener('touchmove', onTouchMove, { passive: false });
        domElement.addEventListener('touchend', onTouchEnd, { passive: true });
        domElement.addEventListener('touchcancel', onTouchEnd, { passive: true });

        if (typeof window !== 'undefined') {
            window.addEventListener('mousemove', onMouseMove, { passive: false });
            window.addEventListener('mouseup', onMouseUp, { passive: true });
        }
        listenersAttached = true;
    }

    function detachListeners() {
        if (!domElement || !listenersAttached) return;
        domElement.removeEventListener('mousedown', onMouseDown);
        domElement.removeEventListener('wheel', onWheel);
        domElement.removeEventListener('contextmenu', onContextMenu);
        domElement.removeEventListener('touchstart', onTouchStart);
        domElement.removeEventListener('touchmove', onTouchMove);
        domElement.removeEventListener('touchend', onTouchEnd);
        domElement.removeEventListener('touchcancel', onTouchEnd);

        if (typeof window !== 'undefined') {
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
        }
        dragMode = null;
        activeTouchCount = 0;
        lastPinchDist = 0;
        listenersAttached = false;
    }

    // --- Public API ---

    function setPreset(name) {
        const preset = PRESETS[name];
        if (!preset) return false;
        const pose = parseTargetPose(getTargetPose());
        target.yaw = pose.heading + preset.yawOffset;
        target.pitch = clamp(preset.pitch, LIMITS.pitchMin, LIMITS.pitchMax);
        target.distance = clamp(preset.distance, LIMITS.distanceMin, LIMITS.distanceMax);
        target.heightOffset = clamp(preset.heightOffset, LIMITS.heightMin, LIMITS.heightMax);
        target.fov = clamp(preset.fov, LIMITS.fovMin, LIMITS.fovMax);
        target.rollDeg = clamp(preset.rollDeg, LIMITS.rollMin, LIMITS.rollMax);
        return true;
    }

    function enter() {
        if (!active) {
            savedState = {
                position: camera.position.clone(),
                quaternion: camera.quaternion.clone(),
                fov: camera.fov,
            };
            active = true;
            setPreset('hero');
            // Seed damped state slightly offset from target so entry glides smoothly onto the bike
            current.fov = savedState.fov;
            attachListeners();
        }
    }

    function exit() {
        detachListeners();
        if (!active) return;
        active = false;
        if (savedState) {
            camera.position.copy(savedState.position);
            camera.quaternion.copy(savedState.quaternion);
            camera.fov = savedState.fov;
            if (typeof camera.updateProjectionMatrix === 'function') {
                camera.updateProjectionMatrix();
            }
            savedState = null;
        }
    }

    function isActive() {
        return active;
    }

    function update(dt) {
        if (!active) return;
        const safeDt = clamp(Number.isFinite(dt) ? dt : 0.016, 0, 0.1);
        const alpha = 1 - Math.exp(-DAMPING_RATE * safeDt);

        current.yaw += wrapAngleDiff(target.yaw, current.yaw) * alpha;
        current.pitch = clamp(
            current.pitch + (target.pitch - current.pitch) * alpha,
            LIMITS.pitchMin,
            LIMITS.pitchMax
        );
        current.distance = clamp(
            current.distance + (target.distance - current.distance) * alpha,
            LIMITS.distanceMin,
            LIMITS.distanceMax
        );
        current.heightOffset = clamp(
            current.heightOffset + (target.heightOffset - current.heightOffset) * alpha,
            LIMITS.heightMin,
            LIMITS.heightMax
        );
        current.fov = clamp(
            current.fov + (target.fov - current.fov) * alpha,
            LIMITS.fovMin,
            LIMITS.fovMax
        );
        current.rollDeg = clamp(
            current.rollDeg + (target.rollDeg - current.rollDeg) * alpha,
            LIMITS.rollMin,
            LIMITS.rollMax
        );

        applyCameraTransform();
    }

    function setParams(params = {}) {
        if (!params || typeof params !== 'object') return;
        if (Number.isFinite(params.fov)) {
            target.fov = clamp(params.fov, LIMITS.fovMin, LIMITS.fovMax);
        }
        if (Number.isFinite(params.rollDeg)) {
            target.rollDeg = clamp(params.rollDeg, LIMITS.rollMin, LIMITS.rollMax);
        }
        if (Number.isFinite(params.distance)) {
            target.distance = clamp(params.distance, LIMITS.distanceMin, LIMITS.distanceMax);
        }
        if (Number.isFinite(params.heightOffset)) {
            target.heightOffset = clamp(params.heightOffset, LIMITS.heightMin, LIMITS.heightMax);
        }
    }

    function getParams() {
        return {
            fov: target.fov,
            rollDeg: target.rollDeg,
            distance: target.distance,
            heightOffset: target.heightOffset,
            yaw: target.yaw,
            pitch: target.pitch,
        };
    }

    function capturePng(renderer, renderFn, filename = 'downhill-photo.png') {
        if (typeof renderFn === 'function') {
            renderFn();
        }
        if (!renderer || !renderer.domElement || typeof renderer.domElement.toDataURL !== 'function') {
            throw new Error('capturePng requires a renderer with a canvas domElement');
        }
        const dataUrl = renderer.domElement.toDataURL('image/png');
        const safeName = String(filename || 'downhill-photo.png').endsWith('.png')
            ? String(filename || 'downhill-photo.png')
            : `${filename}.png`;

        if (typeof document !== 'undefined') {
            const link = document.createElement('a');
            link.href = dataUrl;
            link.download = safeName;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        }
        return dataUrl;
    }

    function dispose() {
        detachListeners();
        active = false;
        savedState = null;
    }

    return {
        enter,
        exit,
        isActive,
        update,
        setPreset,
        setParams,
        getParams,
        capturePng,
        dispose,
    };
}
