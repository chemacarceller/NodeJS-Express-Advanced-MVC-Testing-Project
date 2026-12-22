const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { spawn } = require('child_process');


// JavaScript class for audio transcription
class ApiAudioScribeController {

    // --- PRIVATE AND STATIC CONSTANTS ---
    static #UPLOAD_DIR = path.resolve('uploads');
    static #PYTHON_PATH = path.resolve('./.venv/bin/python');
    static #SCRIPT_PATH = path.resolve('python/transcribe.py');
    static #ALLOWED_EXT = /\.(mp3|wav|m4a|ogg|webm|flac|aac|mp4)$/i;

    // Both `static { ... }` blocks execute exactly once when Node.js reads and defines the class (upon application startup 
    // and the initial loading of the file), following the order in which they are written—from top to bottom:
    // The first block executes: it checks whether the `#UPLOAD_DIR` directory exists and creates it if it does not.
    // Immediately afterward, the second block executes: it triggers an initial cleanup of old files (`this.#cleanOldUploads(24)`) 
    // and sets up a recurring hourly timer.
    static { 
        if (!fs.existsSync(this.#UPLOAD_DIR)) fs.mkdirSync(this.#UPLOAD_DIR, { recursive: true }); 
    }
    static {
        this.#cleanOldUploads(24);
        setInterval(() => {
            this.#cleanOldUploads(24);
        }, 60 * 60 * 1000).unref();
    }

    
    // Single reusable Multer instance
    static #upload = multer({
        storage: multer.diskStorage({
            destination: (req, file, cb) => cb(null, ApiAudioScribeController.#UPLOAD_DIR),
            filename: (req, file, cb) => {
                const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
                cb(null, uniqueSuffix + path.extname(file.originalname));
            }
        }),
        fileFilter: (req, file, cb) => {
            if (file.mimetype.startsWith('audio/') || ApiAudioScribeController.#ALLOWED_EXT.test(file.originalname)) {
                cb(null, true);
            } else {
                cb(new Error('The file must be in a valid audio format.'), false);
            }
        },
        limits: { fileSize: 100 * 1024 * 1024 } // 100 MB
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


    // Private properties to queue GPU tasks sequentially, track the active file, and allow job cancellation
    #queue = Promise.resolve();
    #activeFile = null;
    #jobs = new Map(); 


    constructor() {
        // Methods exposed by this API
        this.getStatus = this.getStatus.bind(this);
        this.transcribe = this.transcribe.bind(this);
        this.uploadAudioFile = this.uploadAudioFile.bind(this);
        this.abortTranscription = this.abortTranscription.bind(this);
    }


    // --- PRIVATE METHODS ---

    // Enqueues the task and marks which file has its turn on the GPU
    #enqueue(filename, task) {

        const job = { aborted: false, process: null };
        this.#jobs.set(filename, job);

        const wrappedTask = async () => {
            if (job.aborted) {
                throw new Error('ABORTED');
            }
            this.#activeFile = filename;
            try {
                return await task(job);
            } finally {
                this.#activeFile = null;
                this.#jobs.delete(filename);
            }
        };

        const nextTask = this.#queue.then(wrappedTask, wrappedTask);
        this.#queue = nextTask.catch(() => {});
        return nextTask;
    }


    // Converts a raw duration in seconds into a readable timestamp format (MM:SS or HH:MM:SS)
    #formatTimestamp(seconds) {
        const hrs = Math.floor(seconds / 3600);
        const mins = Math.floor((seconds % 3600) / 60);
        const secs = Math.floor(seconds % 60);

        const pad = (num) => String(num).padStart(2, '0');

        return hrs > 0 
            ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` 
            : `${pad(mins)}:${pad(secs)}`;
    }


    // Groups consecutive WhisperX segments by speaker into a clean, timestamped dialogue script
    #formatTranscriptionAsDialogue(whisperResult, speakerMap = {}) {
        if (!whisperResult || !Array.isArray(whisperResult.segments)) {
            return "";
        }

        let formattedDialogue = "";
        let currentSpeaker = null;
        let currentStartTime = null;
        let text2Speech = "";

        whisperResult.segments.forEach(segment => {
            const rawSpeaker = segment.speaker || "UNKNOWN";
            // Reemplaza SPEAKER_00 / SPEAKER_01 por los nombres introducidos si existen
            const speaker = speakerMap[rawSpeaker] || rawSpeaker;
            const text = segment.text.trim();

            if (speaker !== currentSpeaker) {
                if (currentSpeaker !== null) {
                    formattedDialogue += `[${currentStartTime}] ${currentSpeaker} : ${text2Speech.trim()}\n`;
                }
                currentSpeaker = speaker;
                currentStartTime = this.#formatTimestamp(segment.start);
                text2Speech = text;
            } else {
                text2Speech += " " + text;
            }
        });

        if (currentSpeaker !== null) {
            formattedDialogue += `[${currentStartTime}] ${currentSpeaker} : ${text2Speech.trim()}\n`;
        }

        return formattedDialogue;
    }


    // Function that executes the transcription, either via Python script or FastAPI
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

                const cleanSpeaker00 = speaker00?.trim() || 'SPEAKER_00';
                const cleanSpeaker01 = speaker01?.trim() || 'SPEAKER_01';

                formData.append('file', new Blob([fileBuffer]), path.basename(audioPath));
                formData.append('language', language || 'es');
                formData.append('speaker00', cleanSpeaker00);
                formData.append('speaker01', cleanSpeaker01);

                const signal = AbortSignal.any([
                    abortController.signal,
                    AbortSignal.timeout(300000)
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
                if (err.name === 'AbortError' || job.aborted) throw new Error('ABORTED');

                const netErrors = ['EPIPE', 'ECONNREFUSED', 'ECONNRESET'];
                const isNetworkDrop = netErrors.includes(err.cause?.code);

                if (isNetworkDrop && attempt < maxRetries) {
                    console.warn(`⚠️ Container unavailable (${err.cause.code}). Retrying (${attempt}/${maxRetries}) in 5s...`);
                    await new Promise(resolve => setTimeout(resolve, 5000));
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

            const cleanSpeaker00 = speaker00?.trim() || 'SPEAKER_00';
            const cleanSpeaker01 = speaker01?.trim() || 'SPEAKER_01';

            const pythonProcess = spawn(
                ApiAudioScribeController.#PYTHON_PATH,
                [
                    ApiAudioScribeController.#SCRIPT_PATH,
                    audioPath,
                    language,
                    cleanSpeaker00,
                    cleanSpeaker01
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
                reject(new Error(`The Python process could not be started : ${err.message}`));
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




    


    // --- PUBLIC METHODS (ENDPOINTS) ---


    // Returns which file is currently being transcribed (or null if it is free)
    getStatus(req, res) {
        return res.json({ activeFile: this.#activeFile });
    }


    // Uploads an audio file to the server
    uploadAudioFile(req, res) {

        ApiAudioScribeController.#upload(req, res, (err) => {

            if (err instanceof multer.MulterError) {
                return res.status(400).json({ error: `Upload error : ${err.message}` });
            }
            if (err) {
                return res.status(400).json({ error: err.message });
            }
            if (!req.file) {
                return res.status(400).json({ error: 'No file was uploaded' });
            }

            return res.status(200).json({
                message: 'Audio uploaded successfully',
                filename: req.file.filename
            });
        });
    }


    // Validates the audio file, queues its WhisperX transcription, formats the output as dialogue, and cleans up the file afterward
    async transcribe(req, res) {

        const { filename, language, speaker00, speaker01 } = req.body;
        if (!filename) return res.status(400).json({ error: 'The filename was not received.' });

        const allowedLanguages = ['es', 'en', 'de', 'fr'];
        const safeLanguage = allowedLanguages.includes(language) ? language : 'es';

        const safeSpeaker00 = (typeof speaker00 === 'string' && speaker00.trim())
            ? speaker00.trim().replace(/[\r\n]/g, ' ').slice(0, 50)
            : 'SPEAKER_00';

        const safeSpeaker01 = (typeof speaker01 === 'string' && speaker01.trim())
            ? speaker01.trim().replace(/[\r\n]/g, ' ').slice(0, 50)
            : 'SPEAKER_01';

        const uniqueName = path.basename(filename);
        const fullAudioPath = path.join(ApiAudioScribeController.#UPLOAD_DIR, uniqueName);

        if (!fs.existsSync(fullAudioPath)) {
            return res.status(404).json({ error: 'The audio file does not exist on the server. Please upload it again.' });
        }

        let shouldDeleteFile = false;

        try {

            console.log(`🕒 Audio in queue : ${uniqueName} [lang=${safeLanguage}, speakers=${safeSpeaker00}/${safeSpeaker01}]`);

            const jsonStringTranscription = await this.#enqueue(uniqueName, (job) => {
                console.log(`⏳ Transcription and voice recognition : ${uniqueName}...`);
                return this.#executeWhisper(fullAudioPath, job, {
                    language: safeLanguage,
                    speaker00: safeSpeaker00,
                    speaker01: safeSpeaker01
                });
            });

            const jsonStart = jsonStringTranscription.indexOf('{');
            const jsonEnd = jsonStringTranscription.lastIndexOf('}');
            if (jsonStart === -1 || jsonEnd === -1) throw new Error("The Python output does not contain valid JSON.");

            const jsonResult = JSON.parse(jsonStringTranscription.substring(jsonStart, jsonEnd + 1));

            const speakerMap = {
                SPEAKER_00: safeSpeaker00,
                SPEAKER_01: safeSpeaker01
            };
            const formattedDialogue = this.#formatTranscriptionAsDialogue(jsonResult, speakerMap);

            shouldDeleteFile = true;

            return res.json({
                success: true,
                transcription: formattedDialogue,
                raw: jsonResult
            });

        } catch (error) {

            if (error.message === 'ABORTED' || error.name === 'TimeoutError') {
                shouldDeleteFile = true;
                return res.status(499).json({ aborted: true, message: 'Transcription cancelled by the user.' });
            }

            console.error('❌ Error in /transcribe:', error.message);

            if (error.code === 'SERVICE_UNAVAILABLE') {
                return res.status(503).json({
                    error: error.message,
                    retryable: true
                });
            }

            return res.status(500).json({ error: error.message || 'Internal error while processing audio with Whisper.' });

        } finally {

            this.#jobs.delete(uniqueName);
            if (shouldDeleteFile) fs.promises.unlink(fullAudioPath).catch(() => {});
        }
    }

    

    // Cancels a queued or running transcription job, kills the Python process if active, and deletes the temporary audio file
    abortTranscription(req, res) {

        const { filename } = req.body;
        if (!filename) return res.status(400).json({ error: 'A filename is required.' });

        const uniqueName = path.basename(filename);
        const job = this.#jobs.get(uniqueName);

        if (!job) return res.status(404).json({ error: 'No active or queued transcription has been found for this file.' });

        job.aborted = true;

        if (job.process) job.process.kill('SIGKILL');

        const fullAudioPath = path.join(ApiAudioScribeController.#UPLOAD_DIR, uniqueName);
        fs.promises.unlink(fullAudioPath).catch(() => {});

        console.log(`🛑 Transcription aborted by the user : ${uniqueName}`);
        return res.json({ success: true, message: 'Transcription aborted.' });
    }
}

module.exports = ApiAudioScribeController;