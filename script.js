(() => {
  'use strict';

  const GRID_SIZE = 20;
  let CELL_SIZE = 20;
  const HISTORY_KEY = 'snakeScoreHistory';
  const SOUND_KEY = 'snakeSoundEnabled';
  const MAX_HISTORY = 10;
  const BONUS_LIFETIME_MS = 6000;
  const BONUS_SPAWN_CHANCE = 0.18;
  const BONUS_POINTS = 30;
  const FOOD_POINTS = 10;
  const TIME_SPEED_INTERVAL_MS = 8000;

  const DIFFICULTY = {
    easy: {
      label: 'Easy',
      desc: 'Relaxed pace, great for beginners.',
      initialSpeed: 190,
      minSpeed: 110,
      foodSpeedDrop: 1,
      timeSpeedDrop: 1,
      bonusChance: 0.22,
    },
    medium: {
      label: 'Medium',
      desc: 'Balanced speed and challenge.',
      initialSpeed: 150,
      minSpeed: 75,
      foodSpeedDrop: 2,
      timeSpeedDrop: 2,
      bonusChance: 0.18,
    },
    hard: {
      label: 'Hard',
      desc: 'Fast snake, bonus food is rare.',
      initialSpeed: 115,
      minSpeed: 50,
      foodSpeedDrop: 3,
      timeSpeedDrop: 3,
      bonusChance: 0.12,
    },
    extreme: {
      label: 'Extreme',
      desc: 'Blazing speed — for experts only.',
      initialSpeed: 85,
      minSpeed: 35,
      foodSpeedDrop: 4,
      timeSpeedDrop: 4,
      bonusChance: 0.08,
    },
  };

  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');
  const scoreEl = document.getElementById('score');
  const highScoreEl = document.getElementById('highScore');
  const speedLevelEl = document.getElementById('speedLevel');
  const overlay = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlayTitle');
  const overlayMessage = document.getElementById('overlayMessage');
  const startBtn = document.getElementById('startBtn');
  const pauseBtn = document.getElementById('pauseBtn');
  const restartBtn = document.getElementById('restartBtn');
  const soundBtn = document.getElementById('soundBtn');
  const installBtn = document.getElementById('installBtn');
  const scoreHistoryEl = document.getElementById('scoreHistory');
  const diffDescEl = document.getElementById('diffDesc');
  const bonusTimerEl = document.getElementById('bonusTimer');
  const bonusBarFillEl = document.getElementById('bonusBarFill');
  const diffPickers = document.querySelectorAll('.difficulty-picker');

  const canvasWrapper = document.querySelector('.canvas-wrapper');

  // Responsive canvas sizing: compute CELL_SIZE based on available wrapper size
  function resizeCanvas() {
    // Determine a good square size: prefer wrapper width but limit by viewport height
    const wrapperWidth = Math.max(48, Math.floor(canvasWrapper.clientWidth || window.innerWidth));
    const headerEl = document.querySelector('.header');
    const footerEl = document.querySelector('.footer');
    const headerHeight = headerEl ? headerEl.offsetHeight : 0;
    const footerHeight = footerEl ? footerEl.offsetHeight : 0;
    const availHeight = Math.max(120, window.innerHeight - headerHeight - footerHeight - 160);
    const targetPx = Math.max(120, Math.min(wrapperWidth, availHeight));

    // Compute cell size so the board is GRID_SIZE x GRID_SIZE and fits targetPx
    let cell = Math.floor(targetPx / GRID_SIZE);
    if (cell < 6) cell = 6; // minimum usable cell size
    CELL_SIZE = cell;

    const size = CELL_SIZE * GRID_SIZE;
    const dpr = Math.max(1, window.devicePixelRatio || 1);

    // Set CSS size (logical pixels) and actual canvas bitmap size for crisp rendering
    canvas.style.width = size + 'px';
    canvas.style.height = size + 'px';
    canvas.width = Math.floor(size * dpr);
    canvas.height = Math.floor(size * dpr);

    // Reset transform and scale to device pixel ratio so drawing uses logical pixels
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Re-render to apply new sizing
    render();
  }

  window.addEventListener('resize', () => {
    resizeCanvas();
  }, { passive: true });
  window.addEventListener('orientationchange', () => resizeCanvas());

  let snake = [];
  let direction = { x: 1, y: 0 };
  let nextDirection = { x: 1, y: 0 };
  let food = null;
  let bonusFood = null;
  let bonusExpiresAt = 0;
  let score = 0;
  let highScore = 0;
  let speedLevel = 1;
  let gameLoop = null;
  let speed = 150;
  let state = 'idle';
  let difficulty = 'medium';
  let soundEnabled = localStorage.getItem(SOUND_KEY) !== 'false';
  let audioCtx = null;
  let timeSpeedTimer = null;
  let bonusAnimFrame = null;
  let bonusPulse = 0;
  let deferredInstallPrompt = null;

  const isLocalFile = window.location.protocol === 'file:';

  // --- Audio (Web Audio API, no external files) ---
  function ensureAudio() {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume();
  }

  function playTone(freq, duration, type = 'square', volume = 0.08, slide = 0) {
    if (!soundEnabled) return;
    ensureAudio();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    if (slide) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), audioCtx.currentTime + duration);
    }
    gain.gain.setValueAtTime(volume, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + duration + 0.05);
  }

  function sfxEat() {
    playTone(520, 0.08, 'square', 0.07, 180);
  }

  function sfxBonus() {
    playTone(660, 0.06, 'sine', 0.09);
    setTimeout(() => playTone(880, 0.08, 'sine', 0.09), 60);
    setTimeout(() => playTone(1100, 0.1, 'sine', 0.08), 120);
  }

  function sfxGameOver() {
    playTone(220, 0.15, 'sawtooth', 0.07, -120);
    setTimeout(() => playTone(140, 0.25, 'sawtooth', 0.06, -60), 120);
  }

  function sfxPause() {
    playTone(330, 0.06, 'triangle', 0.05);
  }

  function sfxSpeedUp() {
    playTone(400, 0.05, 'triangle', 0.04, 100);
  }

  function updateSoundBtn() {
    soundBtn.textContent = soundEnabled ? '🔊' : '🔇';
    soundBtn.classList.toggle('muted', !soundEnabled);
  }

  // --- Score history ---
  function loadHistory() {
    try {
      return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    } catch {
      return [];
    }
  }

  function saveHistoryEntry(entry) {
    const history = loadHistory();
    history.push(entry);
    history.sort((a, b) => b.score - a.score || b.timestamp - a.timestamp);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, MAX_HISTORY)));
    renderHistory();
  }

  function renderHistory() {
    const history = loadHistory();
    highScore = history.length ? history[0].score : 0;
    highScoreEl.textContent = highScore;

    if (!history.length) {
      scoreHistoryEl.innerHTML = '<li class="score-empty">No games yet — play to set records!</li>';
      return;
    }

    scoreHistoryEl.innerHTML = history.map((entry, i) => {
      const date = new Date(entry.timestamp);
      const dateStr = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      const diffLabel = DIFFICULTY[entry.difficulty]?.label || entry.difficulty;
      return `<li>
        <span class="score-pts">${i + 1}. ${entry.score} pts</span>
        <span class="score-meta">${diffLabel}<br>${dateStr}</span>
      </li>`;
    }).join('');
  }

  // --- Difficulty ---
  function getDiffConfig() {
    return DIFFICULTY[difficulty] || DIFFICULTY.medium;
  }

  function setDifficulty(diff) {
    if (state === 'running' || state === 'paused') return;
    difficulty = diff;
    diffPickers.forEach((picker) => {
      picker.querySelectorAll('.diff-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.diff === diff);
        btn.disabled = state === 'running' || state === 'paused';
      });
    });
    diffDescEl.textContent = getDiffConfig().desc;
  }

  diffPickers.forEach((picker) => {
    picker.addEventListener('click', (e) => {
      const btn = e.target.closest('.diff-btn');
      if (!btn) return;
      setDifficulty(btn.dataset.diff);
    });
  });

  // --- Food spawning ---
  function getOccupiedCells() {
    const set = new Set(snake.map((s) => `${s.x},${s.y}`));
    if (food) set.add(`${food.x},${food.y}`);
    if (bonusFood) set.add(`${bonusFood.x},${bonusFood.y}`);
    return set;
  }

  function spawnFood() {
    const occupied = getOccupiedCells();
    let x, y, attempts = 0;
    do {
      x = Math.floor(Math.random() * GRID_SIZE);
      y = Math.floor(Math.random() * GRID_SIZE);
      attempts++;
    } while (occupied.has(`${x},${y}`) && attempts < 500);
    food = { x, y };

    const cfg = getDiffConfig();
    if (!bonusFood && Math.random() < cfg.bonusChance) {
      spawnBonusFood();
    }
  }

  function spawnBonusFood() {
    const occupied = getOccupiedCells();
    let x, y, attempts = 0;
    do {
      x = Math.floor(Math.random() * GRID_SIZE);
      y = Math.floor(Math.random() * GRID_SIZE);
      attempts++;
    } while (occupied.has(`${x},${y}`) && attempts < 500);
    bonusFood = { x, y };
    bonusExpiresAt = performance.now() + BONUS_LIFETIME_MS;
    bonusTimerEl.classList.remove('hidden');
    startBonusTimer();
  }

  function clearBonusFood() {
    bonusFood = null;
    bonusExpiresAt = 0;
    bonusTimerEl.classList.add('hidden');
    if (bonusAnimFrame) {
      cancelAnimationFrame(bonusAnimFrame);
      bonusAnimFrame = null;
    }
  }

  function startBonusTimer() {
    if (bonusAnimFrame) cancelAnimationFrame(bonusAnimFrame);

    function tick() {
      if (!bonusFood || state !== 'running') return;
      const remaining = bonusExpiresAt - performance.now();
      if (remaining <= 0) {
        clearBonusFood();
        render();
        return;
      }
      bonusBarFillEl.style.width = `${(remaining / BONUS_LIFETIME_MS) * 100}%`;
      bonusAnimFrame = requestAnimationFrame(tick);
    }
    tick();
  }

  // --- Init ---
  function initGame() {
    const mid = Math.floor(GRID_SIZE / 2);
    snake = [
      { x: mid - 1, y: mid },
      { x: mid - 2, y: mid },
      { x: mid - 3, y: mid },
    ];
    direction = { x: 1, y: 0 };
    nextDirection = { x: 1, y: 0 };
    score = 0;
    speedLevel = 1;
    const cfg = getDiffConfig();
    speed = cfg.initialSpeed;
    scoreEl.textContent = score;
    speedLevelEl.textContent = speedLevel;
    clearBonusFood();
    spawnFood();
  }

  // --- Rendering ---
  function drawGrid() {
    ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--grid').trim();
    ctx.lineWidth = 0.5;
    for (let i = 0; i <= GRID_SIZE; i++) {
      ctx.beginPath();
      ctx.moveTo(i * CELL_SIZE, 0);
      ctx.lineTo(i * CELL_SIZE, GRID_SIZE * CELL_SIZE);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i * CELL_SIZE);
      ctx.lineTo(GRID_SIZE * CELL_SIZE, i * CELL_SIZE);
      ctx.stroke();
    }
  }

  function drawRoundedRect(x, y, w, h, radius, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
  }

  function drawSnake() {
    snake.forEach((segment, i) => {
      const px = segment.x * CELL_SIZE;
      const py = segment.y * CELL_SIZE;
      const pad = 1;
      const size = CELL_SIZE - pad * 2;
      const radius = i === 0 ? 5 : 3;

      if (i === 0) {
        drawRoundedRect(px + pad, py + pad, size, size, radius, '#3fb950');
        ctx.fillStyle = '#0d1117';
        const eyeSize = 3;
        const eyeOffset = 5;
        if (direction.x === 1) {
          ctx.fillRect(px + eyeOffset + 6, py + 5, eyeSize, eyeSize);
          ctx.fillRect(px + eyeOffset + 6, py + 12, eyeSize, eyeSize);
        } else if (direction.x === -1) {
          ctx.fillRect(px + eyeOffset, py + 5, eyeSize, eyeSize);
          ctx.fillRect(px + eyeOffset, py + 12, eyeSize, eyeSize);
        } else if (direction.y === -1) {
          ctx.fillRect(px + 5, py + eyeOffset, eyeSize, eyeSize);
          ctx.fillRect(px + 12, py + eyeOffset, eyeSize, eyeSize);
        } else {
          ctx.fillRect(px + 5, py + eyeOffset + 6, eyeSize, eyeSize);
          ctx.fillRect(px + 12, py + eyeOffset + 6, eyeSize, eyeSize);
        }
      } else {
        const alpha = Math.max(0.45, 1 - i * 0.015);
        drawRoundedRect(px + pad, py + pad, size, size, radius, `rgba(35, 134, 54, ${alpha})`);
      }
    });
  }

  function drawFoodItem(item, color, glow, pulse = false) {
    const px = item.x * CELL_SIZE;
    const py = item.y * CELL_SIZE;
    const pad = pulse ? 1 : 2;
    const baseSize = CELL_SIZE - pad * 2;
    const size = pulse ? baseSize + Math.sin(bonusPulse) * 2 : baseSize;

    ctx.shadowColor = glow;
    ctx.shadowBlur = pulse ? 14 : 8;
    drawRoundedRect(
      px + (CELL_SIZE - size) / 2,
      py + (CELL_SIZE - size) / 2,
      size,
      size,
      size / 2,
      color
    );
    ctx.shadowBlur = 0;

    if (pulse) {
      ctx.fillStyle = '#0d1117';
      ctx.font = `bold ${Math.floor(size * 0.55)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('★', px + CELL_SIZE / 2, py + CELL_SIZE / 2 + 1);
    }
  }

  function render() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawGrid();
    if (food) drawFoodItem(food, '#f78166', 'rgba(247, 129, 102, 0.5)');
    if (bonusFood) drawFoodItem(bonusFood, '#e3b341', 'rgba(227, 179, 65, 0.6)', true);
    drawSnake();
  }

  function animateBonus() {
    if (bonusFood && state === 'running') {
      bonusPulse += 0.15;
      render();
      requestAnimationFrame(animateBonus);
    }
  }

  // --- Speed ---
  function applySpeedChange() {
    speedLevel += 1;
    speedLevelEl.textContent = speedLevel;
    sfxSpeedUp();
    restartLoop();
  }

  function increaseSpeedFromFood() {
    const cfg = getDiffConfig();
    const prev = speed;
    speed = Math.max(cfg.minSpeed, speed - cfg.foodSpeedDrop);
    if (speed < prev) applySpeedChange();
    else restartLoop();
  }

  function startTimeSpeedIncrease() {
    clearInterval(timeSpeedTimer);
    timeSpeedTimer = setInterval(() => {
      if (state !== 'running') return;
      const cfg = getDiffConfig();
      const prev = speed;
      speed = Math.max(cfg.minSpeed, speed - cfg.timeSpeedDrop);
      if (speed < prev) applySpeedChange();
    }, TIME_SPEED_INTERVAL_MS);
  }

  function stopTimeSpeedIncrease() {
    clearInterval(timeSpeedTimer);
    timeSpeedTimer = null;
  }

  function restartLoop() {
    clearInterval(gameLoop);
    gameLoop = setInterval(update, speed);
  }

  // --- Game logic ---
  function update() {
    direction = { ...nextDirection };

    const head = {
      x: snake[0].x + direction.x,
      y: snake[0].y + direction.y,
    };

    if (head.x < 0 || head.x >= GRID_SIZE || head.y < 0 || head.y >= GRID_SIZE) {
      endGame();
      return;
    }

    if (snake.some((s) => s.x === head.x && s.y === head.y)) {
      endGame();
      return;
    }

    snake.unshift(head);

    let ate = false;

    if (food && head.x === food.x && head.y === food.y) {
      score += FOOD_POINTS;
      scoreEl.textContent = score;
      sfxEat();
      spawnFood();
      increaseSpeedFromFood();
      ate = true;
    }

    if (bonusFood && head.x === bonusFood.x && head.y === bonusFood.y) {
      score += BONUS_POINTS;
      scoreEl.textContent = score;
      sfxBonus();
      clearBonusFood();
      ate = true;
      increaseSpeedFromFood();
    }

    if (!ate) snake.pop();

    if (bonusFood && performance.now() >= bonusExpiresAt) {
      clearBonusFood();
    }

    render();
  }

  // --- State ---
  function setState(newState) {
    state = newState;
    pauseBtn.disabled = state !== 'running' && state !== 'paused';
    restartBtn.disabled = state === 'idle';
    pauseBtn.textContent = state === 'paused' ? 'Resume' : 'Pause';

    const lockDiff = state === 'running' || state === 'paused';
    diffPickers.forEach((picker) => {
      picker.querySelectorAll('.diff-btn').forEach((btn) => {
        btn.disabled = lockDiff;
      });
    });
  }

  function showOverlay(title, message, btnText, showDiff = false) {
    overlayTitle.textContent = title;
    overlayMessage.textContent = message;
    startBtn.textContent = btnText;
    document.getElementById('difficultyPicker').classList.toggle('hidden', !showDiff);
    overlay.classList.remove('hidden');
  }

  function hideOverlay() {
    overlay.classList.add('hidden');
  }

  function startGame() {
    ensureAudio();
    initGame();
    hideOverlay();
    setState('running');
    render();
    restartLoop();
    startTimeSpeedIncrease();
    if (bonusFood) startBonusTimer();
    animateBonus();
  }

  function pauseGame() {
    if (state === 'running') {
      clearInterval(gameLoop);
      stopTimeSpeedIncrease();
      setState('paused');
      sfxPause();
      showOverlay('Paused', 'Press Space or click Resume to continue.', 'Resume', false);
    } else if (state === 'paused') {
      hideOverlay();
      setState('running');
      restartLoop();
      startTimeSpeedIncrease();
      if (bonusFood) startBonusTimer();
      animateBonus();
      sfxPause();
    }
  }

  function restartGame() {
    clearInterval(gameLoop);
    stopTimeSpeedIncrease();
    initGame();
    hideOverlay();
    setState('running');
    render();
    restartLoop();
    startTimeSpeedIncrease();
    animateBonus();
  }

  function endGame() {
    clearInterval(gameLoop);
    stopTimeSpeedIncrease();
    clearBonusFood();
    setState('gameover');
    sfxGameOver();

    const beatRecord = score > 0 && score > highScore;

    if (score > 0) {
      saveHistoryEntry({
        score,
        difficulty,
        timestamp: Date.now(),
      });
    }

    const isRecord = beatRecord;
    showOverlay(
      'Game Over',
      `You scored ${score} on ${getDiffConfig().label}. ${isRecord ? '🏆 New high score!' : 'Try again!'}`,
      'Play Again',
      true
    );
  }

  // --- Input ---
  const KEY_MAP = {
    ArrowUp: { x: 0, y: -1 },
    ArrowDown: { x: 0, y: 1 },
    ArrowLeft: { x: -1, y: 0 },
    ArrowRight: { x: 1, y: 0 },
    w: { x: 0, y: -1 },
    s: { x: 0, y: 1 },
    a: { x: -1, y: 0 },
    d: { x: 1, y: 0 },
  };

  function setDirection(dir) {
    if (dir.x === -direction.x && dir.y === -direction.y) return;
    nextDirection = dir;
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === ' ') {
      e.preventDefault();
      if (state === 'running' || state === 'paused') pauseGame();
      return;
    }

    const dir = KEY_MAP[e.key];
    if (!dir) return;
    e.preventDefault();
    if (state !== 'running' && state !== 'paused') return;
    setDirection(dir);
  });

  startBtn.addEventListener('click', () => {
    if (state === 'paused') {
      hideOverlay();
      setState('running');
      restartLoop();
      startTimeSpeedIncrease();
      if (bonusFood) startBonusTimer();
      animateBonus();
    } else {
      startGame();
    }
  });

  pauseBtn.addEventListener('click', pauseGame);
  restartBtn.addEventListener('click', restartGame);

  soundBtn.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    localStorage.setItem(SOUND_KEY, soundEnabled);
    updateSoundBtn();
    if (soundEnabled) {
      ensureAudio();
      sfxPause();
    }
  });

  // D-pad — hold-friendly
  document.querySelectorAll('.dpad-btn').forEach((btn) => {
    const dirMap = {
      up: { x: 0, y: -1 },
      down: { x: 0, y: 1 },
      left: { x: -1, y: 0 },
      right: { x: 1, y: 0 },
    };

    const handle = (e) => {
      e.preventDefault();
      if (state !== 'running' && state !== 'paused') return;
      setDirection(dirMap[btn.dataset.dir]);
    };

    btn.addEventListener('click', handle);
    btn.addEventListener('touchstart', handle, { passive: false });
  });

  // Swipe on canvas
  let touchStartX = 0;
  let touchStartY = 0;

  canvas.addEventListener('touchstart', (e) => {
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }, { passive: true });

  canvas.addEventListener('touchend', (e) => {
    if (state !== 'running' && state !== 'paused') return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    const absDx = Math.abs(dx);
    const absDy = Math.abs(dy);
    if (Math.max(absDx, absDy) < 24) return;

    if (absDx > absDy) {
      setDirection(dx > 0 ? { x: 1, y: 0 } : { x: -1, y: 0 });
    } else {
      setDirection(dy > 0 ? { x: 0, y: 1 } : { x: 0, y: -1 });
    }
  }, { passive: true });

  // --- PWA install (http/https only; file:// uses local launcher instead) ---
  if (!isLocalFile) {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      installBtn.classList.remove('hidden');
    });

    installBtn.addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      installBtn.classList.add('hidden');
    });

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      });
    }
  }

  // --- Boot ---
  updateSoundBtn();
  renderHistory();
  setDifficulty('medium');
  // ensure canvas is sized for current viewport before first render
  resizeCanvas();
  initGame();
  render();
})();
