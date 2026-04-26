import React, { useEffect, useRef, useState } from 'react';
import Matter from 'matter-js';
import { initVision } from '../lib/vision';
import { initPhysics, createEmoji } from '../lib/physics';

interface HeartParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
}

const generateBlob = () => {
  const pts = [];
  const numPoints = 8 + Math.floor(Math.random() * 5);
  for (let i = 0; i < numPoints; i++) {
    const angle = (i / numPoints) * Math.PI * 2;
    const r = 0.8 + Math.random() * 0.4;
    pts.push({ x: Math.cos(angle) * r, y: Math.sin(angle) * r });
  }
  return pts;
};

export default function CanvasOverlay() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isReady, setIsReady] = useState(false);
  const [aiLoaded, setAiLoaded] = useState(false);
  const [loadingText, setLoadingText] = useState('Initializing Camera...');
  const [cameraError, setCameraError] = useState(false);
  const [aiError, setAiError] = useState(false);
  const [showDebug, setShowDebug] = useState(false);
  const [asciiActive, setAsciiActive] = useState(false);
  const asciiActiveRef = useRef(false);
  const [picassoActive, setPicassoActive] = useState(false);
  const picassoActiveRef = useRef(false);
  const [debugInfo, setDebugInfo] = useState<any>({});

  // State refs for the loop
  const engineRef = useRef<Matter.Engine | null>(null);
  const handLandmarkerRef = useRef<any>(null);
  const poseLandmarkerRef = useRef<any>(null);
  const faceLandmarkerRef = useRef<any>(null);
  const heartsRef = useRef<HeartParticle[]>([]);
  const grabbedEmojisRef = useRef<{ [handIndex: number]: Matter.Body }>({});
  const containerWallsRef = useRef<Matter.Body[]>([]);
  const handPartsRef = useRef<Matter.Body[]>([]);
  const headBodyRef = useRef<Matter.Body | null>(null);
  const neckBodyRef = useRef<Matter.Body | null>(null);
  const lastVideoTimeRef = useRef(-1);
  const lastTimeRef = useRef<number>(0);
  const lastDebugUpdateRef = useRef<number>(0);
  const animationFrameRef = useRef<number>(0);
  const aiFrameCounterRef = useRef<number>(0);
  const latestHandLandmarksRef = useRef<any[] | null>(null);
  const latestPoseLandmarksRef = useRef<any[] | null>(null);
  const latestFaceLandmarksRef = useRef<any[] | null>(null);
  const latestFaceBlendshapesRef = useRef<any[] | null>(null);
  const latestPoseSegmentationRef = useRef<any>(null);
  const initStartedRef = useRef(false);
  const pointingHandLastXRef = useRef<number | null>(null);

  // Gun gesture refs
  const frozenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pixelCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const asciiCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isGunActiveRef = useRef<boolean>(false);
  const gunBoxRef = useRef<{x: number, y: number}[] | null>(null);
  const isShutterClickedRef = useRef<boolean>(false);
  const shutterFlashRef = useRef<number>(0);
  const picassoStateRef = useRef({
    isTriggered: false,
    blocks: [
      { id: 'forehead', dx: 0, dy: 0, hue: 0, rot: 0, points: generateBlob() },
      { id: 'leftEye', dx: 0, dy: 0, hue: 0, rot: 0, points: generateBlob() },
      { id: 'rightEye', dx: 0, dy: 0, hue: 0, rot: 0, points: generateBlob() },
      { id: 'mouth', dx: 0, dy: 0, hue: 0, rot: 0, points: generateBlob() },
    ]
  });
  const picassoOffscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (initStartedRef.current) return;
    initStartedRef.current = true;

    let active = true;
    let rainInterval: NodeJS.Timeout | null = null;

    async function setup() {
      try {
        // 1. Setup Camera (Fast)
        let stream: MediaStream | null = null;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }
          });
        } catch (camErr) {
          console.warn("Camera access denied or unavailable. Running in fallback mode.", camErr);
          setCameraError(true);
        }
        
        if (!active) return;
        
        let width = 1280;
        let height = 720;

        if (stream && videoRef.current) {
          videoRef.current.srcObject = stream;
          await new Promise((resolve) => {
            if (videoRef.current) {
              videoRef.current.onloadedmetadata = () => {
                videoRef.current?.play();
                width = videoRef.current.videoWidth || 1280;
                height = videoRef.current.videoHeight || 720;
                resolve(null);
              };
            }
          });
        } else {
          // If no camera, use window size or default
          width = window.innerWidth || 1280;
          height = window.innerHeight || 720;
        }

        // 2. Setup Physics (Fast)
        if (canvasRef.current) {
          canvasRef.current.width = width;
          canvasRef.current.height = height;
        }

        const { engine, world } = initPhysics(width, height);
        engineRef.current = engine;

        // Create container walls based on body outline (Arms + Shoulders)
        const boundaryIndices = [15, 13, 11, 12, 14, 16];
        const walls = [];
        for (let i = 0; i < boundaryIndices.length - 1; i++) {
          const wall = Matter.Bodies.rectangle(-1000, -1000, 100, 30, { // 30px thick to match visual outline closer
            isStatic: true,
            friction: 1.0,
            frictionStatic: 1000, // Extreme static friction to stick
            restitution: 0, // No bounce
            render: { visible: false }
          });
          (wall as any).customLength = 100;
          walls.push(wall);
        }
        Matter.World.add(world, walls);
        containerWallsRef.current = walls;

        // Create head physics body
        const headBody = Matter.Bodies.circle(-1000, -1000, 60, {
          isStatic: true,
          friction: 1.0,
          frictionStatic: 1000,
          restitution: 0, // No bounce
          render: { visible: false }
        });
        Matter.World.add(world, headBody);
        headBodyRef.current = headBody;

        // Create neck physics body
        const neckBody = Matter.Bodies.rectangle(-1000, -1000, 40, 80, { // Thinner neck
          isStatic: true,
          friction: 1.0,
          frictionStatic: 1000,
          restitution: 0, // No bounce
          render: { visible: false }
        });
        Matter.World.add(world, neckBody);
        neckBodyRef.current = neckBody;

        // Create hand parts for swiping
        const handParts = [
          Matter.Bodies.circle(-1000, -1000, 40, { isStatic: true, friction: 0.1 }),
          Matter.Bodies.circle(-1000, -1000, 40, { isStatic: true, friction: 0.1 })
        ];
        Matter.World.add(world, handParts);
        handPartsRef.current = handParts;

        // Start Emoji Rain
        rainInterval = setInterval(() => {
          if (engineRef.current && active) {
            const world = engineRef.current.world;
            const bodies = world.bodies;
            const emojis = bodies.filter(b => (b as any).emoji);
            
            // Always spawn a new emoji from above the screen
            let spawnX = width / 2;
            let spawnY = -50;
            const poseLandmarks = latestPoseLandmarksRef.current;
            if (poseLandmarks && poseLandmarks[0] && poseLandmarks[0][0]) {
               // Center the spawn X around the nose, but keep Y above screen
               spawnX = poseLandmarks[0][0].x * width;
            }
            spawnX += (Math.random() - 0.5) * 300; // Spread widely above the head

            const emoji = createEmoji(spawnX, spawnY, 15 + Math.random() * 10);
            (emoji as any).createdAt = Date.now(); // Track creation time
            Matter.World.add(world, emoji);

            // If we exceed the limit, remove the oldest ungrabbed emoji
            if (emojis.length >= 50) { // Reduced limit for better performance
              const grabbedBodies = Object.values(grabbedEmojisRef.current);
              const ungrabbed = emojis.filter(b => !grabbedBodies.includes(b));
              if (ungrabbed.length > 0) {
                // Find oldest without full sort to save CPU
                let oldest = ungrabbed[0];
                for (let i = 1; i < ungrabbed.length; i++) {
                  if (((ungrabbed[i] as any).createdAt || 0) < ((oldest as any).createdAt || 0)) {
                    oldest = ungrabbed[i];
                  }
                }
                Matter.World.remove(world, oldest);
              }
            }
          }
        }, 600); // Slower spawn rate to reduce physics load

        setIsReady(true);
        startLoop(width, height);

        // 3. Setup Vision (Slow - non-blocking)
        initVision().then(({ handLandmarker, poseLandmarker, faceLandmarker }) => {
          if (!active) return;
          handLandmarkerRef.current = handLandmarker;
          poseLandmarkerRef.current = poseLandmarker;
          faceLandmarkerRef.current = faceLandmarker;
          setAiLoaded(true);
        }).catch(err => {
          console.error("Failed to load AI models:", err);
          if (active) {
            setLoadingText('Failed to load AI models. Please try another browser or device.');
            setAiError(true);
          }
        });

      } catch (err) {
        console.error(err);
        setLoadingText('Error starting app. Please check camera permissions.');
      }
    }

    setup();

    return () => {
      active = false;
      initStartedRef.current = false;
      if (rainInterval) clearInterval(rainInterval);
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      if (engineRef.current) {
        Matter.Engine.clear(engineRef.current);
        Matter.World.clear(engineRef.current.world, false);
      }
      if (videoRef.current && videoRef.current.srcObject) {
        const stream = videoRef.current.srcObject as MediaStream;
        stream.getTracks().forEach(track => track.stop());
      }
      if (handLandmarkerRef.current) {
        handLandmarkerRef.current.close();
      }
      if (poseLandmarkerRef.current) {
        poseLandmarkerRef.current.close();
      }
    };
  }, []);

  const startLoop = (width: number, height: number) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const video = videoRef.current;
    const engine = engineRef.current;

    if (!canvas || !ctx || !video || !engine) return;

    const loop = () => {
      // 1. Run Vision Models
      const isVideoPlaying = video.readyState >= 2 && !video.paused && !video.ended;
      const now = performance.now();

      // Debug Info Update
      if (now - lastDebugUpdateRef.current > 500) {
        const fps = Math.round(1000 / (now - lastTimeRef.current || 16));
        const allBodies = Matter.Composite.allBodies(engine.world);
        const emojiCount = allBodies.filter(b => !b.isStatic && !(b as any).isHand).length;
        
        setDebugInfo({
          fps,
          emojiCount,
          handsDetected: latestHandLandmarksRef.current?.length || 0,
          poseDetected: !!(latestPoseLandmarksRef.current && latestPoseLandmarksRef.current.length > 0),
          resolution: `${width}x${height}`,
          noseCoordinate: latestPoseLandmarksRef.current?.[0]?.[0] ? {
            x: Number(latestPoseLandmarksRef.current[0][0].x.toFixed(3)),
            y: Number(latestPoseLandmarksRef.current[0][0].y.toFixed(3)),
            visibility: Number(latestPoseLandmarksRef.current[0][0].visibility?.toFixed(3))
          } : null
        });
        lastDebugUpdateRef.current = now;
      }

      // Throttle AI detection to ~20 FPS to prevent main thread blocking and lag
      if (isVideoPlaying && video.currentTime !== lastVideoTimeRef.current && now - lastTimeRef.current > 50) {
        lastTimeRef.current = now;
        lastVideoTimeRef.current = video.currentTime;
        
        try {
          aiFrameCounterRef.current++;
          const cycle = aiFrameCounterRef.current % 3;
          
          if (cycle === 0) {
            // Frame A: Detect Hands
            if (handLandmarkerRef.current) {
              const handResults = handLandmarkerRef.current.detectForVideo(video, now);
              latestHandLandmarksRef.current = handResults.landmarks;
            }
          } else if (cycle === 1) {
            // Frame B: Detect Pose & Segmentation
            if (poseLandmarkerRef.current) {
              const poseResults = poseLandmarkerRef.current.detectForVideo(video, now);
              latestPoseLandmarksRef.current = poseResults.landmarks;
              latestPoseSegmentationRef.current = poseResults.segmentationMasks?.[0];
            }
          } else {
            // Frame C: Detect Face
            if (faceLandmarkerRef.current) {
              const faceResults = faceLandmarkerRef.current.detectForVideo(video, now);
              latestFaceLandmarksRef.current = faceResults.faceLandmarks;
              latestFaceBlendshapesRef.current = faceResults.faceBlendshapes;
            }
          }
        } catch (e) {
          console.error("AI Detection Error:", e);
        }
      }

      // 2. Update Physics Engine
      // Use fixed time step for physics stability to avoid jitter
      Matter.Engine.update(engine, 1000 / 60);

      // 3. Process Pose (Body as Container)
      const poseLandmarks = latestPoseLandmarksRef.current;
      if (poseLandmarks && poseLandmarks[0]) {
        const landmarks = poseLandmarks[0];
        // Outline of the body to form a container cup (Arms + Shoulders)
        const boundaryIndices = [15, 13, 11, 12, 14, 16];

        for (let i = 0; i < boundaryIndices.length - 1; i++) {
          const idxA = boundaryIndices[i];
          const idxB = boundaryIndices[i + 1];
          const wall = containerWallsRef.current[i];

          if (landmarks[idxA] && landmarks[idxB]) {
            const getPoint = (idx: number) => {
              return { x: landmarks[idx].x * width, y: landmarks[idx].y * height };
            };

            const pA = getPoint(idxA);
            const pB = getPoint(idxB);

            // Apply lerp to points for smoothness
            (wall as any).smoothA = (wall as any).smoothA ? {
              x: lerp((wall as any).smoothA.x, pA.x, 0.3),
              y: lerp((wall as any).smoothA.y, pA.y, 0.3)
            } : pA;
            (wall as any).smoothB = (wall as any).smoothB ? {
              x: lerp((wall as any).smoothB.x, pB.x, 0.3),
              y: lerp((wall as any).smoothB.y, pB.y, 0.3)
            } : pB;

            const sA = (wall as any).smoothA;
            const sB = (wall as any).smoothB;

            const cx = (sA.x + sB.x) / 2;
            const cy = (sA.y + sB.y) / 2;
            const angle = Math.atan2(sB.y - sA.y, sB.x - sA.x);
            const length = Math.max(10, Math.hypot(sB.x - sA.x, sB.y - sA.y));

            const scale = length / (wall as any).customLength;
            Matter.Body.scale(wall, scale, 1);
            (wall as any).customLength = length;

            // Calculate velocity for interaction
            const dx = cx - wall.position.x;
            const dy = cy - wall.position.y;
            Matter.Body.setVelocity(wall, { x: dx * 0.8, y: dy * 0.8 });

            Matter.Body.setPosition(wall, { x: cx, y: cy });
            Matter.Body.setAngle(wall, angle);
          }
        }

        // Update head and neck physics body
        if (headBodyRef.current && neckBodyRef.current && landmarks[0] && landmarks[7] && landmarks[8] && landmarks[11] && landmarks[12]) {
          const nose = landmarks[0];
          const leftEar = landmarks[7];
          const rightEar = landmarks[8];
          const leftShoulder = landmarks[11];
          const rightShoulder = landmarks[12];
          
          // Estimate head size based on ear distance
          const earDist = Math.hypot((leftEar.x - rightEar.x) * width, (leftEar.y - rightEar.y) * height);
          const headWidth = Math.max(60, earDist * 1.4);
          const headHeight = Math.max(50, earDist * 1.0); // Flatter top to prevent rolling
          
          // Shift head center UP from the nose, but keep it close to visual head
          const cx = nose.x * width;
          const cy = (nose.y * height) - (earDist * 0.3); // Lowered to match visual head
          
          const head = headBodyRef.current;
          
          // Scale head to form an oval (flat top)
          if (!(head as any).customWidth) {
            (head as any).customWidth = 120; // Initial diameter (60 * 2)
            (head as any).customHeight = 120;
          }
          const scaleX = headWidth / (head as any).customWidth;
          const scaleY = headHeight / (head as any).customHeight;
          Matter.Body.scale(head, scaleX, scaleY);
          (head as any).customWidth = headWidth;
          (head as any).customHeight = headHeight;
          
          // Smooth position
          const smoothedX = lerp(head.position.x === -1000 ? cx : head.position.x, cx, 0.3);
          const smoothedY = lerp(head.position.y === -1000 ? cy : head.position.y, cy, 0.3);
          
          const dx = smoothedX - head.position.x;
          const dy = smoothedY - head.position.y;
          Matter.Body.setVelocity(head, { x: dx * 0.8, y: dy * 0.8 });
          Matter.Body.setPosition(head, { x: smoothedX, y: smoothedY });

          // Update Neck
          const shoulderCx = (leftShoulder.x + rightShoulder.x) / 2 * width;
          const shoulderCy = (leftShoulder.y + rightShoulder.y) / 2 * height;
          const noseX = nose.x * width;
          const noseY = nose.y * height;

          const neckCx = (noseX + shoulderCx) / 2;
          const neckCy = (noseY + shoulderCy) / 2;

          const neckWidth = Math.max(40, Math.hypot((leftShoulder.x - rightShoulder.x) * width, (leftShoulder.y - rightShoulder.y) * height) * 0.4);
          const neckHeight = Math.max(20, Math.hypot(noseX - shoulderCx, noseY - shoulderCy));
          const neckAngle = Math.atan2(shoulderCy - noseY, shoulderCx - noseX) - Math.PI / 2;

          const neck = neckBodyRef.current;
          
          if (!(neck as any).customWidth) {
            (neck as any).customWidth = 60;
            (neck as any).customHeight = 80;
          }
          const neckScaleX = neckWidth / (neck as any).customWidth;
          const neckScaleY = neckHeight / (neck as any).customHeight;
          Matter.Body.scale(neck, neckScaleX, neckScaleY);
          (neck as any).customWidth = neckWidth;
          (neck as any).customHeight = neckHeight;

          const smoothedNeckX = lerp(neck.position.x === -1000 ? neckCx : neck.position.x, neckCx, 0.3);
          const smoothedNeckY = lerp(neck.position.y === -1000 ? neckCy : neck.position.y, neckCy, 0.3);

          Matter.Body.setVelocity(neck, { x: (smoothedNeckX - neck.position.x) * 0.8, y: (smoothedNeckY - neck.position.y) * 0.8 });
          Matter.Body.setPosition(neck, { x: smoothedNeckX, y: smoothedNeckY });
          Matter.Body.setAngle(neck, neckAngle);
        }
      }

      // 4. Process Hands (Like & Grab)
      let isGrabbing = false;
      const handLandmarks = latestHandLandmarksRef.current;

      if (handLandmarks) {
        handLandmarks.forEach((landmarks: any[], index: number) => {
          // Feature 1: Like (Index Up)
          if (isIndexFingerUp(landmarks)) {
            if (Math.random() < 0.1) { // Lower spawn rate since we run at 60fps now instead of 30fps
              const indexTip = landmarks[8];
              heartsRef.current.push({
                x: indexTip.x * width,
                y: indexTip.y * height,
                vx: (Math.random() - 0.5) * 2,
                vy: -Math.random() * 3 - 2,
                life: 60,
                maxLife: 60,
                size: 20 + Math.random() * 10
              });
            }
          }

          // Feature 2: Grab (Pinch)
          const pinchDist = getPinchDistance(landmarks);
          const isCurrentlyGrabbing = !!grabbedEmojisRef.current[index];
          // Use a larger threshold to maintain the grab if moving fast
          const pinchThreshold = isCurrentlyGrabbing ? 0.1 : 0.05; 
          const isPinching = pinchDist < pinchThreshold;
          const pinchX = ((landmarks[4].x + landmarks[8].x) / 2) * width;
          const pinchY = ((landmarks[4].y + landmarks[8].y) / 2) * height;

          if (isPinching) {
            isGrabbing = true;
            if (!isCurrentlyGrabbing) {
              // Try to grab
              const bodies = engine.world.bodies.filter(b => (b as any).emoji);
              let nearest = null;
              let minDist = 80; // Grab radius (increased for easier grab)

              for (const body of bodies) {
                // Don't grab an emoji that is already grabbed by another hand
                if (Object.values(grabbedEmojisRef.current).includes(body)) continue;
                
                const dist = Math.hypot(body.position.x - pinchX, body.position.y - pinchY);
                if (dist < minDist) {
                  minDist = dist;
                  nearest = body;
                }
              }

              if (nearest) {
                grabbedEmojisRef.current[index] = nearest;
                Matter.Body.setStatic(nearest, true);
                (nearest as any).smoothedPinchX = pinchX;
                (nearest as any).smoothedPinchY = pinchY;
              }
            } else {
              // Move grabbed emoji
              const body = grabbedEmojisRef.current[index];
              
              // Apply Lerp for smooth dragging, use high factor for tight follow
              const lerpFactor = 0.5; // Slightly lower than 0.8 for smoother continuous update
              const smoothedX = lerp((body as any).smoothedPinchX || body.position.x, pinchX, lerpFactor);
              const smoothedY = lerp((body as any).smoothedPinchY || body.position.y, pinchY, lerpFactor);
              (body as any).smoothedPinchX = smoothedX;
              (body as any).smoothedPinchY = smoothedY;

              // Calculate velocity for release
              const vx = smoothedX - body.position.x;
              const vy = smoothedY - body.position.y;
              (body as any).releaseVelocity = { x: vx, y: vy };
              Matter.Body.setPosition(body, { x: smoothedX, y: smoothedY });
            }
          } else {
            // Release
            if (isCurrentlyGrabbing) {
              const body = grabbedEmojisRef.current[index];
              Matter.Body.setStatic(body, false);
              if ((body as any).releaseVelocity) {
                Matter.Body.setVelocity(body, (body as any).releaseVelocity);
              }
              delete grabbedEmojisRef.current[index];
            }
          }

          // Feature 3: Hand Physics & Splash (Water swipe effect)
          if (index < 2) {
            const palm = landmarks[9]; // Middle finger MCP is a good center for the hand
            const targetX = palm.x * width;
            const targetY = palm.y * height;
            const body = handPartsRef.current[index];

            const lerpFactor = 0.3; // smoother hand follow
            const smoothedX = lerp(body.position.x === -1000 ? targetX : body.position.x, targetX, lerpFactor);
            const smoothedY = lerp(body.position.y === -1000 ? targetY : body.position.y, targetY, lerpFactor);

            const dx = smoothedX - body.position.x;
            const dy = smoothedY - body.position.y;

            Matter.Body.setVelocity(body, { x: dx * 0.5, y: dy * 0.5 });
            Matter.Body.setPosition(body, { x: smoothedX, y: smoothedY });

            // Splash effect: if moving fast, push nearby emojis
            const speed = Math.hypot(dx, dy);
            if (speed > 5) {
              const emojis = engine.world.bodies.filter(b => (b as any).emoji && !b.isStatic);
              for (const emoji of emojis) {
                const dist = Math.hypot(emoji.position.x - smoothedX, emoji.position.y - smoothedY);
                if (dist < 150) { // Splash radius
                  const force = (150 - dist) * speed * 0.00002;
                  const nx = (emoji.position.x - smoothedX) / dist;
                  const ny = (emoji.position.y - smoothedY) / dist;
                  Matter.Body.applyForce(emoji, emoji.position, {
                    x: nx * force,
                    y: ny * force
                  });
                }
              }
            }
          }
        });
      }

      // Fallback release if hand disappears
      Object.keys(grabbedEmojisRef.current).forEach((key) => {
        const handIndex = parseInt(key);
        if (!handLandmarks || !handLandmarks[handIndex]) {
          const body = grabbedEmojisRef.current[handIndex];
          Matter.Body.setStatic(body, false);
          delete grabbedEmojisRef.current[handIndex];
        }
      });

      // 4.5 Process Gun Gesture (Both Hands)
      let gunGestureDetected = false;
      let shutterClickDetected = false;

      // 4.6 Process Picasso Mode (Mode 3)
      if (picassoActiveRef.current && handLandmarks && handLandmarks.length >= 2) {
        const hand1 = handLandmarks[0];
        const hand2 = handLandmarks[1];
        
        const isH1Pinching = getPinchDistance(hand1) < 0.05;
        const isH2Pinching = getPinchDistance(hand2) < 0.05;
        const isH1Pointing = isIndexFingerUp(hand1);
        const isH2Pointing = isIndexFingerUp(hand2);
        
        const triggerPicasso = (isH1Pinching && isH2Pointing) || (isH2Pinching && isH1Pointing);
        const pointingHand = isH1Pointing ? hand1 : (isH2Pointing ? hand2 : null);

        // Displacement Trigger: Reshuffle if pointing hand moves horizontally
        if (triggerPicasso && pointingHand) {
          const currentX = pointingHand[8].x;
          if (pointingHandLastXRef.current !== null) {
            const dx = Math.abs(currentX - pointingHandLastXRef.current);
            if (dx > 0.03) { // Sensitivity threshold
              // Shuffle!
              picassoStateRef.current.isTriggered = true;
              picassoStateRef.current.blocks.forEach(b => {
                b.dx = (Math.random() - 0.5) * 80; 
                b.dy = (Math.random() - 0.5) * 80;
                b.rot = (Math.random() - 0.5) * 0.5;
                b.hue = Math.floor(Math.random() * 360);
                b.points = generateBlob();
              });
              pointingHandLastXRef.current = currentX;
            }
          } else {
            pointingHandLastXRef.current = currentX;
          }
        } else {
          pointingHandLastXRef.current = null;
        }
      } else {
        pointingHandLastXRef.current = null;
      }

      if (handLandmarks && handLandmarks.length >= 2) {
        const hand1 = handLandmarks[0];
        const hand2 = handLandmarks[1];
        
        if (isGunGesture(hand1) && isGunGesture(hand2)) {
          gunGestureDetected = true;
          
          // Shutter logic: check if either hand is "pinching" (thumb and index tips touch)
          const pinch1 = getPinchDistance(hand1);
          const pinch2 = getPinchDistance(hand2);
          const PINCH_THRESHOLD = 0.06; // Adjust based on testing
          
          if (pinch1 < PINCH_THRESHOLD || pinch2 < PINCH_THRESHOLD) {
            if (!isShutterClickedRef.current) {
              shutterClickDetected = true;
              isShutterClickedRef.current = true;
            }
          } else {
            isShutterClickedRef.current = false;
          }
          
          // Determine left and right hand based on x coordinate
          const isHand1Left = hand1[8].x < hand2[8].x;
          const leftHand = isHand1Left ? hand1 : hand2;
          const rightHand = isHand1Left ? hand2 : hand1;
          
          const leftIndex = leftHand[8];
          const leftThumb = leftHand[4];
          const rightIndex = rightHand[8];
          const rightThumb = rightHand[4];
          
          // Store the 4 vertices forming the quadrilateral
          // To prevent hourglass, we must connect them in a circular order
          // Order: Top-Left (L-Index), Top-Right (R-Index), Bottom-Right (R-Thumb), Bottom-Left (L-Thumb)
          gunBoxRef.current = [
            { x: leftIndex.x * width, y: leftIndex.y * height },
            { x: rightIndex.x * width, y: rightIndex.y * height },
            { x: rightThumb.x * width, y: rightThumb.y * height },
            { x: leftThumb.x * width, y: leftThumb.y * height }
          ];
        }
      }

      if (gunGestureDetected && gunBoxRef.current) {
        if (!isGunActiveRef.current || shutterClickDetected) {
          // Just triggered OR shutter clicked! Capture the video frame
          isGunActiveRef.current = true;
          if (shutterClickDetected) shutterFlashRef.current = 1.0; // Trigger flash

          if (!frozenCanvasRef.current) {
            frozenCanvasRef.current = document.createElement('canvas');
          }
          frozenCanvasRef.current.width = width;
          frozenCanvasRef.current.height = height;
          const fCtx = frozenCanvasRef.current.getContext('2d');
          if (fCtx) {
            fCtx.save();
            fCtx.scale(-1, 1);
            fCtx.translate(-width, 0);
            // Apply grayscale filter once during capture to avoid per-frame filtering in the loop
            fCtx.filter = 'grayscale(100%) contrast(1.1)';
            fCtx.drawImage(video, 0, 0, width, height);
            fCtx.restore();
          }
        }
      } else {
        isGunActiveRef.current = false;
        gunBoxRef.current = null;
        isShutterClickedRef.current = false;
      }

      // 5. Render
      ctx.clearRect(0, 0, width, height);
      
      // Update Picasso Offscreen Canvas
      if (picassoActiveRef.current) {
        if (!picassoOffscreenCanvasRef.current) {
          picassoOffscreenCanvasRef.current = document.createElement('canvas');
        }
        if (picassoOffscreenCanvasRef.current.width !== width) {
          picassoOffscreenCanvasRef.current.width = width;
          picassoOffscreenCanvasRef.current.height = height;
        }
        const offCtx = picassoOffscreenCanvasRef.current.getContext('2d');
        if (offCtx) {
          offCtx.save();
          offCtx.scale(-1, 1);
          offCtx.drawImage(video, -width, 0, width, height);
          offCtx.restore();
        }
      }
      
      if (asciiActiveRef.current) {
        // ASCII Rendering
        const charWidth = 10;
        const charHeight = 14;
        const cols = Math.floor(width / charWidth);
        const rows = Math.floor(height / charHeight);
        
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, width, height);

        const mask = latestPoseSegmentationRef.current;
        
        if (mask) {
          const maskWidth = mask.width;
          const maskHeight = mask.height;
          // MediaPipe masks are usually single-channel (alpha or red)
          const maskData = mask.getAsUint8Array();
          
          ctx.fillStyle = 'black';
          ctx.font = `bold ${charHeight}px monospace`;
          ctx.textAlign = 'center';
          
          const chars = '@#S%?*+;:,..';
          
          for (let y = 0; y < rows; y++) {
            for (let x = 0; x < cols; x++) {
              // Map canvas (x, y) to mask (mx, my)
              // Note: main canvas is width x height
              // mask is maskWidth x maskHeight
              const mx = Math.floor((x / cols) * maskWidth);
              const my = Math.floor((y / rows) * maskHeight);
              
              // MediaPipe masks are often 1 byte per pixel
              const idx = my * maskWidth + mx;
              const maskVal = maskData[idx];
              
              if (maskVal > 100) { // Threshold for person detection
                const char = chars[Math.floor(Math.random() * chars.length)];
                // Mirror X for rendering
                const renderX = (cols - x - 1) * charWidth + charWidth / 2;
                const renderY = y * charHeight + charHeight;
                ctx.fillText(char, renderX, renderY);
              }
            }
          }
        } else {
          // Fallback: If no person detected yet, show a subtle message or just a blank white screen
          ctx.fillStyle = 'rgba(0,0,0,0.1)';
          ctx.font = '14px Arial';
          ctx.textAlign = 'center';
          ctx.fillText('Searching for person...', width / 2, height / 2);
        }
      } else {
        // Normal Rendering
        // Draw video (mirrored and grayscaled to emphasize "masking" concept)
        ctx.save();
        ctx.scale(-1, 1);
        // Simplify filter to just grayscale, which is better optimized in browsers
        ctx.filter = 'grayscale(100%)'; 
        ctx.drawImage(video, -width, 0, width, height);
        ctx.restore();
        
        // Use a semi-transparent black overlay for the "dark/dull" look instead of complex filters
        ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
        ctx.fillRect(0, 0, width, height);
      }

      // Draw Emojis
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      engine.world.bodies.forEach(body => {
        if ((body as any).emoji) {
          ctx.font = `${(body as any).radius * 2}px Arial`;
          
          // Mirror x coordinate because video is mirrored
          const mirroredX = width - body.position.x;
          
          ctx.save();
          ctx.translate(mirroredX, body.position.y);
          // Reverse rotation because of mirror
          ctx.rotate(-body.angle);
          ctx.fillText((body as any).emoji, 0, 0);
          ctx.restore();
        }
      });

      // Draw Hearts
      for (let i = heartsRef.current.length - 1; i >= 0; i--) {
        const heart = heartsRef.current[i];
        heart.x += heart.vx;
        heart.y += heart.vy;
        heart.life--;

        if (heart.life <= 0) {
          heartsRef.current.splice(i, 1);
          continue;
        }

        ctx.globalAlpha = heart.life / heart.maxLife;
        ctx.font = `${heart.size}px Arial`;
        const mirroredX = width - heart.x;
        ctx.fillText('❤️', mirroredX, heart.y);
        ctx.globalAlpha = 1.0;
      }

      // Draw Gun Gesture Pixelated Box
      if (isGunActiveRef.current && gunBoxRef.current && frozenCanvasRef.current) {
        const pts = gunBoxRef.current;
        
        // Mirror X coordinates because the main canvas is mirrored
        const mPts = pts.map(p => ({ x: width - p.x, y: p.y }));
        
        // Calculate bounding box of the 4 points
        const minX = Math.min(...mPts.map(p => p.x));
        const maxX = Math.max(...mPts.map(p => p.x));
        const minY = Math.min(...mPts.map(p => p.y));
        const maxY = Math.max(...mPts.map(p => p.y));
        const boxW = maxX - minX;
        const boxH = maxY - minY;
        
        if (boxW > 0 && boxH > 0) {
          // Mosaic resolution (e.g., 10px blocks)
          const mosaicSize = 10;
          const tinyW = Math.max(1, Math.floor(boxW / mosaicSize));
          const tinyH = Math.max(1, Math.floor(boxH / mosaicSize));
          
          if (!pixelCanvasRef.current) {
            pixelCanvasRef.current = document.createElement('canvas');
          }
          
          // Only resize if dimensions changed significantly to save GPU memory/bandwidth
          if (Math.abs(pixelCanvasRef.current.width - tinyW) > 2 || Math.abs(pixelCanvasRef.current.height - tinyH) > 2) {
            pixelCanvasRef.current.width = tinyW;
            pixelCanvasRef.current.height = tinyH;
          }
          
          const pCtx = pixelCanvasRef.current.getContext('2d');
          
          if (pCtx) {
            // 1. Draw from frozen canvas to tiny canvas
            // frozenCanvas is already mirrored and grayscaled, so minX, minY align perfectly
            pCtx.drawImage(
              frozenCanvasRef.current, 
              minX, minY, boxW, boxH, // source region
              0, 0, pixelCanvasRef.current.width, pixelCanvasRef.current.height // dest region
            );
            
            ctx.save();
            
            // 2. Create clipping path for the 4 fingers
            ctx.beginPath();
            ctx.moveTo(mPts[0].x, mPts[0].y);
            ctx.lineTo(mPts[1].x, mPts[1].y);
            ctx.lineTo(mPts[2].x, mPts[2].y);
            ctx.lineTo(mPts[3].x, mPts[3].y);
            ctx.closePath();
            ctx.clip();
            
            // 3. Draw pixelated image (already grayscale from frozenCanvas)
            ctx.imageSmoothingEnabled = false; // Important for pixelated look
            ctx.drawImage(
              pixelCanvasRef.current,
              0, 0, pixelCanvasRef.current.width, pixelCanvasRef.current.height,
              minX, minY, boxW, boxH
            );
            
            ctx.restore();
            
            // 4. Draw thin, natural border (lasso style)
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(mPts[0].x, mPts[0].y);
            ctx.lineTo(mPts[1].x, mPts[1].y);
            ctx.lineTo(mPts[2].x, mPts[2].y);
            ctx.lineTo(mPts[3].x, mPts[3].y);
            ctx.closePath();
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
            ctx.lineWidth = 1.5;
            ctx.setLineDash([5, 5]); // Dashed line like a lasso tool
            ctx.stroke();
            
            // 5. Draw Shutter Flash
            if (shutterFlashRef.current > 0) {
              ctx.fillStyle = `rgba(255, 255, 255, ${shutterFlashRef.current})`;
              ctx.fill();
              shutterFlashRef.current -= 0.1; // Fade out
            }
            
            ctx.restore();
          }
        }
      }

      // Draw Picasso Mode (Mode 3)
      if (picassoActiveRef.current && picassoStateRef.current.isTriggered && latestFaceLandmarksRef.current && latestFaceLandmarksRef.current[0]) {
        const face = latestFaceLandmarksRef.current[0];
        
        let minX = 1, minY = 1, maxX = 0, maxY = 0;
        face.forEach(pt => {
          if (pt.x < minX) minX = pt.x;
          if (pt.x > maxX) maxX = pt.x;
          if (pt.y < minY) minY = pt.y;
          if (pt.y > maxY) maxY = pt.y;
        });

        // Convert to canvas coordinates. Note: canvas is mirrored, so x is inverted.
        const faceLeft = (1 - maxX) * width;
        const faceRight = (1 - minX) * width;
        const faceTop = minY * height;
        const faceBottom = maxY * height;
        
        const faceW = faceRight - faceLeft;
        const faceH = faceBottom - faceTop;
        const cx = faceLeft + faceW / 2;
        const cy = faceTop + faceH / 2;
        const radius = Math.max(faceW, faceH) / 2 * 1.2;

        ctx.save();
        
        // Draw the perfect circle with delicate torn edge feel
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
        ctx.shadowBlur = 15;
        ctx.shadowColor = 'rgba(255, 255, 255, 1)';
        ctx.stroke();
        
        // Second slightly offset circle for the "torn" feel
        ctx.beginPath();
        ctx.arc(cx, cy, radius + 2, 0, Math.PI * 2);
        ctx.lineWidth = 0.5;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
        ctx.stroke();

        // Clip to the circle for the Picasso face
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.clip();

        // Get face blendshapes for dynamic mapping
        const blendshapes = latestFaceBlendshapesRef.current?.[0]?.categories || [];
        const getVal = (name: string) => blendshapes.find(c => c.categoryName === name)?.score || 0;
        
        const blinkLeft = getVal('eyeBlinkLeft');
        const blinkRight = getVal('eyeBlinkRight');
        const jawOpen = getVal('jawOpen');

        // Block definitions (Source rects)
        const blocks = [
          { 
            id: 'forehead', 
            sx: faceLeft, sy: faceTop, sw: faceW, sh: faceH * 0.4,
            stretchY: 1 
          },
          { 
            id: 'leftEye', // Note: left eye is on the right side of the mirrored image
            sx: faceLeft + faceW * 0.5, sy: faceTop + faceH * 0.4, sw: faceW * 0.5, sh: faceH * 0.3,
            stretchY: Math.max(0.2, 1 - blinkLeft * 0.8) // Stretch based on blink
          },
          { 
            id: 'rightEye', 
            sx: faceLeft, sy: faceTop + faceH * 0.4, sw: faceW * 0.5, sh: faceH * 0.3,
            stretchY: Math.max(0.2, 1 - blinkRight * 0.8)
          },
          { 
            id: 'mouth', 
            sx: faceLeft, sy: faceTop + faceH * 0.7, sw: faceW, sh: faceH * 0.3,
            stretchY: 1 + jawOpen * 1.5 // Stretch when mouth opens
          }
        ];

        picassoStateRef.current.blocks.forEach((stateBlock, i) => {
          const b = blocks[i];
          if (!b) return;

          ctx.save();
          
          // Destination rect includes displacement and stretching
          const dx = b.sx + stateBlock.dx;
          const dy = b.sy + stateBlock.dy;
          const dw = b.sw;
          const dh = b.sh * b.stretchY;
          const stretchOffsetY = (b.sh - dh) / 2;
          
          const cx = dx + dw / 2;
          const cy = dy + stretchOffsetY + dh / 2;
          const rx = dw / 2;
          const ry = dh / 2;

          ctx.translate(cx, cy);
          ctx.rotate(stateBlock.rot);

          // Create organic hand-drawn clipping path
          ctx.beginPath();
          stateBlock.points.forEach((pt, idx) => {
            const px = pt.x * rx;
            const py = pt.y * ry;
            if (idx === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.closePath();

          // Draw the hand-drawn border
          ctx.lineWidth = 2;
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
          ctx.stroke();

          // Clip to the organic shape
          ctx.clip();

          // Apply hue rotation
          ctx.filter = `hue-rotate(${stateBlock.hue}deg) contrast(1.2)`;

          // Draw the image offset back to the top-left of the block
          if (picassoOffscreenCanvasRef.current) {
            ctx.drawImage(
              picassoOffscreenCanvasRef.current,
              b.sx, b.sy, b.sw, b.sh,
              -rx, -ry, dw, dh
            );
          }

          ctx.restore();
        });

        ctx.restore(); // Restore the clip
      }

      // Draw Hand Landmarks
      if (handLandmarks) {
        ctx.save();
        ctx.fillStyle = 'rgba(255, 255, 0, 0.8)'; // Yellow for hands
        ctx.strokeStyle = 'rgba(255, 255, 0, 0.5)';
        ctx.lineWidth = 2;
        
        handLandmarks.forEach((landmarks: any[]) => {
          // Draw connections (simplified)
          const connections = [
            [0, 1, 2, 3, 4], // Thumb
            [0, 5, 6, 7, 8], // Index
            [9, 10, 11, 12], // Middle
            [13, 14, 15, 16], // Ring
            [0, 17, 18, 19, 20], // Pinky
            [5, 9, 13, 17] // Palm base
          ];

          connections.forEach(chain => {
            ctx.beginPath();
            for (let i = 0; i < chain.length; i++) {
              const lm = landmarks[chain[i]];
              const x = width - (lm.x * width); // Mirrored
              const y = lm.y * height;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.stroke();
          });

          // Draw joints
          landmarks.forEach((lm: any) => {
            const x = width - (lm.x * width); // Mirrored
            const y = lm.y * height;
            ctx.beginPath();
            ctx.arc(x, y, 4, 0, 2 * Math.PI);
            ctx.fill();
          });
        });
        ctx.restore();
      }

      // Clean up fallen emojis
      const toRemove = engine.world.bodies.filter(b => b.position.y > height + 100);
      if (toRemove.length > 0) {
        Matter.World.remove(engine.world, toRemove);
      }

      animationFrameRef.current = requestAnimationFrame(loop);
    };

    loop();
  };

  return (
    <div className="relative w-full h-screen bg-black overflow-hidden flex items-center justify-center">
      <video
        ref={videoRef}
        className="hidden"
        playsInline
        muted
      />
      {!isReady && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/80 text-white z-10">
          <div className="w-12 h-12 border-4 border-white/20 border-t-white rounded-full animate-spin mb-4"></div>
          <p className="text-xl font-medium">{loadingText}</p>
        </div>
      )}
      {isReady && !aiLoaded && !cameraError && !aiError && (
        <div className="absolute top-4 left-4 bg-black/50 text-white px-4 py-2 rounded-full flex items-center gap-2 z-10 backdrop-blur-sm">
          <div className="w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin"></div>
          <span className="text-sm">Loading AI Models...</span>
        </div>
      )}
      {isReady && aiError && (
        <div className="absolute top-4 left-4 bg-red-500/80 text-white px-4 py-2 rounded-full flex items-center gap-2 z-10 backdrop-blur-sm">
          <span className="text-sm">Failed to load AI models. Please check your network.</span>
        </div>
      )}
      {cameraError && (
        <div className="absolute top-4 left-4 bg-red-500/80 text-white px-4 py-2 rounded-full flex items-center gap-2 z-10 backdrop-blur-sm">
          <span className="text-sm">Camera permission denied. Running in fallback mode.</span>
        </div>
      )}

      {/* Floating Control Panel */}
      <div className="absolute top-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 p-2 bg-black/30 backdrop-blur-xl rounded-2xl border border-white/20 shadow-[0_8px_32px_rgba(0,0,0,0.4)] transition-all hover:bg-black/40">
        <div className="flex items-center gap-1 px-2 border-r border-white/10 mr-1">
          <div className="w-2 h-2 rounded-full bg-green-400 animate-pulse" />
          <span className="text-[10px] text-white/60 font-bold uppercase tracking-tighter">Live</span>
        </div>
        
        <div className="flex items-center gap-2">
          <button 
            className={`px-4 py-2 rounded-xl font-bold text-xs transition-all flex items-center gap-2 ${
              asciiActive 
                ? 'bg-white text-black shadow-lg scale-105' 
                : 'text-white/70 hover:bg-white/10'
            }`}
            onClick={() => {
              const next = !asciiActive;
              setAsciiActive(next);
              asciiActiveRef.current = next;
            }}
          >
            <div className={`w-1.5 h-1.5 rounded-full ${asciiActive ? 'bg-black' : 'bg-white/40'}`} />
            ASCII
          </button>

          <button 
            className={`px-4 py-2 rounded-xl font-bold text-xs transition-all flex items-center gap-2 ${
              picassoActive 
                ? 'bg-gradient-to-r from-pink-500 to-violet-500 text-white shadow-lg scale-105' 
                : 'text-white/70 hover:bg-white/10'
            }`}
            onClick={() => {
              const next = !picassoActive;
              setPicassoActive(next);
              picassoActiveRef.current = next;
            }}
          >
            <div className={`w-1.5 h-1.5 rounded-full ${picassoActive ? 'bg-white animate-ping' : 'bg-white/40'}`} />
            Picasso
          </button>

          <div className="w-px h-4 bg-white/10 mx-1" />

          <button 
            className="p-2 rounded-xl text-white/70 hover:bg-red-500/20 hover:text-red-400 transition-all group"
            title="Clear Emojis"
            onClick={() => {
              if (engineRef.current) {
                const world = engineRef.current.world;
                const emojiBodies = world.bodies.filter(b => (b as any).emoji);
                Matter.World.remove(world, emojiBodies);
              }
            }}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="transition-transform group-hover:rotate-12">
              <path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>
            </svg>
          </button>
        </div>
      </div>

      {/* Debug Toggle Button */}
      <button 
        className="absolute bottom-4 right-4 z-50 bg-gray-800/80 hover:bg-gray-700 text-white px-3 py-1.5 rounded-md text-sm font-mono backdrop-blur-sm border border-gray-600 transition-colors"
        onClick={() => setShowDebug(!showDebug)}
      >
        {showDebug ? 'Hide Debug' : 'Show Debug'}
      </button>

      {/* Debug Panel */}
      {showDebug && (
        <div className="absolute bottom-16 right-4 z-50 bg-black/90 text-green-400 font-mono text-xs p-4 rounded-lg w-80 max-h-[60vh] overflow-y-auto border border-gray-700 shadow-xl backdrop-blur-md">
          <div className="flex justify-between items-center mb-3 border-b border-gray-700 pb-2">
            <h3 className="font-bold text-white text-sm">Debug Parameters</h3>
            <button
              className="bg-blue-600/80 hover:bg-blue-500 text-white px-2.5 py-1 rounded text-xs transition-colors"
              onClick={() => {
                navigator.clipboard.writeText(JSON.stringify(debugInfo, null, 2));
              }}
            >
              Copy JSON
            </button>
          </div>
          <pre className="whitespace-pre-wrap break-words">
            {JSON.stringify(debugInfo, null, 2)}
          </pre>
        </div>
      )}

      <canvas
        ref={canvasRef}
        className="max-w-full max-h-full object-contain"
      />
    </div>
  );
}

