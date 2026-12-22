(() => {
  const state = {
    step: 1,
    platform: null,
    format: null,
    activeEventSource: null,
    currentJobId: null
  };

  const stepTabs = document.querySelectorAll('.step-tab');
  const stepViews = {
    1: document.getElementById('view-step-1'),
    2: document.getElementById('view-step-2'),
    3: document.getElementById('view-step-3'),
    4: document.getElementById('view-step-4')
  };

  const summaryBar = document.getElementById('summary-bar');
  const chipPlatform = document.getElementById('chip-platform');
  const chipFormat = document.getElementById('chip-format');

  const platformBtns = document.querySelectorAll('.platform-btn');
  const formatBtns = document.querySelectorAll('.format-btn');
  const backBtns = document.querySelectorAll('[data-back]');

  const urlInput = document.getElementById('url-input');
  const pasteBtn = document.getElementById('paste-btn');
  const clearBtn = document.getElementById('clear-btn');
  const convertForm = document.getElementById('convert-form');
  const convertBtn = document.getElementById('convert-btn');

  const errorBox = document.getElementById('error-box');
  const errorText = document.getElementById('error-text');
  const progressPanel = document.getElementById('progress-panel');
  const progressStage = document.getElementById('progress-stage');
  const progressPct = document.getElementById('progress-pct');
  const progressFill = document.getElementById('progress-fill');
  const cancelBtn = document.getElementById('cancel-btn');

  const resultMetaLine = document.getElementById('result-meta-line');
  const resultThumb = document.getElementById('result-thumb');
  const resultDuration = document.getElementById('result-duration');
  const resultTitle = document.getElementById('result-title');
  const resultUploader = document.getElementById('result-uploader');
  const previewToggleBtn = document.getElementById('preview-toggle-btn');
  const previewBtnText = document.getElementById('preview-btn-text');
  const downloadBtn = document.getElementById('download-btn');
  const previewDrawer = document.getElementById('preview-drawer');
  const audioPreviewBox = document.getElementById('audio-preview-box');
  const videoPreviewBox = document.getElementById('video-preview-box');
  const audioPlayer = document.getElementById('audio-player');
  const videoPlayer = document.getElementById('video-player');
  const audioVisualizer = document.getElementById('audio-visualizer');
  const startOverBtn = document.getElementById('start-over-btn');
  const toastEl = document.getElementById('toast');

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => toastEl.classList.add('hidden'), 2800);
  }

  function showError(msg) {
    errorText.textContent = msg;
    errorBox.classList.remove('hidden');
  }

  function hideError() {
    errorBox.classList.add('hidden');
  }

  function formatBytes(bytes) {
    if (!bytes) return '—';
    const units = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    let val = bytes;
    while (val >= 1024 && i < units.length - 1) {
      val /= 1024;
      i++;
    }
    return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }

  function cancelActiveConversion() {
    if (state.activeEventSource) {
      state.activeEventSource.close();
      state.activeEventSource = null;
    }
    if (state.currentJobId) {
      const id = state.currentJobId;
      state.currentJobId = null;
      fetch(`/api/cancel/${id}`, { method: 'POST' }).catch(() => {});
    }
    convertBtn.disabled = false;
    convertBtn.querySelector('.btn-label').textContent = 'Convert Now';
    progressPanel.classList.add('hidden');
  }

  function goToStep(stepNum) {
    if (stepNum < 3 && state.currentJobId) {
      cancelActiveConversion();
    }
    state.step = stepNum;
    Object.entries(stepViews).forEach(([num, el]) => {
      el.classList.toggle('is-active', Number(num) === stepNum);
    });

    stepTabs.forEach((tab) => {
      const n = Number(tab.dataset.step);
      tab.classList.toggle('is-active', n === stepNum);
      tab.classList.toggle('is-done', n < stepNum);

      if (n === 1) tab.disabled = false;
      else if (n === 2) tab.disabled = !state.platform;
      else if (n === 3) tab.disabled = !(state.platform && state.format);
      else if (n === 4) tab.disabled = stepNum !== 4;
    });

    // Update summary chips
    if (stepNum > 1 && state.platform) {
      summaryBar.classList.remove('hidden');
      chipPlatform.textContent = state.platform === 'youtube' ? 'YouTube ✎' : 'Instagram ✎';
      chipPlatform.classList.remove('hidden');
    } else {
      summaryBar.classList.add('hidden');
      chipPlatform.classList.add('hidden');
    }

    if (stepNum > 2 && state.format) {
      chipFormat.textContent = `${state.format.toUpperCase()} ✎`;
      chipFormat.classList.remove('hidden');
    } else {
      chipFormat.classList.add('hidden');
    }

    if (stepNum === 3) {
      urlInput.placeholder =
        state.platform === 'youtube'
          ? 'Paste YouTube link (youtube.com/watch?v=... or youtu.be/...)'
          : 'Paste Instagram link (instagram.com/reel/...)';
      setTimeout(() => urlInput.focus(), 80);
    }
  }

  // Step 1: Pick YouTube or Instagram -> automatically advance to Step 2
  platformBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.platform = btn.dataset.platform;
      hideError();
      goToStep(2);
    });
  });

  // Step 2: Pick MP3 or MP4 -> automatically advance to Step 3
  formatBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.format = btn.dataset.format;
      hideError();
      goToStep(3);
    });
  });

  // Stepper & Summary Chip Navigation
  stepTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      if (!tab.disabled) goToStep(Number(tab.dataset.step));
    });
  });

  backBtns.forEach((btn) => {
    btn.addEventListener('click', () => goToStep(Number(btn.dataset.back)));
  });

  chipPlatform.addEventListener('click', () => goToStep(1));
  chipFormat.addEventListener('click', () => goToStep(2));

  // Step 3: Paste & Clear
  urlInput.addEventListener('input', () => {
    clearBtn.classList.toggle('hidden', !urlInput.value.trim());
    hideError();
  });

  clearBtn.addEventListener('click', () => {
    urlInput.value = '';
    clearBtn.classList.add('hidden');
    urlInput.focus();
  });

  pasteBtn.addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        urlInput.value = text.trim();
        clearBtn.classList.remove('hidden');
        hideError();
        showToast('Link pasted');
      }
    } catch {
      urlInput.focus();
      showToast('Press Ctrl+V to paste');
    }
  });

  cancelBtn.addEventListener('click', () => {
    cancelActiveConversion();
    showToast('Conversion cancelled');
  });

  // Convert Submit
  convertForm.addEventListener('submit', (e) => {
    e.preventDefault();
    hideError();
    const rawUrl = urlInput.value.trim();
    if (!rawUrl) {
      showError('Please paste a link first.');
      urlInput.focus();
      return;
    }
    startConversion(state.platform, state.format, rawUrl);
  });

  async function startConversion(platform, format, url) {
    cancelActiveConversion();

    convertBtn.disabled = true;
    convertBtn.querySelector('.btn-label').textContent = 'Converting...';
    progressPanel.classList.remove('hidden');
    progressStage.textContent = 'Starting...';
    progressPct.textContent = '6%';
    progressFill.style.width = '6%';

    try {
      const res = await fetch('/api/convert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform, format, url })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not start conversion.');
      state.currentJobId = data.jobId;
      listenToProgress(data.jobId);
    } catch (err) {
      finishWithError(err.message);
    }
  }

  function listenToProgress(jobId) {
    const es = new EventSource(`/api/progress/${jobId}`);
    state.activeEventSource = es;

    es.onmessage = (event) => {
      const job = JSON.parse(event.data);
      progressStage.textContent = job.stage || 'Processing...';
      progressPct.textContent = `${job.progress || 0}%`;
      progressFill.style.width = `${job.progress || 0}%`;

      if (job.status === 'ready') {
        es.close();
        state.activeEventSource = null;
        state.currentJobId = null;
        showStep4Ready(job);
      } else if (job.status === 'error') {
        es.close();
        state.activeEventSource = null;
        state.currentJobId = null;
        finishWithError(job.error || 'Conversion failed.');
      } else if (job.status === 'cancelled') {
        es.close();
        state.activeEventSource = null;
        state.currentJobId = null;
      }
    };

    es.onerror = () => {
      es.close();
      state.activeEventSource = null;
      fetch(`/api/job/${jobId}`)
        .then((r) => r.json())
        .then((job) => {
          if (job.status === 'ready') showStep4Ready(job);
          else if (job.status === 'error') finishWithError(job.error);
          else finishWithError('Connection lost. Please try again.');
        })
        .catch(() => finishWithError('Connection lost.'));
    };
  }

  function finishWithError(msg) {
    convertBtn.disabled = false;
    convertBtn.querySelector('.btn-label').textContent = 'Convert Now';
    progressPanel.classList.add('hidden');
    showError(msg);
  }

  function showStep4Ready(job) {
    convertBtn.disabled = false;
    convertBtn.querySelector('.btn-label').textContent = 'Convert Now';
    progressPanel.classList.add('hidden');

    resultMetaLine.textContent = `${job.format.toUpperCase()} • ${formatBytes(job.fileSize)}`;
    resultTitle.textContent = job.title || 'Converted Media';
    resultUploader.textContent = job.uploader || '';
    resultDuration.textContent = job.duration || job.format.toUpperCase();

    if (job.thumbnail) {
      resultThumb.src = job.thumbnail;
      resultThumb.style.display = 'block';
    } else {
      resultThumb.removeAttribute('src');
      resultThumb.style.display = 'none';
    }

    downloadBtn.href = job.downloadUrl;
    downloadBtn.setAttribute('download', job.filename || `download.${job.format}`);

    previewBtnText.textContent = 'Preview';
    previewDrawer.classList.add('hidden');
    audioPlayer.pause();
    videoPlayer.pause();

    if (job.format === 'mp3') {
      audioPreviewBox.classList.remove('hidden');
      videoPreviewBox.classList.add('hidden');
      videoPlayer.removeAttribute('src');
      audioPlayer.src = job.previewUrl;
    } else {
      videoPreviewBox.classList.remove('hidden');
      audioPreviewBox.classList.add('hidden');
      audioPlayer.removeAttribute('src');
      videoPlayer.src = job.previewUrl;
      if (job.thumbnail) videoPlayer.poster = job.thumbnail;
    }

    goToStep(4);
  }

  previewToggleBtn.addEventListener('click', () => {
    const isHidden = previewDrawer.classList.contains('hidden');
    previewDrawer.classList.toggle('hidden', !isHidden);
    previewBtnText.textContent = isHidden ? 'Hide Preview' : 'Preview';
    if (!isHidden) {
      audioPlayer.pause();
      videoPlayer.pause();
    }
  });

  downloadBtn.addEventListener('click', () => {
    showToast('Saving to your device Downloads...');
  });

  startOverBtn.addEventListener('click', () => {
    audioPlayer.pause();
    videoPlayer.pause();
    urlInput.value = '';
    clearBtn.classList.add('hidden');
    state.platform = null;
    state.format = null;
    goToStep(1);
  });

  audioPlayer.addEventListener('play', () => audioVisualizer.classList.add('is-playing'));
  audioPlayer.addEventListener('pause', () => audioVisualizer.classList.remove('is-playing'));
  audioPlayer.addEventListener('ended', () => audioVisualizer.classList.remove('is-playing'));

  // Tactile Button Click Ripple
  document.querySelectorAll('.big-card, .convert-cta, .action-btn').forEach((btn) => {
    btn.addEventListener('pointerdown', (e) => {
      const rect = btn.getBoundingClientRect();
      const size = Math.max(rect.width, rect.height) * 0.5;
      const ripple = document.createElement('span');
      ripple.className = 'btn-ripple';
      ripple.style.width = `${size}px`;
      ripple.style.height = `${size}px`;
      ripple.style.left = `${e.clientX - rect.left - size / 2}px`;
      ripple.style.top = `${e.clientY - rect.top - size / 2}px`;
      btn.appendChild(ripple);
      setTimeout(() => ripple.remove(), 500);
    });
  });
})();
