import { FilesetResolver, HandLandmarker, PoseLandmarker, FaceLandmarker } from '@mediapipe/tasks-vision';

// Suppress the annoying XNNPACK info message from TFLite WASM
const originalLog = console.log;
const originalInfo = console.info;
const filterLog = (msg: any, ...args: any[]) => {
  if (typeof msg === 'string' && msg.includes('Created TensorFlow Lite XNNPACK delegate for CPU')) {
    return;
  }
  originalLog(msg, ...args);
};
const filterInfo = (msg: any, ...args: any[]) => {
  if (typeof msg === 'string' && msg.includes('Created TensorFlow Lite XNNPACK delegate for CPU')) {
    return;
  }
  originalInfo(msg, ...args);
};
console.log = filterLog;
console.info = filterInfo;

export async function initVision() {
  // Use CDN for WASM as local files might be corrupted or failing to serve correctly
  let vision;
  try {
    vision = await FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.12/wasm"
    );
  } catch(e) {
    console.error("Failed to load wasm files", e);
    throw e;
  }

  // Load sequentially to prevent memory spikes and browser crashes
  let handLandmarker, poseLandmarker, faceLandmarker;
  
  try {
    handLandmarker = await HandLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task",
        delegate: "CPU" // GPU delegate can cause crashes in some environments/iframes
      },
      runningMode: "VIDEO",
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  } catch(e) {
    console.error("Failed to load handLandmarker", e);
    throw e;
  }

  // Give the browser a tiny breather
  await new Promise(resolve => setTimeout(resolve, 100));

  try {
    poseLandmarker = await PoseLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task",
        delegate: "CPU"
      },
      runningMode: "VIDEO",
      numPoses: 1,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
      outputSegmentationMasks: true,
    });
  } catch(e) {
    console.error("Failed to load poseLandmarker", e);
    throw e;
  }

  await new Promise(resolve => setTimeout(resolve, 100));

  try {
    faceLandmarker = await FaceLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task",
        delegate: "CPU"
      },
      runningMode: "VIDEO",
      outputFaceBlendshapes: true,
      numFaces: 1,
    });
  } catch(e) {
    console.error("Failed to load faceLandmarker", e);
    throw e;
  }

  return { handLandmarker, poseLandmarker, faceLandmarker };
}