// Helpers
function isIndexFingerUp(landmarks: any[]) {
  if (!landmarks || landmarks.length < 21) return false;
  
  const wrist = landmarks[0];
  const indexTip = landmarks[8];
  const indexMcp = landmarks[5];
  const middleTip = landmarks[12];
  const middleMcp = landmarks[9];
  const ringTip = landmarks[16];
  const ringMcp = landmarks[13];
  const pinkyTip = landmarks[20];
  const pinkyMcp = landmarks[17];

  const dist = (p1: any, p2: any) => Math.hypot(p1.x - p2.x, p1.y - p2.y);

  const isIndexExtended = dist(wrist, indexTip) > dist(wrist, indexMcp) * 1.2;
  const isMiddleFolded = dist(wrist, middleTip) < dist(wrist, middleMcp) * 1.2;
  const isRingFolded = dist(wrist, ringTip) < dist(wrist, ringMcp) * 1.2;
  const isPinkyFolded = dist(wrist, pinkyTip) < dist(wrist, pinkyMcp) * 1.2;

  return isIndexExtended && isMiddleFolded && isRingFolded && isPinkyFolded;
}

function getPinchDistance(landmarks: any[]) {
  if (!landmarks || landmarks.length < 21) return Infinity;
  const thumbTip = landmarks[4];
  const indexTip = landmarks[8];
  const dx = thumbTip.x - indexTip.x;
  const dy = thumbTip.y - indexTip.y;
  return Math.sqrt(dx * dx + dy * dy);
}

