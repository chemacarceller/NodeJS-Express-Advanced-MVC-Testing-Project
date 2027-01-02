document.addEventListener('DOMContentLoaded', () => {
    // --- DOM ELEMENTS ---
    const layoutWrapper = document.getElementById('auLayoutWrapper');
    const fileInput = document.getElementById('audioInput');
    const dropZone = document.getElementById('dropZone');
    const previewBox = document.getElementById('previewBox');
    const fileNameDisplay = document.getElementById('fileName');
    const audioPreview = document.getElementById('audioPreview');
    const uploadBtn = document.getElementById('uploadBtn');
    const transcribeBtn = document.getElementById('transcribeBtn');
    const statusText = document.getElementById('status');
    const transcriptionText = document.getElementById('transcriptionText');
    const copyBtn = document.getElementById('copyBtn');
    const txtBtn = document.getElementById('txtBtn');
    const excelBtn = document.getElementById('excelBtn');
    const abortBtn = document.getElementById('abortBtn');
    const panelTitle = document.getElementById('panelTitle');

    // Progress card elements
    const progressCard = document.getElementById('progressCard');
    const progressSpinner = document.getElementById('progressSpinner');
    const progressTitle = document.getElementById('progressTitle');
    const progressSub = document.getElementById('progressSub');
    const progressTimer = document.getElementById('progressTimer');

    // Configuration inputs & post-transcription rename button
    const languageSelect = document.getElementById('languageSelect');
    const speaker00Input = document.getElementById('speaker00');
    const speaker01Input = document.getElementById('speaker01');
    const applySpeakersBtn = document.getElementById('applySpeakersBtn');

    // --- CONSTANTS & STATE ---
    const MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB
    const POLL_INTERVAL_MS = 2000;
    const URL_PROXY = `${window.location.origin}/audioanalyzerAI/api/audioscribe`;

    let uploadedFileName = null;
    let isTranscribing = false;
    let isCancelling = false;
    let currentJobId = null;
    let currentPreviewUrl = null;

    // Metadata captured for Excel summary sheet & post-transcription renaming
    let currentOriginalFileName = 'Unknown Audio';
    let currentFileSizeMB = '0.00';
    let currentAudioDuration = 0;
    let lastTranscriptionMeta = {
        language: 'es',
        speaker00: 'SPEAKER_00',
        speaker01: 'SPEAKER_01',
        rawSegments: []
    };

    // --- HELPER FUNCTIONS ---

    /**
     * Displays a status banner message to the user.
     * @param {string} message - Text to display.
     * @param {'loading'|'success'|'error'} type - CSS modifier class.
     */
    function showStatus(message, type) {
        if (!statusText) return;
        statusText.textContent = message;
        statusText.className = `au-status ${type}`;
        statusText.style.display = 'block';
    }

    /**
     * Enables or disables configuration inputs during active processing.
     * @param {boolean} disabled
     */
    function setConfigFieldsDisabled(disabled) {
        if (languageSelect) languageSelect.disabled = disabled;
        if (speaker00Input) speaker00Input.disabled = disabled;
        if (speaker01Input) speaker01Input.disabled = disabled;
    }

    /**
     * Enables or disables copy and download (TXT / Excel) buttons.
     * @param {boolean} enabled
     */
    function setExportButtonsEnabled(enabled) {
        if (copyBtn) copyBtn.disabled = !enabled;
        if (txtBtn) txtBtn.disabled = !enabled;
        if (excelBtn) excelBtn.disabled = !enabled;
    }

    /**
     * Escapes special regular expression characters in a string.
     * @param {string} str
     * @returns {string}
     */
    function escapeRegExp(str) {
        return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    /**
     * Formats seconds into `MM:SS` or `HH:MM:SS`.
     * @param {number} totalSeconds
     * @returns {string}
     */
    function formatDuration(totalSeconds) {
        if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '00:00';
        const hrs = Math.floor(totalSeconds / 3600);
        const mins = Math.floor((totalSeconds % 3600) / 60);
        const secs = Math.round(totalSeconds % 60);
        const pad = (n) => String(n).padStart(2, '0');
        return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
    }

    /**
     * Formats speaking duration as both `MM:SS` and raw seconds (e.g. `01:24 (84s)`).
     * @param {number} totalSeconds
     * @returns {string}
     */
    function formatSpeakingTime(totalSeconds) {
        if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '00:00 (0s)';
        const roundedSecs = Math.round(totalSeconds);
        return `${formatDuration(roundedSecs)} (${roundedSecs}s)`;
    }

    /**
     * Triggers a browser download for a given Blob object.
     * @param {Blob} blob
     * @param {string} filename
     */
    function triggerBlobDownload(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    /**
     * Parses formatted dialogue lines (`[MM:SS] Speaker : Text`) from the textarea
     * so manual user edits in the textarea are preserved in the Excel export.
     * @param {string} rawText
     * @returns {Array<{ turn: number, timestamp: string, speaker: string, text: string, wordCount: number }>}
     */
    function parseDialogueLines(rawText) {
        const lines = rawText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        const lineRegex = /^\[(\d{2}:\d{2}(?::\d{2})?)\]\s*(.+?)\s*:\s*(.*)$/;

        return lines.map((line, idx) => {
            const match = line.match(lineRegex);
            if (match) {
                const text = match[3].trim();
                const words = text ? text.split(/\s+/).length : 0;
                return {
                    turn: idx + 1,
                    timestamp: match[1],
                    speaker: match[2],
                    text,
                    wordCount: words
                };
            }
            const words = line ? line.split(/\s+/).length : 0;
            return {
                turn: idx + 1,
                timestamp: '-',
                speaker: 'Note',
                text: line,
                wordCount: words
            };
        });
    }

    /**
     * Computes exact speaking duration (in seconds) per speaker from WhisperX raw segments.
     * Maps `SPEAKER_00` / `SPEAKER_01` to the custom names currently active.
     * @param {Array<object>} segments
     * @param {string} speaker00Name
     * @param {string} speaker01Name
     * @returns {Map<string, number>}
     */
    function computeSpeakerDurations(segments, speaker00Name, speaker01Name) {
        const durationMap = new Map();
        if (!Array.isArray(segments)) return durationMap;

        const speakerLookup = {
            SPEAKER_00: speaker00Name,
            SPEAKER_01: speaker01Name
        };

        segments.forEach((seg) => {
            const rawSpk = seg.speaker || 'UNKNOWN';
            const mappedSpk = speakerLookup[rawSpk] || rawSpk;
            const start = Number(seg.start);
            const end = Number(seg.end);

            if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
                const segDuration = end - start;
                durationMap.set(mappedSpk, (durationMap.get(mappedSpk) || 0) + segDuration);
            }
        });

        return durationMap;
    }

    /**
     * Renders a high-DPI horizontal stacked bar & speaker participation chart
     * on an offscreen HTML5 Canvas and returns a base64 PNG data URL for ExcelJS.
     * @param {Array<{ name: string, percentage: number, words: number, turns: number, speakingTimeLabel: string, color: string }>} speakers
     * @returns {string|null} Base64 PNG string
     */
    function renderParticipationChartBase64(speakers) {
        if (!speakers || speakers.length === 0) return null;

        const width = 820;
        const height = 210 + speakers.length * 36;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        if (!ctx) return null;

        // Background card
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);

        // Subtle card border
        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = 2;
        ctx.strokeRect(1, 1, width - 2, height - 2);

        // Chart Title
        ctx.fillStyle = '#0F172A';
        ctx.font = 'bold 18px sans-serif';
        ctx.fillText('Speaker Participation Share (by Word Count)', 28, 38);

        ctx.fillStyle = '#64748B';
        ctx.font = '13px sans-serif';
        ctx.fillText('Distribution of spoken words, speaking time, and interventions across participants', 28, 60);

        // Horizontal Stacked Bar
        const barX = 28;
        const barY = 82;
        const barW = width - 56;
        const barH = 38;
        let currentX = barX;

        speakers.forEach((spk) => {
            const segW = Math.max(0, (spk.percentage / 100) * barW);
            if (segW > 0) {
                ctx.fillStyle = spk.color;
                ctx.fillRect(currentX, barY, segW, barH);

                // Percentage label inside bar segment if wide enough
                if (segW >= 54) {
                    ctx.fillStyle = '#FFFFFF';
                    ctx.font = 'bold 14px sans-serif';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(`${spk.percentage.toFixed(1)}%`, currentX + segW / 2, barY + barH / 2);
                }
                currentX += segW;
            }
        });

        // Reset text alignment for legend
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';

        // Detailed Legend Rows below bar
        let legendY = 152;
        speakers.forEach((spk) => {
            // Color dot
            ctx.fillStyle = spk.color;
            ctx.beginPath();
            ctx.arc(38, legendY - 5, 7, 0, Math.PI * 2);
            ctx.fill();

            // Speaker name
            ctx.fillStyle = '#0F172A';
            ctx.font = 'bold 14px sans-serif';
            ctx.fillText(spk.name, 56, legendY);

            // Stats aligned right
            ctx.fillStyle = '#475569';
            ctx.font = '14px sans-serif';
            ctx.textAlign = 'right';
            ctx.fillText(
                `${spk.percentage.toFixed(1)}%  ·  ${spk.speakingTimeLabel}  ·  ${spk.words} words  ·  ${spk.turns} turns`,
                width - 28,
                legendY
            );
            ctx.textAlign = 'left';

            legendY += 34;
        });

        return canvas.toDataURL('image/png');
    }

    // --- CAPTURE AUDIO DURATION ON METADATA LOAD ---

    if (audioPreview) {
        audioPreview.addEventListener('loadedmetadata', () => {
            currentAudioDuration = audioPreview.duration || 0;
        });
    }

    // --- FILE SELECTION & DRAG-AND-DROP ---

    if (fileInput) {
        fileInput.addEventListener('change', () => {
            const file = fileInput.files?.item(0);
            if (!file) return;

            // Validate file size on client side before allowing upload
            if (file.size > MAX_FILE_SIZE_BYTES) {
                showStatus('❌ File exceeds the maximum allowed size of 100 MB.', 'error');
                fileInput.value = '';
                return;
            }

            // Revoke previous object URL to prevent memory leaks on large files
            if (currentPreviewUrl) {
                URL.revokeObjectURL(currentPreviewUrl);
            }
            currentPreviewUrl = URL.createObjectURL(file);

            const sizeMB = (file.size / (1024 * 1024)).toFixed(2);
            currentOriginalFileName = file.name;
            currentFileSizeMB = sizeMB;
            currentAudioDuration = 0;

            fileNameDisplay.textContent = `🎵 ${file.name} (${sizeMB} MB)`;

            audioPreview.src = currentPreviewUrl;
            previewBox.style.display = 'block';

            statusText.style.display = 'none';
            transcribeBtn.style.display = 'none';
            if (applySpeakersBtn) applySpeakersBtn.style.display = 'none';
            uploadedFileName = null;
            setExportButtonsEnabled(false);
        });
    }

    if (dropZone) {
        dropZone.addEventListener('dragover', (e) => {
            if (isTranscribing) return;
            e.preventDefault();
            dropZone.classList.add('dragover');
        });

        dropZone.addEventListener('dragleave', () => {
            dropZone.classList.remove('dragover');
        });

        dropZone.addEventListener('drop', (e) => {
            if (isTranscribing) return;
            e.preventDefault();
            dropZone.classList.remove('dragover');

            if (e.dataTransfer?.files?.length) {
                fileInput.files = e.dataTransfer.files;
                fileInput.dispatchEvent(new Event('change'));
            }
        });
    }

    // --- UPLOAD AUDIO HANDLER ---

    if (uploadBtn) {
        uploadBtn.addEventListener('click', async () => {
            const file = fileInput.files?.item(0);
            if (!file) {
                showStatus('Please select an audio file first.', 'error');
                return;
            }

            const formData = new FormData();
            formData.append('audioFile', file);

            try {
                uploadBtn.disabled = true;
                transcribeBtn.style.display = 'none';
                if (applySpeakersBtn) applySpeakersBtn.style.display = 'none';
                showStatus('Uploading audio...', 'loading');

                const response = await fetch(`${URL_PROXY}/upload-audio`, {
                    method: 'POST',
                    body: formData
                });

                const data = await response.json();

                if (response.ok) {
                    showStatus(`✅ Success: ${data.message} (${data.filename})`, 'success');
                    uploadedFileName = data.filename;
                    transcribeBtn.style.display = 'block';
                    transcribeBtn.disabled = false;
                } else {
                    showStatus(`❌ Error: ${data.error || 'Upload failed'}`, 'error');
                }
            } catch (error) {
                showStatus('❌ Connection error with the server.', 'error');
                console.error('Upload error:', error);
            } finally {
                uploadBtn.disabled = false;
                transcriptionText.style.display = 'block';
                panelTitle.textContent = 'Transcription';
                transcriptionText.value = '';
                setExportButtonsEnabled(false);
            }
        });
    }

    // --- ASYNCHRONOUS JOB-BASED TRANSCRIPTION HANDLER (WITH LIVE TIMER & QUEUE TRACKING) ---

    if (transcribeBtn) {
        transcribeBtn.addEventListener('click', async () => {
            if (!uploadedFileName || isTranscribing) return;

            const language = languageSelect?.value || 'es';
            const languageLabel = languageSelect?.options[languageSelect.selectedIndex]?.text || language.toUpperCase();
            const speaker00 = speaker00Input?.value.trim() || 'SPEAKER_00';
            const speaker01 = speaker01Input?.value.trim() || 'SPEAKER_01';

            const myFileName = uploadedFileName.split(/[\\/]/).pop();

            // Lock UI during processing
            isTranscribing = true;
            isCancelling = false;
            transcribeBtn.disabled = true;
            if (fileInput) fileInput.disabled = true;
            if (uploadBtn) uploadBtn.disabled = true;
            if (dropZone) dropZone.style.pointerEvents = 'none';
            if (applySpeakersBtn) applySpeakersBtn.style.display = 'none';
            setConfigFieldsDisabled(true);
            setExportButtonsEnabled(false);

            // Keep abort button visible during both queue and active processing
            if (abortBtn) {
                abortBtn.style.display = 'inline-block';
                abortBtn.disabled = false;
            }

            layoutWrapper.classList.add('has-transcription');

            // Clear the textarea and prepare the progress card on the left
            transcriptionText.value = '';
            transcriptionText.placeholder = 'Transcription in progress... Results will appear here once finished.';
            if (statusText) statusText.style.display = 'none';
            if (progressCard) {
                progressCard.classList.remove('is-queued', 'is-processing', 'is-cancelling', 'is-cancelled');
                progressCard.style.display = 'block';
            }

            // Live elapsed timer state
            const startTimeMs = Date.now();
            let jobStatus = 'queued'; // 'queued' | 'processing'
            let queuePos = 1;

            const renderProgressStatus = () => {
                if (!isTranscribing || !progressCard) return;
                const elapsedSec = Math.floor((Date.now() - startTimeMs) / 1000);
                const formattedTime = formatDuration(elapsedSec);

                if (progressTimer) progressTimer.textContent = formattedTime;

                if (isCancelling) return;

                if (jobStatus === 'queued') {
                    progressCard.classList.remove('is-processing');
                    progressCard.classList.add('is-queued');
                    if (progressTitle) progressTitle.textContent = 'Queued for GPU processing';
                    if (progressSub) {
                        progressSub.textContent = queuePos > 1
                            ? `Position #${queuePos} in queue`
                            : 'Waiting for available worker...';
                    }
                } else {
                    progressCard.classList.remove('is-queued');
                    progressCard.classList.add('is-processing');
                    if (progressTitle) progressTitle.textContent = 'Transcribing & diarizing';
                    if (progressSub) progressSub.textContent = 'Processing audio segments...';
                }
            };

            renderProgressStatus();
            const timerInterval = setInterval(renderProgressStatus, 1000);

            const cleanupUI = (canRetry = false) => {
                clearInterval(timerInterval);
                const wasCancelled = isCancelling;
                isTranscribing = false;
                isCancelling = false;
                currentJobId = null;

                if (progressCard) {
                    if (wasCancelled) {
                        progressCard.classList.add('is-cancelled');
                        if (progressTitle) progressTitle.textContent = 'Cancelled';
                        if (progressSub) progressSub.textContent = 'Process stopped by user';

                        setTimeout(() => {
                            if (!isTranscribing) {
                                progressCard.style.display = 'none';
                                progressCard.classList.remove('is-queued', 'is-processing', 'is-cancelling', 'is-cancelled');
                            }
                        }, 2000);
                    } else {
                        progressCard.style.display = 'none';
                        progressCard.classList.remove('is-queued', 'is-processing', 'is-cancelling', 'is-cancelled');
                    }
                }

                transcriptionText.placeholder = 'The audio transcription will appear here...';

                transcribeBtn.disabled = !canRetry;
                if (!canRetry) {
                    uploadedFileName = null;
                    transcribeBtn.style.display = 'none';
                }

                setConfigFieldsDisabled(false);

                if (abortBtn) {
                    abortBtn.style.display = 'none';
                    abortBtn.disabled = false;
                }

                if (fileInput) {
                    if (!canRetry) fileInput.value = '';
                    fileInput.disabled = false;
                }

                if (dropZone) dropZone.style.pointerEvents = '';
                if (uploadBtn) uploadBtn.disabled = false;
            };

            try {
                // Step 1: Enqueue job and receive jobId immediately (HTTP 202 Accepted)
                const enqueueResponse = await fetch(`${URL_PROXY}/transcribe`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        filename: myFileName,
                        language,
                        speaker00,
                        speaker01
                    })
                });

                const enqueueData = await enqueueResponse.json();

                if (!enqueueResponse.ok || !enqueueData.jobId) {
                    transcriptionText.value = `Error starting transcription: ${enqueueData.error || 'Server failure'}`;
                    cleanupUI(false);
                    return;
                }

                currentJobId = enqueueData.jobId;
                jobStatus = enqueueData.status || 'queued';
                queuePos = enqueueData.queuePosition || 1;
                renderProgressStatus();

                // Step 2: Poll job status until terminal state ('completed', 'failed', 'aborted')
                const pollJob = async () => {
                    if (!isTranscribing || !currentJobId) return;

                    try {
                        const statusRes = await fetch(
                            `${URL_PROXY}/status/${encodeURIComponent(currentJobId)}?t=${Date.now()}`,
                            { cache: 'no-store' }
                        );

                        if (!statusRes.ok) {
                            if (statusRes.status === 404) {
                                transcriptionText.value = 'Error: Transcription job expired or was lost on the server.';
                                cleanupUI(false);
                                return;
                            }
                            setTimeout(pollJob, POLL_INTERVAL_MS);
                            return;
                        }

                        const statusData = await statusRes.json();
                        jobStatus = statusData.status;
                        queuePos = statusData.queuePosition || 0;

                        if (statusData.status === 'completed') {
                            const rawText = (statusData.transcription || '').trim();
                            const segments = Array.isArray(statusData.raw?.segments) ? statusData.raw.segments : [];

                            // Fallback duration calculation from Whisper's last segment if HTMLAudioElement had 0
                            if ((!currentAudioDuration || currentAudioDuration <= 0) && segments.length > 0) {
                                const lastSeg = segments[segments.length - 1];
                                if (typeof lastSeg.end === 'number') {
                                    currentAudioDuration = lastSeg.end;
                                }
                            }

                            lastTranscriptionMeta = {
                                language: languageLabel,
                                speaker00,
                                speaker01,
                                rawSegments: segments
                            };

                            if (rawText) {
                                transcriptionText.value = rawText
                                    .replace(/\*\*/g, '')
                                    .split(/\r?\n/)
                                    .map((line) => line.trim())
                                    .filter(Boolean)
                                    .join('\n');

                                setExportButtonsEnabled(true);
                                // Show post-transcription speaker rename button
                                if (applySpeakersBtn) {
                                    applySpeakersBtn.style.display = 'inline-block';
                                }
                            } else {
                                transcriptionText.value = 'No speech was detected in the audio file.';
                                setExportButtonsEnabled(false);
                            }

                            cleanupUI(false);
                        } else if (statusData.status === 'aborted') {
                            transcriptionText.value = 'Transcription cancelled by the user.';
                            setExportButtonsEnabled(false);
                            cleanupUI(false);
                        } else if (statusData.status === 'failed') {
                            const canRetry = Boolean(statusData.retryable);
                            transcriptionText.value = `Error during transcription: ${statusData.error || 'Server failure'}`;
                            setExportButtonsEnabled(false);
                            cleanupUI(canRetry);
                        } else {
                            // Still 'queued' or 'processing' -> schedule next poll
                            renderProgressStatus();
                            setTimeout(pollJob, POLL_INTERVAL_MS);
                        }
                    } catch (pollErr) {
                        // Tolerate momentary network hiccups during long transcriptions
                        console.warn('Transient polling error, retrying...', pollErr);
                        setTimeout(pollJob, POLL_INTERVAL_MS * 2);
                    }
                };

                setTimeout(pollJob, POLL_INTERVAL_MS);

            } catch (error) {
                console.error('Transcription enqueue error:', error);
                transcriptionText.value = 'Connection error while attempting to start the transcription.';
                cleanupUI(false);
            }
        });
    }

    // --- POST-TRANSCRIPTION SPEAKER RENAMING (100% CLIENT-SIDE) ---

    if (applySpeakersBtn) {
        const originalBtnText = applySpeakersBtn.textContent;

        applySpeakersBtn.addEventListener('click', () => {
            const currentText = transcriptionText.value;
            if (!currentText || !currentText.trim()) return;

            const oldSpk00 = lastTranscriptionMeta.speaker00 || 'SPEAKER_00';
            const oldSpk01 = lastTranscriptionMeta.speaker01 || 'SPEAKER_01';

            const newSpk00 = speaker00Input?.value.trim() || 'SPEAKER_00';
            const newSpk01 = speaker01Input?.value.trim() || 'SPEAKER_01';

            if (oldSpk00 === newSpk00 && oldSpk01 === newSpk01) {
                showStatus('Speaker names are already up to date.', 'success');
                return;
            }

            // Use a two-pass placeholder replacement to avoid collisions (e.g. swapping Speaker 00 and Speaker 01)
            const TOKEN_00 = '**SPK00_PLACEHOLDER**';
            const TOKEN_01 = '**SPK01_PLACEHOLDER**';

            const lines = currentText.split(/\r?\n/);
            const updatedLines = lines.map((line) => {
                let updated = line;

                if (oldSpk00 !== newSpk00) {
                    const regex00 = new RegExp(`^(\\[\\d{2}:\\d{2}(?::\\d{2})?\\]\\s*)${escapeRegExp(oldSpk00)}(\\s*:)`);
                    updated = updated.replace(regex00, `$1${TOKEN_00}$2`);
                }

                if (oldSpk01 !== newSpk01) {
                    const regex01 = new RegExp(`^(\\[\\d{2}:\\d{2}(?::\\d{2})?\\]\\s*)${escapeRegExp(oldSpk01)}(\\s*:)`);
                    updated = updated.replace(regex01, `$1${TOKEN_01}$2`);
                }

                return updated
                    .replace(TOKEN_00, newSpk00)
                    .replace(TOKEN_01, newSpk01);
            });

            transcriptionText.value = updatedLines.join('\n');

            // Update metadata so Excel summary & speaking duration map use the new speaker names
            lastTranscriptionMeta.speaker00 = newSpk00;
            lastTranscriptionMeta.speaker01 = newSpk01;

            showStatus(`✅ Speaker names updated (${newSpk00} / ${newSpk01}).`, 'success');
            applySpeakersBtn.textContent = 'Applied!';
            setTimeout(() => { applySpeakersBtn.textContent = originalBtnText; }, 2000);
        });
    }

    // --- ABORT TRANSCRIPTION HANDLER ---

    if (abortBtn) {
        abortBtn.addEventListener('click', async () => {
            if (!currentJobId) return;

            isCancelling = true;
            abortBtn.disabled = true;

            if (progressCard) {
                progressCard.classList.remove('is-queued', 'is-processing');
                progressCard.classList.add('is-cancelling');
            }
            if (progressTitle) progressTitle.textContent = 'Cancelling transcription...';
            if (progressSub) progressSub.textContent = 'Stopping worker process...';

            try {
                await fetch(`${URL_PROXY}/abort`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ jobId: currentJobId }),
                    keepalive: true
                });
            } catch (err) {
                console.error('Error sending the interruption request:', err);
            }
        });
    }

    // --- COPY TO CLIPBOARD HANDLER ---

    if (copyBtn) {
        const originalText = copyBtn.textContent;

        copyBtn.addEventListener('click', async () => {
            if (!transcriptionText.value.trim()) return;

            try {
                if (navigator.clipboard && window.isSecureContext) {
                    await navigator.clipboard.writeText(transcriptionText.value);
                } else {
                    transcriptionText.select();
                    transcriptionText.setSelectionRange(0, 99999);
                    const isOk = document.execCommand('copy');
                    window.getSelection()?.removeAllRanges();

                    if (!isOk) throw new Error('Fallback execCommand failed');
                }

                copyBtn.textContent = 'Copied!';
                setTimeout(() => { copyBtn.textContent = originalText; }, 2000);
            } catch (err) {
                console.error('Error copying to clipboard:', err);
                showStatus('Error copying text to clipboard.', 'error');
                copyBtn.textContent = 'Error';
                setTimeout(() => { copyBtn.textContent = originalText; }, 2000);
            }
        });
    }

    // --- DOWNLOAD TXT FILE HANDLER ---

    if (txtBtn) {
        const originalText = txtBtn.textContent;

        txtBtn.addEventListener('click', () => {
            try {
                const fileContent = transcriptionText.value;
                if (!fileContent || !fileContent.trim()) return;

                const baseName = currentOriginalFileName.replace(/\.[^/.]+$/, '') || 'transcription';
                const fileName = `${baseName}_${Date.now()}.txt`;

                // Prepend UTF-8 BOM (\uFEFF) so Windows Notepad opens accents properly
                const blob = new Blob(['\uFEFF' + fileContent], {
                    type: 'text/plain;charset=utf-8'
                });

                triggerBlobDownload(blob, fileName);

                txtBtn.textContent = 'Downloaded!';
                setTimeout(() => { txtBtn.textContent = originalText; }, 2000);
            } catch (err) {
                console.error('Error generating TXT file:', err);
                showStatus('Error generating the TXT file.', 'error');
                txtBtn.textContent = 'Error';
                setTimeout(() => { txtBtn.textContent = originalText; }, 2000);
            }
        });
    }

    // --- DOWNLOAD STYLED EXCEL (.XLSX) REPORT HANDLER ---

    if (excelBtn) {
        const originalText = excelBtn.textContent;

        excelBtn.addEventListener('click', async () => {
            try {
                const fileContent = transcriptionText.value;
                if (!fileContent || !fileContent.trim()) return;

                if (typeof window.ExcelJS === 'undefined') {
                    throw new Error('ExcelJS library is not loaded.');
                }

                excelBtn.disabled = true;
                excelBtn.textContent = 'Generating...';

                const rows = parseDialogueLines(fileContent);

                // Compute speaker speaking time from WhisperX raw segments
                const speakerDurations = computeSpeakerDurations(
                    lastTranscriptionMeta.rawSegments,
                    lastTranscriptionMeta.speaker00,
                    lastTranscriptionMeta.speaker01
                );

                // Compute speaker statistics (turns, words, speaking time)
                const speakerStats = new Map();
                let totalWords = 0;

                rows.forEach((r) => {
                    totalWords += r.wordCount;
                    const current = speakerStats.get(r.speaker) || {
                        turns: 0,
                        words: 0,
                        seconds: speakerDurations.get(r.speaker) || 0
                    };
                    current.turns += 1;
                    current.words += r.wordCount;
                    speakerStats.set(r.speaker, current);
                });

                // Shared color palette (Indigo & Slate corporate theme)
                const COLORS = {
                    primaryDark: 'FF1E293B',   // Slate 800
                    accentIndigo: 'FF4F46E5',  // Indigo 600
                    accentSoft: 'FFEEF2FF',    // Indigo 50
                    zebraRow: 'FFF8FAFC',      // Slate 50
                    borderGray: 'FFCBD5E1',    // Slate 300
                    textDark: 'FF0F172A',      // Slate 900
                    textMuted: 'FF475569',     // Slate 600
                    speaker0Badge: 'FFDBEAFE', // Blue 100
                    speaker0Text: 'FF1E40AF',  // Blue 800
                    speaker1Badge: 'FFDCFCE7', // Emerald 100
                    speaker1Text: 'FF166534'   // Emerald 800
                };

                const CHART_PALETTE = ['#4F46E5', '#10B981', '#F59E0B', '#EC4899', '#06B6D4'];

                const thinBorder = {
                    top: { style: 'thin', color: { argb: COLORS.borderGray } },
                    left: { style: 'thin', color: { argb: COLORS.borderGray } },
                    bottom: { style: 'thin', color: { argb: COLORS.borderGray } },
                    right: { style: 'thin', color: { argb: COLORS.borderGray } }
                };

                // Create Workbook
                const workbook = new window.ExcelJS.Workbook();
                workbook.creator = 'Audio Analyzer AI';
                workbook.created = new Date();

                // =========================================================
                // SHEET 1: SUMMARY, METADATA & PARTICIPATION CHART
                // =========================================================
                const summarySheet = workbook.addWorksheet('Summary', {
                    properties: { tabColor: { argb: COLORS.accentIndigo } },
                    views: [{ showGridLines: true }]
                });

                summarySheet.columns = [
                    { width: 4 },
                    { width: 28 },
                    { width: 22 },
                    { width: 22 },
                    { width: 16 },
                    { width: 20 }
                ];

                // Title Banner
                summarySheet.mergeCells('B2:F2');
                const titleCell = summarySheet.getCell('B2');
                titleCell.value = '🎙️ AUDIO ANALYZER AI — TRANSCRIPTION REPORT';
                titleCell.font = { name: 'Calibri', size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
                titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.primaryDark } };
                titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
                summarySheet.getRow(2).height = 34;

                // Subtitle / Export Date
                summarySheet.mergeCells('B3:F3');
                const subCell = summarySheet.getCell('B3');
                subCell.value = `Generated on ${new Date().toLocaleString()}`;
                subCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: COLORS.textMuted } };
                subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.accentSoft } };
                subCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
                summarySheet.getRow(3).height = 22;

                // Section 1: Audio Metadata Table
                summarySheet.mergeCells('B5:F5');
                const metaHeader = summarySheet.getCell('B5');
                metaHeader.value = 'FILE & AUDIO DETAILS';
                metaHeader.font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
                metaHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.accentIndigo } };
                metaHeader.alignment = { vertical: 'middle', indent: 1 };
                summarySheet.getRow(5).height = 24;

                const metadataRows = [
                    ['Original File Name', currentOriginalFileName],
                    ['File Size', `${currentFileSizeMB} MB`],
                    ['Detected / Selected Language', lastTranscriptionMeta.language],
                    ['Total Audio Duration', formatDuration(currentAudioDuration)],
                    ['Total Dialogue Turns', rows.length],
                    ['Total Transcribed Words', totalWords]
                ];

                metadataRows.forEach(([label, val], idx) => {
                    const rowNum = 6 + idx;
                    const row = summarySheet.getRow(rowNum);
                    row.height = 22;

                    summarySheet.mergeCells(`C${rowNum}:F${rowNum}`);
                    const cLabel = row.getCell(2);
                    const cVal = row.getCell(3);

                    cLabel.value = label;
                    cLabel.font = { bold: true, size: 10, color: { argb: COLORS.textDark } };
                    cLabel.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.zebraRow } };
                    cLabel.alignment = { vertical: 'middle', indent: 1 };

                    cVal.value = val;
                    cVal.font = { size: 10, color: { argb: COLORS.textDark } };
                    cVal.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

                    for (let col = 2; col <= 6; col++) {
                        row.getCell(col).border = thinBorder;
                    }
                });

                // Section 2: Speaker Breakdown Table (Turns, Speaking Time, Words, Participation %)
                const spkStartRow = 14;
                summarySheet.mergeCells(`B${spkStartRow}:F${spkStartRow}`);
                const spkSectionTitle = summarySheet.getCell(`B${spkStartRow}`);
                spkSectionTitle.value = 'SPEAKER PARTICIPATION BREAKDOWN';
                spkSectionTitle.font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
                spkSectionTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.accentIndigo } };
                spkSectionTitle.alignment = { vertical: 'middle', indent: 1 };
                summarySheet.getRow(spkStartRow).height = 24;

                const spkTableHeader = summarySheet.getRow(spkStartRow + 1);
                spkTableHeader.height = 22;
                ['Speaker Name', 'Interventions (Turns)', 'Speaking Time', 'Word Count', 'Participation (%)'].forEach((h, i) => {
                    const cell = spkTableHeader.getCell(i + 2);
                    cell.value = h;
                    cell.font = { bold: true, size: 10, color: { argb: COLORS.primaryDark } };
                    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
                    cell.alignment = { vertical: 'middle', horizontal: i === 0 ? 'left' : 'center', indent: i === 0 ? 1 : 0 };
                    cell.border = thinBorder;
                });

                let currentSpkRow = spkStartRow + 2;
                const chartDataset = [];
                let spkColorIdx = 0;

                speakerStats.forEach((stats, spkName) => {
                    const shareRatio = totalWords > 0 ? stats.words / totalWords : 0;
                    const sharePercent = shareRatio * 100;
                    const speakingTimeLabel = formatSpeakingTime(stats.seconds);

                    chartDataset.push({
                        name: spkName,
                        percentage: sharePercent,
                        words: stats.words,
                        turns: stats.turns,
                        speakingTimeLabel,
                        color: CHART_PALETTE[spkColorIdx % CHART_PALETTE.length]
                    });
                    spkColorIdx++;

                    const r = summarySheet.getRow(currentSpkRow++);
                    r.height = 22;

                    const c1 = r.getCell(2);
                    const c2 = r.getCell(3);
                    const c3 = r.getCell(4);
                    const c4 = r.getCell(5);
                    const c5 = r.getCell(6);

                    c1.value = spkName;
                    c1.font = { bold: true, size: 10, color: { argb: COLORS.textDark } };
                    c1.alignment = { vertical: 'middle', indent: 1 };

                    c2.value = stats.turns;
                    c2.alignment = { vertical: 'middle', horizontal: 'center' };

                    c3.value = speakingTimeLabel;
                    c3.alignment = { vertical: 'middle', horizontal: 'center' };

                    c4.value = stats.words;
                    c4.alignment = { vertical: 'middle', horizontal: 'center' };

                    c5.value = shareRatio;
                    c5.numFmt = '0.0%';
                    c5.font = { bold: true, size: 10, color: { argb: COLORS.accentIndigo } };
                    c5.alignment = { vertical: 'middle', horizontal: 'center' };

                    [c1, c2, c3, c4, c5].forEach((c) => { c.border = thinBorder; });
                });

                // Render and embed visual participation chart below the speaker table
                const chartBase64 = renderParticipationChartBase64(chartDataset);
                if (chartBase64) {
                    const chartImageId = workbook.addImage({
                        base64: chartBase64,
                        extension: 'png'
                    });

                    const chartTopRow = currentSpkRow + 1;
                    summarySheet.addImage(chartImageId, {
                        tl: { col: 1, row: chartTopRow },
                        ext: { width: 690, height: 175 + chartDataset.length * 30 }
                    });
                }

                // =========================================================
                // SHEET 2: FULL TRANSCRIPTION DIALOGUE
                // =========================================================
                const transcriptSheet = workbook.addWorksheet('Transcription', {
                    properties: { tabColor: { argb: COLORS.primaryDark } },
                    views: [{ state: 'frozen', ySplit: 1 }] // Freeze header row
                });

                transcriptSheet.columns = [
                    { header: '#', key: 'turn', width: 8 },
                    { header: 'Timestamp', key: 'timestamp', width: 14 },
                    { header: 'Speaker', key: 'speaker', width: 22 },
                    { header: 'Transcription', key: 'text', width: 85 },
                    { header: 'Words', key: 'wordCount', width: 11 }
                ];

                // Enable AutoFilter on header row
                transcriptSheet.autoFilter = 'A1:E1';

                // Style Header Row
                const headerRow = transcriptSheet.getRow(1);
                headerRow.height = 28;
                headerRow.eachCell((cell) => {
                    cell.font = { name: 'Calibri', bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
                    cell.fill = {
                        type: 'pattern',
                        pattern: 'solid',
                        fgColor: { argb: COLORS.primaryDark }
                    };
                    cell.alignment = { vertical: 'middle', horizontal: 'center' };
                    cell.border = thinBorder;
                });
                headerRow.getCell(4).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

                // Assign distinct badge colors to speakers dynamically
                const uniqueSpeakers = Array.from(speakerStats.keys());

                rows.forEach((item, index) => {
                    const row = transcriptSheet.addRow(item);
                    const isEven = index % 2 === 1;

                    // Estimate dynamic row height based on character count (~80 chars per line)
                    const estimatedLines = Math.max(1, Math.ceil(item.text.length / 80));
                    row.height = Math.max(22, estimatedLines * 16 + 6);

                    row.eachCell((cell, colNumber) => {
                        cell.font = { name: 'Calibri', size: 10, color: { argb: COLORS.textDark } };
                        cell.border = thinBorder;

                        if (isEven) {
                            cell.fill = {
                                type: 'pattern',
                                pattern: 'solid',
                                fgColor: { argb: COLORS.zebraRow }
                            };
                        }

                        // Column-specific formatting
                        if (colNumber === 1 || colNumber === 2 || colNumber === 5) {
                            cell.alignment = { vertical: 'middle', horizontal: 'center' };
                        } else if (colNumber === 3) {
                            // Speaker badge styling
                            const spkIdx = uniqueSpeakers.indexOf(item.speaker);
                            const isPrimary = spkIdx === 0;
                            cell.font = {
                                name: 'Calibri',
                                size: 10,
                                bold: true,
                                color: { argb: isPrimary ? COLORS.speaker0Text : COLORS.speaker1Text }
                            };
                            cell.fill = {
                                type: 'pattern',
                                pattern: 'solid',
                                fgColor: { argb: isPrimary ? COLORS.speaker0Badge : COLORS.speaker1Badge }
                            };
                            cell.alignment = { vertical: 'middle', horizontal: 'center' };
                        } else if (colNumber === 4) {
                            cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true, indent: 1 };
                        }
                    });
                });

                // Generate buffer and download .xlsx
                const buffer = await workbook.xlsx.writeBuffer();
                const blob = new Blob([buffer], {
                    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                });

                const baseName = currentOriginalFileName.replace(/\.[^/.]+$/, '') || 'transcription';
                triggerBlobDownload(blob, `${baseName}_${Date.now()}.xlsx`);

                excelBtn.textContent = 'Downloaded!';
                setTimeout(() => {
                    excelBtn.textContent = originalText;
                    excelBtn.disabled = false;
                }, 2000);
            } catch (err) {
                console.error('Error generating Excel file:', err);
                showStatus('Error generating the Excel file.', 'error');
                excelBtn.textContent = 'Error';
                setTimeout(() => {
                    excelBtn.textContent = originalText;
                    excelBtn.disabled = false;
                }, 2000);
            }
        });
    }
});