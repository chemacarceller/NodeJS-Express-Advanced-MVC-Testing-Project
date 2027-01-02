const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const { spawn } = require('child_process');

/**
 * Controller handling audio file uploads and asynchronous GPU transcription jobs
 * identified by `jobId` to prevent HTTP 504 Gateway Timeouts on long audio files.
 */
class ApiAudioScribeController {

    // --- PRIVATE STATIC CONSTANTS ---
    static #UPLOAD_DIR = path.resolve('uploads');
    static #PYTHON_PATH = path.resolve('./.venv/bin/python');
    static #SCRIPT_PATH = path.resolve('python/transcribe.py');
    static #ALLOWED_EXT = /\.(mp3|wav|m4a|ogg|webm|flac|aac|mp4)$/i;
    static #ALLOWED_LANGS = new Set(['es', 'en', 'de', 'fr']);
    static #MAX_FILE_SIZE = 100 * 1024 * 1024;    // 100 MB
    static #MAX_QUEUE_SIZE = 10;                  // Max concurrent/queued jobs
    static #JOB_RESULT_TTL_MS = 30 * 60 * 1000;   // Keep finished job results for 30 mins

    // Static initialization blocks execute once when Node.js loads the class
    static {
        if (!fs.existsSync(this.#UPLOAD_DIR)) {
            fs.mkdirSync(this.#UPLOAD_DIR, { recursive: true });
        }
    }

    static {
        this.#cleanOldUploads(24);
        setInterval(() => {
            this.#cleanOldUploads(24);
        }, 60 * 60 * 1000).unref();
    }

    // Single reusable Multer middleware instance
    static #upload = multer({
        storage: multer.diskStorage({
            destination: (req, file, cb) => cb(null, ApiAudioScribeController.#UPLOAD_DIR),
            filename: (req, file, cb) => {
                const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
                cb(null, uniqueSuffix + path.extname(file.originalname));
            }
        }),
        fileFilter: (req, file, cb) => {
            const isAudioMime = file.mimetype.startsWith('audio/');
            const isAllowedExt = ApiAudioScribeController.#ALLOWED_EXT.test(file.originalname);

            if (isAudioMime || isAllowedExt) {
                cb(null, true);
            } else {
                cb(new Error('The file must be in a valid audio format.'), false);
            }
        },
        limits: { fileSize: ApiAudioScribeController.#MAX_FILE_SIZE }
    }).single('audioFile');

    static async #cleanOldUploads(maxAgeHours = 24) {
        const maxAgeMs = maxAgeHours * 60 * 60 * 1000;
        const now = Date.now();

        try {
            const files = await fs.promises.readdir(ApiAudioScribeController.#UPLOAD_DIR);

            for (const file of files) {
                const filePath = path.join(ApiAudioScribeController.#UPLOAD_DIR, file);
                const stats = await fs.promises.stat(filePath).catch(() => null);

                if (stats && stats.isFile() && (now - stats.mtimeMs > maxAgeMs)) {
                    await fs.promises.unlink(filePath).catch(() => {});
                    console.log(`🧹 Old temporary file deleted (>24h): ${file}`);
                }
            }
        } catch (err) {
            console.error('⚠️ Error while cleaning up old files in UPLOAD_DIR:', err.message);
        }
    }

    // --- PRIVATE INSTANCE STATE ---
    #queue = Promise.resolve();
    #activeJobId = null;
    #jobs = new Map(); // jobId -> JobRecord

    constructor() {
        this.getStatus = this.getStatus.bind(this);
        this.transcribe = this.transcribe.bind(this);
        this.uploadAudioFile = this.uploadAudioFile.bind(this);
        this.abortTranscription = this.abortTranscription.bind(this);

        // Periodically purge finished job records from memory after TTL expires
        setInterval(() => {
            this.#purgeExpiredJobs();
        }, 5 * 60 * 1000).unref();
    }

    // --- PRIVATE METHODS ---

    #purgeExpiredJobs() {
        const now = Date.now();
        for (const [jobId, job] of this.#jobs.entries()) {
            const isFinished = ['completed', 'failed', 'aborted'].includes(job.status);
            if (isFinished && job.finishedAt && (now - job.finishedAt > ApiAudioScribeController.#JOB_RESULT_TTL_MS)) {
                this.#jobs.delete(jobId);
            }
        }
    }

    #getPendingJobsCount() {
        let count = 0;
        for (const job of this.#jobs.values()) {
            if (job.status === 'queued' || job.status === 'processing') {
                count++;
            }
        }
        return count;
    }

    #getQueuePosition(targetJobId) {
        let pos = 0;
        for (const [id, job] of this.#jobs.entries()) {
            if (job.status === 'queued') {
                pos++;
                if (id === targetJobId) return pos;
            }
        }
        return 0;
    }

    /**
     * Enqueues a background GPU transcription task and updates its job state lifecycle.
     */
    #enqueueJob(job, task) {
        const wrappedTask = async () => {
            if (job.aborted) {
                job.status = 'aborted';
                job.finishedAt = Date.now();
                return;
            }

            this.#activeJobId = job.id;
            job.status = 'processing';
            job.startedAt = Date.now();

            try {
                await task(job);
            } finally {
                if (this.#activeJobId === job.id) {
                    this.#activeJobId = null;
                }
            }
        };

        const nextTask = this.#queue.then(wrappedTask, wrappedTask);
        this.#queue = nextTask.catch(() => {});
    }