function isGunGesture(landmarks: any[]) {
  if (!landmarks || landmarks.length < 21) return false;
  
  const wrist = landmarks[0];
  const thumbTip = landmarks[4];
  const thumbIp = landmarks[3];
  const indexTip = landmarks[8];
  const indexMcp = landmarks[5];
  const middleTip = landmarks[12];
  const middleMcp = landmarks[9];
  const ringTip = landmarks[16];
  const ringMcp = landmarks[13];
  const pinkyTip = landmarks[20];
  const pinkyMcp = landmarks[17];

  const dist = (p1: any, p2: any) => Math.hypot(p1.x - p2.x, p1.y - p2.y);

  const isIndexExtended = dist(wrist, indexTip) > dist(wrist, indexMcp) * 1.2;
  const isMiddleFolded = dist(wrist, middleTip) < dist(wrist, middleMcp) * 1.2;
  const isRingFolded = dist(wrist, ringTip) < dist(wrist, ringMcp) * 1.2;
  const isPinkyFolded = dist(wrist, pinkyTip) < dist(wrist, pinkyMcp) * 1.2;
  
  // Thumb is extended if its tip is further from the pinky MCP than its IP joint
  const isThumbExtended = dist(thumbTip, pinkyMcp) > dist(thumbIp, pinkyMcp);

  return isIndexExtended && isMiddleFolded && isRingFolded && isPinkyFolded && isThumbExtended;
}

function lerp(start: number, end: number, factor: number) {
  return start + (end - start) * factor;
}
