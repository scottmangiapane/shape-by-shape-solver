// The dialog that scans a puzzle card with the camera or from a photo.
(() => {
  'use strict';

  const Solver = window.ShapeByShapeSolver;
  const Scanner = window.ShapeByShapeCardScanner;
  const BOARD_SIZE = 6;
  const $ = id => document.getElementById(id);

  const SCAN_INTERVAL = 100; // ms between camera frames
  const SCAN_FRAME_SIZE = 640; // longest side of a camera frame, in pixels
  const SCAN_PHOTO_SIZE = 1280; // photos may show the card from further away
  const SCAN_MATCHES = 3; // identical readings needed before trusting the camera
  const SCAN_CONFIRM_TIME = 900; // ms to show the recognized card before importing

  const scan = {
    dialog: $('scan-dialog'),
    stage: $('scan-stage'),
    video: $('scan-video'),
    photo: $('scan-photo'),
    overlay: $('scan-overlay'),
    status: $('scan-status'),
    retryButton: $('scan-retry'),
    chooseButton: $('scan-choose'),
    fileInput: $('scan-file'),
    frame: document.createElement('canvas'),
    stream: null,
    timer: 0,
    onImport: null, // receives the reading once a card is recognized
    session: 0, // changes whenever the source does, so stale async work can stop
  };

  function setScanStatus(message, tone = '') {
    if (scan.status.textContent !== message) scan.status.textContent = message;
    scan.status.dataset.tone = tone;
  }

  function stopScanning() {
    scan.session++;
    window.clearTimeout(scan.timer);
    if (scan.stream) scan.stream.getTracks().forEach(track => track.stop());
    scan.stream = null;
    scan.video.srcObject = null;
    scan.overlay.width = scan.overlay.height = 1;
    return scan.session;
  }

  function showScanSource(source) {
    scan.stage.classList.toggle('is-off', !source);
    scan.video.hidden = source !== 'camera';
    scan.photo.hidden = source !== 'photo';
    scan.retryButton.hidden = source === 'camera';
  }

  // Copies a picture onto a canvas at a manageable size and looks for a card.
  function scanPicture(picture, width, height, canvas, maxSize) {
    const scale = Math.min(1, maxSize / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingQuality = 'high';
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    return Scanner.scan(context.getImageData(0, 0, canvas.width, canvas.height));
  }

  // Every real card is solvable, so a board without a solution was misread.
  function isPlausibleCard(board) {
    const { red, yellow } = Solver.solveBoth(board);
    return Boolean(red && yellow);
  }

  function drawScanOverlay(result, { width, height }, recognized) {
    const { overlay } = scan;
    overlay.width = width;
    overlay.height = height;
    if (!result) return;
    const context = overlay.getContext('2d');
    const project = Scanner.createProjection(result.corners);
    const line = (from, to) => {
      context.moveTo(...project(...from));
      context.lineTo(...project(...to));
    };
    const unit = Math.max(width, height) / SCAN_FRAME_SIZE;
    context.lineCap = 'round';
    if (recognized) {
      context.strokeStyle = 'rgba(255, 255, 255, .75)';
      context.lineWidth = unit;
      context.beginPath();
      for (let i = 1; i < BOARD_SIZE; i++) {
        line([i / BOARD_SIZE, 0], [i / BOARD_SIZE, 1]);
        line([0, i / BOARD_SIZE], [1, i / BOARD_SIZE]);
      }
      context.stroke();
    }
    context.strokeStyle = recognized ? '#3ddc97' : '#fff';
    context.lineWidth = 4 * unit;
    context.beginPath();
    line([0, 0], [1, 0]);
    line([1, 0], [1, 1]);
    line([1, 1], [0, 1]);
    line([0, 1], [0, 0]);
    context.stroke();
  }

  // Shows what was recognized for a moment, then hands it over.
  function importScan(result, size) {
    drawScanOverlay(result, size, true);
    setScanStatus('Card recognized!', 'success');
    scan.timer = window.setTimeout(() => {
      scan.dialog.close();
      scan.onImport(result);
    }, SCAN_CONFIRM_TIME);
  }

  function watchCamera(session) {
    let lastKey = '';
    let matches = 0;
    const rejected = new Set();

    const check = () => {
      if (session !== scan.session) return;
      const { videoWidth, videoHeight } = scan.video;
      if (videoWidth && scan.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        const result = scanPicture(scan.video, videoWidth, videoHeight, scan.frame, SCAN_FRAME_SIZE);
        drawScanOverlay(result, scan.frame, false);
        if (!result) {
          setScanStatus('Point the camera at the red and yellow pattern.');
        } else if (!result.board) {
          setScanStatus('Card found. Hold steady, move closer, and avoid glare.');
        } else {
          const key = JSON.stringify(result.board);
          matches = key === lastKey ? matches + 1 : 1;
          lastKey = key;
          if (matches >= SCAN_MATCHES && !rejected.has(key)) {
            if (isPlausibleCard(result.board)) {
              scan.video.pause();
              importScan(result, scan.frame);
              return;
            }
            rejected.add(key);
          }
          setScanStatus('Card found. Hold steady…');
        }
      }
      scan.timer = window.setTimeout(check, SCAN_INTERVAL);
    };
    check();
  }

  function cameraErrorMessage(error) {
    if (error.name === 'NotAllowedError') return 'Camera access is blocked. Allow it in your browser’s settings, or choose a photo of the card.';
    if (error.name === 'NotFoundError') return 'No camera was found. Choose a photo of the card instead.';
    return 'The camera could not be started. Choose a photo of the card instead.';
  }

  async function startCamera() {
    const session = stopScanning();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showScanSource(null);
      scan.retryButton.hidden = true;
      setScanStatus('The camera is not available here. Choose a photo of the card instead.');
      return;
    }
    showScanSource('camera');
    setScanStatus('Starting the camera…');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      if (session !== scan.session) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      scan.stream = stream;
      scan.video.srcObject = stream;
      await scan.video.play();
      watchCamera(session);
    } catch (error) {
      if (session !== scan.session) return;
      stopScanning();
      showScanSource(null);
      setScanStatus(cameraErrorMessage(error), 'error');
    }
  }

  async function scanPhoto(file) {
    const session = stopScanning();
    showScanSource('photo');
    setScanStatus('Reading the photo…');
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (session !== scan.session) return;
      const result = scanPicture(image, image.naturalWidth, image.naturalHeight, scan.photo, SCAN_PHOTO_SIZE);
      if (result && result.board && isPlausibleCard(result.board)) {
        importScan(result, scan.photo);
        return;
      }
      drawScanOverlay(result, scan.photo, false);
      setScanStatus(result
        ? 'The pattern could not be read. Try a sharper photo without glare.'
        : 'No puzzle card was found. Make sure the whole teal frame is visible.', 'error');
    } catch (error) {
      if (session !== scan.session) return;
      showScanSource(null);
      setScanStatus('That photo could not be opened. Try another one.', 'error');
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  scan.dialog.addEventListener('close', stopScanning);
  $('scan-close').addEventListener('click', () => scan.dialog.close());
  scan.retryButton.addEventListener('click', startCamera);
  scan.chooseButton.addEventListener('click', () => scan.fileInput.click());
  scan.fileInput.addEventListener('change', () => {
    const [file] = scan.fileInput.files;
    scan.fileInput.value = ''; // lets the same photo be chosen again
    if (file) scanPhoto(file);
  });

  window.ShapeByShapeScanDialog = {
    isOpen: () => scan.dialog.open,
    open(onImport) {
      scan.onImport = onImport;
      scan.dialog.showModal();
      startCamera();
    },
  };
})();
