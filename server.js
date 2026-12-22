const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const EventEmitter = require('events');
const { exec } = require('child_process');
const ffmpegPath = require('ffmpeg-static');
const YTDlpWrap = require('yt-dlp-wrap').default;

const app = express();
const PORT = process.env.PORT || 3000;

const BIN_DIR = path.join(__dirname, 'bin');
const YT_DLP_FILENAME = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
const YT_DLP_PATH = path.join(BIN_DIR, YT_DLP_FILENAME);
const DOWNLOADS_DIR = path.join(__dirname, 'downloads');
const COOKIES_PATH = process.env.COOKIES_PATH || '/etc/secrets/cookies.txt';
const PROXY_URL = process.env.PROXY_URL || '';

fs.mkdirSync(BIN_DIR, { recursive: true });
fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (req, res) => {
  const indexPath = path.join(__dirname, 'public', 'index.html');
  if (fs.existsSync(indexPath)) {
    return res.sendFile(indexPath);
  }
  return res.status(404).send('public/index.html not found in deployment');
});

let ytDlpInstance = null;
let ytDlpInitPromise = null;

async function getYtDlp() {
  if (ytDlpInstance) return ytDlpInstance;
  if (!ytDlpInitPromise) {
    ytDlpInitPromise = (async () => {
      if (!fs.existsSync(YT_DLP_PATH)) {
        console.log('Downloading standalone yt-dlp binary...');
        await YTDlpWrap.downloadFromGithub(YT_DLP_PATH);
        if (process.platform !== 'win32') {
          fs.chmodSync(YT_DLP_PATH, 0o755);
        }
        console.log('yt-dlp binary ready at', YT_DLP_PATH);
      }
      ytDlpInstance = new YTDlpWrap(YT_DLP_PATH);
      return ytDlpInstance;
    })();
  }
  return ytDlpInitPromise;
}

const jobs = new Map();
const jobEvents = new EventEmitter();
jobEvents.setMaxListeners(100);

function emitJobUpdate(job) {
  jobEvents.emit(`update:${job.id}`, sanitizeJobForClient(job));
}

function sanitizeJobForClient(job) {
  return {
    id: job.id,
    status: job.status,
    progress: job.progress,
    stage: job.stage,
    platform: job.platform,
    format: job.format,
    title: job.title,
    uploader: job.uploader,
    duration: job.duration,
    thumbnail: job.thumbnail,
    filename: job.downloadFilename,
    fileSize: job.fileSize,
    error: job.error,
    previewUrl: job.status === 'ready' ? `/api/preview/${job.id}` : null,
    downloadUrl: job.status === 'ready' ? `/api/download/${job.id}` : null
  };
}

function validatePlatformUrl(platform, rawUrl) {
  if (platform !== 'youtube' && platform !== 'instagram') {
    throw new Error('Please select a valid platform: YouTube or Instagram.');
  }
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new Error('Please paste a video or post URL.');
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('That does not look like a valid URL. Include https:// and try again.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// links are supported.');
  }

  const host = parsed.hostname.toLowerCase();
  const isYouTube =
    host === 'youtu.be' ||
    host === 'youtube.com' ||
    host.endsWith('.youtube.com');
  const isInstagram =
    host === 'instagram.com' ||
    host.endsWith('.instagram.com') ||
    host === 'instagr.am';

  if (platform === 'youtube' && !isYouTube) {
    if (isInstagram) {
      throw new Error('You pasted an Instagram link, but YouTube is selected. Switch to Instagram in Step 1!');
    }
    throw new Error('Please enter a valid YouTube link (youtube.com or youtu.be).');
  }

  if (platform === 'instagram' && !isInstagram) {
    if (isYouTube) {
      throw new Error('You pasted a YouTube link, but Instagram is selected. Switch to YouTube in Step 1!');
    }
    throw new Error('Please enter a valid Instagram link (instagram.com).');
  }

  return parsed.toString();
}

function sanitizeFilename(name, fallback) {
  if (!name || typeof name !== 'string') return fallback;
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned || fallback;
}