    #formatTimestamp(seconds) {
        const safeSeconds = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
        const hrs = Math.floor(safeSeconds / 3600);
        const mins = Math.floor((safeSeconds % 3600) / 60);
        const secs = Math.floor(safeSeconds % 60);
        const pad = (num) => String(num).padStart(2, '0');

        return hrs > 0
            ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}`
            : `${pad(mins)}:${pad(secs)}`;
    }

    #formatTranscriptionAsDialogue(whisperResult, speakerMap = {}) {
        if (!whisperResult || !Array.isArray(whisperResult.segments)) {
            return '';
        }

        const lines = [];
        let currentSpeaker = null;
        let currentStartTime = null;
        let currentText = '';

        for (const segment of whisperResult.segments) {
            const rawSpeaker = segment.speaker || 'UNKNOWN';
            const speaker = speakerMap[rawSpeaker] || rawSpeaker;
            const text = (segment.text || '').trim();

            if (!text) continue;

            if (speaker !== currentSpeaker) {
                if (currentSpeaker !== null) {
                    lines.push(`[${currentStartTime}] ${currentSpeaker} : ${currentText.trim()}`);
                }
                currentSpeaker = speaker;
                currentStartTime = this.#formatTimestamp(segment.start);
                currentText = text;
            } else {
                currentText += ` ${text}`;
            }
        }

        if (currentSpeaker !== null) {
            lines.push(`[${currentStartTime}] ${currentSpeaker} : ${currentText.trim()}`);
        }

        return lines.length > 0 ? `${lines.join('\n')}\n` : '';
    }

    #executeWhisper = process.env.TRANSCRIPTION_MODE === 'FastAPI'
        ? async (audioPath, job, options = {}, maxRetries = 3) => {
            const { language = 'es', speaker00 = 'SPEAKER_00', speaker01 = 'SPEAKER_01' } = options;

            for (let attempt = 1; attempt <= maxRetries; attempt++) {
                if (job.aborted) throw new Error('ABORTED');

                const abortController = new AbortController();
                job.abort = () => {
                    job.aborted = true;
                    abortController.abort();
                };

                try {
                    const fileBuffer = await fs.promises.readFile(audioPath);
                    const formData = new FormData();

                    formData.append('file', new Blob([fileBuffer]), path.basename(audioPath));
                    formData.append('language', language);
                    formData.append('speaker00', speaker00);
                    formData.append('speaker01', speaker01);

                    // 15-minute internal timeout for very long audio files
                    const signal = AbortSignal.any([
                        abortController.signal,
                        AbortSignal.timeout(900_000)
                    ]);

                    const response = await fetch(process.env.SPARK_WHISPER_URL, {
                        method: 'POST',
                        headers: {
                            'X-API-Key': process.env.SPARK_API_KEY,
                            'Connection': 'close'
                        },
                        body: formData,
                        signal
                    });

                    if (!response.ok) {
                        const errorDetail = await response.text();
                        throw new Error(`Spark API error (${response.status}): ${errorDetail}`);
                    }

                    const result = await response.json();
                    return JSON.stringify(result);

                } catch (err) {
                    if (err.name === 'AbortError' || job.aborted) {
                        throw new Error('ABORTED');
                    }

                    const netErrors = ['EPIPE', 'ECONNREFUSED', 'ECONNRESET'];
                    const isNetworkDrop = netErrors.includes(err.cause?.code);

                    if (isNetworkDrop && attempt < maxRetries) {
                        console.warn(`⚠️ Container unavailable (${err.cause.code}). Retrying (${attempt}/${maxRetries}) in 5s...`);
                        await new Promise((resolve) => setTimeout(resolve, 5000));
                        continue;
                    }

                    if (isNetworkDrop) {
                        const serviceErr = new Error('The transcription service is temporarily unavailable. Please try again.');
                        serviceErr.code = 'SERVICE_UNAVAILABLE';
                        throw serviceErr;
                    }

                    throw err;
                } finally {
                    job.abort = null;
                }
            }
        }
        : (audioPath, job, options = {}) => {
            const { language = 'es', speaker00 = 'SPEAKER_00', speaker01 = 'SPEAKER_01' } = options;

            return new Promise((resolve, reject) => {
                if (job.aborted) return reject(new Error('ABORTED'));

                const pythonProcess = spawn(
                    ApiAudioScribeController.#PYTHON_PATH,
                    [
                        ApiAudioScribeController.#SCRIPT_PATH,
                        audioPath,
                        language,
                        speaker00,
                        speaker01
                    ],
                    { env: { ...process.env, PYTHONIOENCODING: 'utf8' } }
                );

                pythonProcess.stdout.setEncoding('utf8');
                pythonProcess.stderr.setEncoding('utf8');
                job.process = pythonProcess;

                let textOutput = '';
                let errors = '';

                pythonProcess.stdout.on('data', (data) => { textOutput += data; });
                pythonProcess.stderr.on('data', (data) => { errors += data; });

                pythonProcess.on('error', (err) => {
                    reject(new Error(`Failed to spawn Python process: ${err.message}`));
                });

                pythonProcess.on('close', (code) => {
                    if (job.aborted) {
                        return reject(new Error('ABORTED'));
                    }
                    if (code !== 0) {
                        const finalMessage = textOutput.trim() || errors.trim();
                        return reject(new Error(`Python error (code ${code}): ${finalMessage}`));
                    }
                    resolve(textOutput.trim());
                });
            });
        };

    // --- PUBLIC ENDPOINTS ---

    /**
     * POST /upload-audio
     */
    uploadAudioFile(req, res) {
        ApiAudioScribeController.#upload(req, res, (err) => {
            if (err instanceof multer.MulterError) {
                return res.status(400).json({ error: `Upload error: ${err.message}` });
            }
            if (err) {
                return res.status(400).json({ error: err.message });
            }
            if (!req.file) {
                return res.status(400).json({ error: 'No file was uploaded.' });
            }

            return res.status(200).json({
                message: 'Audio uploaded successfully',
                filename: req.file.filename
            });
        });
    }

    /**
     * POST /transcribe
     * Immediately enqueues the transcription job and returns HTTP 202 Accepted with a `jobId`.
     */
    transcribe(req, res) {
        const { filename, language, speaker00, speaker01 } = req.body;
        if (!filename) {
            return res.status(400).json({ error: 'The filename was not received.' });
        }

        if (this.#getPendingJobsCount() >= ApiAudioScribeController.#MAX_QUEUE_SIZE) {
            return res.status(429).json({
                error: 'The transcription queue is currently full. Please try again in a few minutes.'
            });
        }

        const safeLanguage = ApiAudioScribeController.#ALLOWED_LANGS.has(language) ? language : 'es';

        const sanitizeSpeaker = (val, fallback) =>
            (typeof val === 'string' && val.trim())
                ? val.trim().replace(/[\r\n]/g, ' ').slice(0, 50)
                : fallback;

        const safeSpeaker00 = sanitizeSpeaker(speaker00, 'SPEAKER_00');
        const safeSpeaker01 = sanitizeSpeaker(speaker01, 'SPEAKER_01');

        const uniqueName = path.basename(filename);
        const fullAudioPath = path.join(ApiAudioScribeController.#UPLOAD_DIR, uniqueName);

        if (!fs.existsSync(fullAudioPath)) {
            return res.status(404).json({
                error: 'The audio file does not exist on the server. Please upload it again.'
            });
        }

        const jobId = crypto.randomUUID();
        const job = {
            id: jobId,
            filename: uniqueName,
            status: 'queued', // 'queued' | 'processing' | 'completed' | 'failed' | 'aborted'
            aborted: false,
            process: null,
            abort: null,
            createdAt: Date.now(),
            startedAt: null,
            finishedAt: null,
            result: null,
            error: null,
            retryable: false
        };

        this.#jobs.set(jobId, job);
        console.log(`🕒 Job ${jobId} queued for ${uniqueName} [lang=${safeLanguage}]`);

        // Run transcription asynchronously in the background
        this.#enqueueJob(job, async (currentJob) => {
            let shouldDeleteFile = false;

            try {
                console.log(`⏳ Job ${jobId} started processing ${uniqueName}...`);

                const jsonStringTranscription = await this.#executeWhisper(fullAudioPath, currentJob, {
                    language: safeLanguage,
                    speaker00: safeSpeaker00,
                    speaker01: safeSpeaker01
                });

                const jsonStart = jsonStringTranscription.indexOf('{');
                const jsonEnd = jsonStringTranscription.lastIndexOf('}');
                if (jsonStart === -1 || jsonEnd === -1) {
                    throw new Error('Whisper output does not contain valid JSON.');
                }

                const jsonResult = JSON.parse(jsonStringTranscription.substring(jsonStart, jsonEnd + 1));

                const speakerMap = {
                    SPEAKER_00: safeSpeaker00,
                    SPEAKER_01: safeSpeaker01
                };
                const formattedDialogue = this.#formatTranscriptionAsDialogue(jsonResult, speakerMap);

                currentJob.status = 'completed';
                currentJob.finishedAt = Date.now();
                currentJob.result = {
                    transcription: formattedDialogue,
                    raw: jsonResult
                };
                shouldDeleteFile = true;

                console.log(`✅ Job ${jobId} completed successfully.`);
            } catch (error) {
                currentJob.finishedAt = Date.now();

                if (error.message === 'ABORTED' || currentJob.aborted) {
                    currentJob.status = 'aborted';
                    shouldDeleteFile = true;
                    console.log(`🛑 Job ${jobId} aborted.`);
                    return;
                }

                console.error(`❌ Job ${jobId} failed:`, error.message);
                currentJob.status = 'failed';

                if (error.code === 'SERVICE_UNAVAILABLE') {
                    currentJob.error = error.message;
                    currentJob.retryable = true;
                } else {
                    currentJob.error = 'Internal server error while processing the audio file.';
                    currentJob.retryable = false;
                    shouldDeleteFile = true;
                }
            } finally {
                if (shouldDeleteFile) {
                    fs.promises.unlink(fullAudioPath).catch(() => {});
                }
            }
        });

        // Respond immediately so HTTP proxies never time out
        return res.status(202).json({
            success: true,
            jobId,
            status: job.status,
            queuePosition: this.#getQueuePosition(jobId)
        });
    }

    /**
     * GET /status/:jobId?
     * Returns detailed job status, queue position, and result payload once completed.
     */
    getStatus(req, res) {
        const jobId = req.params.jobId || req.query.jobId;

        if (!jobId) {
            const activeJob = this.#activeJobId ? this.#jobs.get(this.#activeJobId) : null;
            return res.json({
                activeFile: activeJob ? activeJob.filename : null,
                pendingJobs: this.#getPendingJobsCount()
            });
        }

        const job = this.#jobs.get(jobId);
        if (!job) {
            return res.status(404).json({ error: 'Job not found or expired.' });
        }

        const payload = {
            jobId: job.id,
            status: job.status,
            queuePosition: job.status === 'queued' ? this.#getQueuePosition(job.id) : 0
        };

        if (job.status === 'completed') {
            payload.transcription = job.result.transcription;
            payload.raw = job.result.raw;
        } else if (job.status === 'failed') {
            payload.error = job.error;
            payload.retryable = job.retryable;
        }

        return res.json(payload);
    }

    /**
     * POST /abort
     * Cancels a job by `jobId` (preferred) or `filename`.
     */
    abortTranscription(req, res) {
        const { jobId, filename } = req.body;
        let targetJob = null;

        if (jobId) {
            targetJob = this.#jobs.get(jobId);
        } else if (filename) {
            const uniqueName = path.basename(filename);
            for (const job of this.#jobs.values()) {
                if (job.filename === uniqueName && (job.status === 'queued' || job.status === 'processing')) {
                    targetJob = job;
                    break;
                }
            }
        }

        if (!targetJob) {
            return res.status(404).json({
                error: 'No active or queued transcription was found.'
            });
        }

        targetJob.aborted = true;
        if (targetJob.status === 'queued') {
            targetJob.status = 'aborted';
            targetJob.finishedAt = Date.now();
            const fullAudioPath = path.join(ApiAudioScribeController.#UPLOAD_DIR, targetJob.filename);
            fs.promises.unlink(fullAudioPath).catch(() => {});
        }

        if (typeof targetJob.abort === 'function') targetJob.abort();
        if (targetJob.process) targetJob.process.kill('SIGKILL');

        console.log(`🛑 Transcription aborted by the user (Job ${targetJob.id})`);
        return res.json({ success: true, message: 'Transcription aborted.' });
    }
}

module.exports = ApiAudioScribeController;