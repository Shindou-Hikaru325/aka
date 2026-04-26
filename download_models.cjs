const https = require('https');
const fs = require('fs');
const path = require('path');

const models = [
  {
    url: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    dest: 'public/models/hand_landmarker.task'
  },
  {
    url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
    dest: 'public/models/pose_landmarker_lite.task'
  }
];

fs.mkdirSync('public/models', { recursive: true });

models.forEach(model => {
  const file = fs.createWriteStream(model.dest);
  https.get(model.url, response => {
    response.pipe(file);
    file.on('finish', () => {
      file.close();
      console.log(`Downloaded ${model.dest}`);
    });
  }).on('error', err => {
    fs.unlink(model.dest, () => {});
    console.error(`Error downloading ${model.dest}:`, err.message);
  });
});