function formatDuration(seconds) {
  if (!seconds || Number.isNaN(seconds)) return null;
  const total = Math.round(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

async function processJob(jobId) {
  const job = jobs.get(jobId);
  if (!job) return;

  const jobDir = path.join(DOWNLOADS_DIR, jobId);
  fs.mkdirSync(jobDir, { recursive: true });

  try {
    job.status = 'converting';
    job.progress = 10;
    job.stage = job.format === 'mp3' ? 'Fetching & converting to MP3...' : 'Fetching & converting to MP4...';
    emitJobUpdate(job);

    const ytDlp = await getYtDlp();

    const outputTemplate = path.join(jobDir, 'media.%(ext)s');
    const args = [
      job.url,
      '--no-playlist',
      '--no-warnings',
      '--no-check-certificates',
      '--no-cache-dir',
      '--force-ipv4',
      '--write-info-json',
      '--concurrent-fragments',
      '8',
      '--http-chunk-size',
      '10M',
      '--ffmpeg-location',
      ffmpegPath,
      '-o',
      outputTemplate
    ];

    if (job.platform === 'youtube') {
      args.push('--extractor-args', 'youtube:player_client=android_vr,web');
    }
    if (COOKIES_PATH && fs.existsSync(COOKIES_PATH)) {
      args.push('--cookies', COOKIES_PATH);
    }
    if (PROXY_URL) {
      args.push('--proxy', PROXY_URL);
    }

    if (job.format === 'mp3') {
      args.push(
        '-f',
        'ba[ext=m4a]/ba/b',
        '-x',
        '--audio-format',
        'mp3',
        '--audio-quality',
        '2',
        '--postprocessor-args',
        'ffmpeg:-threads 0'
      );
    } else {
      args.push(
        '-f',
        'bv*[height<=1080][vcodec^=avc]+ba[ext=m4a]/bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/bv*[height<=1080]+ba/b',
        '--merge-output-format',
        'mp4'
      );
    }

    let infoLoaded = false;
    const tryLoadInfoJson = () => {
      if (infoLoaded) return;
      const infoPath = path.join(jobDir, 'media.info.json');
      if (fs.existsSync(infoPath)) {
        try {
          const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
          const baseTitle = sanitizeFilename(
            info.title || info.description?.slice(0, 60),
            `${job.platform}-${jobId.slice(0, 6)}`
          );
          job.title = info.title || baseTitle;
          job.uploader =
            info.uploader ||
            info.channel ||
            info.creator ||
            (job.platform === 'youtube' ? 'YouTube Creator' : 'Instagram Creator');
          job.duration = formatDuration(info.duration);
          job.thumbnail = info.thumbnail || null;
          job.downloadFilename = `${baseTitle}.${job.format}`;
          infoLoaded = true;
          emitJobUpdate(job);
        } catch {
          // Wait until file is completely written
        }
      }
    };

    await new Promise((resolve, reject) => {
      const emitter = ytDlp.exec(args);
      job.process = emitter.ytDlpProcess || null;
      let stderrText = '';

      emitter.on('progress', (progress) => {
        if (job.cancelled) return;
        tryLoadInfoJson();
        if (typeof progress.percent === 'number') {
          const scaled = Math.min(92, Math.max(15, Math.round(12 + progress.percent * 0.8)));
          if (scaled > job.progress) {
            job.progress = scaled;
            job.stage =
              scaled > 85
                ? `Finalizing ${job.format.toUpperCase()}...`
                : job.format === 'mp3'
                ? `Downloading & converting MP3 (${Math.round(progress.percent)}%)...`
                : `Downloading video & audio (${Math.round(progress.percent)}%)...`;
            emitJobUpdate(job);
          }
        }
      });

      emitter.on('ytDlpEvent', (eventType) => {
        if (job.cancelled) return;
        tryLoadInfoJson();
        if (eventType === 'ExtractAudio' || eventType === 'Merger') {
          job.progress = Math.max(job.progress, 94);
          job.stage =
            eventType === 'Merger'
              ? 'Merging video & audio...'
              : 'Encoding MP3...';
          emitJobUpdate(job);
        }
      });

      emitter.on('error', (err) => {
        if (job.cancelled) return reject(new Error('CANCELLED'));
        const detail = [stderrText, err && err.message].filter(Boolean).join('\n');
        reject(new Error(detail || 'Conversion failed'));
      });

      emitter.on('close', (code) => {
        job.process = null;
        if (job.cancelled) return reject(new Error('CANCELLED'));
        tryLoadInfoJson();
        if (code === 0) resolve();
        else reject(new Error(stderrText.trim() || `Converter exited with code ${code}`));
      });

      if (emitter.ytDlpProcess && emitter.ytDlpProcess.stderr) {
        emitter.ytDlpProcess.stderr.on('data', (chunk) => {
          stderrText += chunk.toString();
        });
      }
    });

    if (job.cancelled) return;

    const files = fs.readdirSync(jobDir).filter((f) => !f.endsWith('.info.json'));
    const targetFile =
      files.find((f) => f.toLowerCase().endsWith(`.${job.format}`)) || files[0];

    if (!targetFile) {
      throw new Error('Converted file was not produced. The media may be private or unavailable.');
    }

    const finalPath = path.join(jobDir, targetFile);
    const stats = fs.statSync(finalPath);

    job.filePath = finalPath;
    job.fileSize = stats.size;
    job.status = 'ready';
    job.progress = 100;
    job.stage = 'Ready to preview & download!';
    emitJobUpdate(job);
  } catch (err) {
    if (job.cancelled || err.message === 'CANCELLED') {
      job.status = 'cancelled';
      job.stage = 'Cancelled';
      emitJobUpdate(job);
      fs.rm(jobDir, { recursive: true, force: true }, () => {});
      return;
    }
    console.error(`Job ${jobId} failed:`, err);
    job.status = 'error';
    job.stage = 'Conversion failed';
    job.error = friendlyErrorMessage(err.message, job.platform);
    emitJobUpdate(job);
  }
}

function friendlyErrorMessage(rawMessage = '', platform) {
  const msg = rawMessage.toLowerCase();
  if (msg.includes('confirm you') && msg.includes('bot')) {
    return 'YouTube blocked this cloud server IP (bot check). Try another video or run ClipSnap locally.';
  }
  if (msg.includes('private') || msg.includes('login required') || msg.includes('cookies')) {
    return `This ${platform === 'instagram' ? 'Instagram' : 'YouTube'} post is private or requires login, so it cannot be fetched publicly.`;
  }
  if (msg.includes('unavailable') || msg.includes('not available') || msg.includes('404')) {
    return 'This video or post is unavailable, deleted, or region-locked.';
  }
  if (msg.includes('unsupported url')) {
    return 'Unsupported URL format. Please paste a direct link to a video, Reel, or Short.';
  }
  const lines = rawMessage
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const errLine = lines.find((l) => l.startsWith('ERROR:')) || lines[lines.length - 1] || '';
  return errLine.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?/, '').slice(0, 220) || 'Something went wrong while converting this link.';
}

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    ytDlpReady: fs.existsSync(YT_DLP_PATH),
    ffmpegReady: fs.existsSync(ffmpegPath)
  });
});

app.post('/api/convert', (req, res) => {
  try {
    const { platform, format, url } = req.body || {};
    const normalizedUrl = validatePlatformUrl(platform, url);

    if (format !== 'mp3' && format !== 'mp4') {
      return res.status(400).json({ error: 'Please select MP3 or MP4 format.' });
    }

    const id = crypto.randomUUID();
    const job = {
      id,
      status: 'queued',
      progress: 4,
      stage: 'Queued for conversion...',
      platform,
      format,
      url: normalizedUrl,
      title: 'Preparing media...',
      uploader: '',
      duration: null,
      thumbnail: null,
      downloadFilename: `download.${format}`,
      filePath: null,
      fileSize: 0,
      error: null,
      createdAt: Date.now()
    };

    jobs.set(id, job);
    processJob(id);

    return res.status(202).json({ jobId: id, job: sanitizeJobForClient(job) });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.get('/api/job/:jobId', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Conversion job not found.' });
  return res.json(sanitizeJobForClient(job));
});

app.get('/api/progress/:jobId', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: 'Conversion job not found.' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const send = (payload) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  send(sanitizeJobForClient(job));
  if (job.status === 'ready' || job.status === 'error' || job.status === 'cancelled') {
    return res.end();
  }

  const listener = (payload) => {
    send(payload);
    if (payload.status === 'ready' || payload.status === 'error' || payload.status === 'cancelled') {
      jobEvents.removeListener(`update:${job.id}`, listener);
      res.end();
    }
  };

  jobEvents.on(`update:${job.id}`, listener);

  req.on('close', () => {
    jobEvents.removeListener(`update:${job.id}`, listener);
  });
});

app.post('/api/cancel/:jobId', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) return res.json({ ok: true });

  job.cancelled = true;
  job.status = 'cancelled';
  job.stage = 'Cancelled';

  if (job.process && job.process.pid) {
    const pid = job.process.pid;
    if (process.platform === 'win32') {
      exec(`taskkill /pid ${pid} /T /F`, () => {});
    } else {
      try {
        job.process.kill('SIGKILL');
      } catch {}
    }
    job.process = null;
  }

  emitJobUpdate(job);
  const jobDir = path.join(DOWNLOADS_DIR, job.id);
  fs.rm(jobDir, { recursive: true, force: true }, () => {});
  return res.json({ ok: true });
});

app.get('/api/preview/:jobId', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job || job.status !== 'ready' || !job.filePath || !fs.existsSync(job.filePath)) {
    return res.status(404).json({ error: 'Preview file not found or expired.' });
  }

  const mimeType = job.format === 'mp3' ? 'audio/mpeg' : 'video/mp4';
  res.setHeader('Content-Type', mimeType);
  return res.sendFile(job.filePath);
});

app.get('/api/download/:jobId', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job || job.status !== 'ready' || !job.filePath || !fs.existsSync(job.filePath)) {
    return res.status(404).json({ error: 'Download file not found or expired.' });
  }

  return res.download(job.filePath, job.downloadFilename);
});

// Clean up expired jobs every 10 minutes (files older than 30 minutes)
setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, job] of jobs.entries()) {
    if (job.createdAt < cutoff) {
      jobs.delete(id);
      const dir = path.join(DOWNLOADS_DIR, id);
      fs.rm(dir, { recursive: true, force: true }, () => {});
    }
  }
}, 10 * 60 * 1000).unref();

app.listen(PORT, () => {
  console.log(`ClipSnap running at http://localhost:${PORT}`);
  getYtDlp().catch((err) => console.error('Initial yt-dlp check failed:', err));
});
