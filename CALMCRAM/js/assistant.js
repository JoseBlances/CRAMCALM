/**
 * CramCalm — AI Study Assistant (AI tutoring, voice input & smart task creation)
 */
const CramAssistant = (() => {
    let isTyping = false;
    let recognition = null;
    let isListening = false;
    let voiceStarting = false;
    let voiceCancelled = false;
    let voiceBaseText = '';
    let voiceSpokenText = '';
    let voiceSilenceTimer = null;
    let voiceNoticeTimer = null;
    let voiceHadError = false;

    // On-device speech-to-text (Whisper in a Web Worker) for browsers whose
    // built-in speech recognition is missing or broken.
    const LOCAL_SPEECH_KEY = 'cramcalm_local_speech';
    const SPEECH_RMS = 0.01;          // mic level that counts as talking
    const SILENCE_TO_SEND_MS = 1500;  // pause after talking before auto-send
    const NO_SPEECH_TIMEOUT_MS = 8000;
    const MAX_RECORDING_MS = 30000;
    const local = {
        state: 'idle',      // idle | starting | recording | transcribing
        cancelled: false,
        session: 0,         // bumps on every new recording so stale results are dropped
        heardSpeech: false,
        worker: null,
        reqId: 0,
        pending: new Map(),
        modelReady: false,
        modelPct: null,
        stream: null,
        recorder: null,
        audioCtx: null,
        chunks: [],
        monitorTimer: null,
    };

    function apiBase() {
        return (window.CRAMCALM_API || '/CALMCRAM/api').replace(/\/$/, '');
    }

    function authHeaders() {
        const headers = { 'Content-Type': 'application/json' };
        const token = (typeof CramStore?.getToken === 'function')
            ? CramStore.getToken()
            : (localStorage.getItem('cramcalm_guest_token') || '');
        if (token) headers['X-Guest-Token'] = token;
        return headers;
    }

    function formatLocalDateTime() {
        const now = new Date();
        const pad = n => String(n).padStart(2, '0');
        const tzMin = -now.getTimezoneOffset();
        const sign = tzMin >= 0 ? '+' : '-';
        const absMin = Math.abs(tzMin);
        const offset = `${sign}${pad(Math.floor(absMin / 60))}:${pad(absMin % 60)}`;
        const dayName = now.toLocaleDateString('en-US', { weekday: 'long' });
        return `${dayName}, ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())} (UTC${offset})`;
    }

    function buildContext() {
        return {
            nickname: CramStore.get('user.nickname') || 'Scholar',
            currentTime: formatLocalDateTime(),
            tasks: CramStore.get('tasks') || [],
            stats: CramStore.get('stats') || {},
            streak: CramStore.get('streak') || {},
            academicState: CramStore.get('academicState') || 'stable',
            wisdomTree: CramStore.get('wisdomTree') || {},
        };
    }

    function init() {
        const page = new URLSearchParams(window.location.search).get('page');
        if (page !== 'assistant') return;

        const history = CramStore.get('chatHistory') || [];
        if (history.length === 0) {
            addBubble('ai', "Hey there! 👋 I'm your CramCalm study buddy. You can type or tap the mic to talk with me — I can tutor you, build study plans, and even add tasks to your list when you ask.\n\nTry a suggestion above or ask me anything about what you're studying!");
        } else {
            history.forEach(msg => addBubble(msg.role, msg.text, false, msg.tasksAdded || []));
        }
    }

    function formatTaskDeadlineLabel(deadline) {
        if (!deadline) return '';
        const d = new Date(deadline);
        if (Number.isNaN(d.getTime())) return '';
        return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    }

    function buildTaskCards(tasksAdded) {
        if (!Array.isArray(tasksAdded) || tasksAdded.length === 0) return null;
        const priorityIcons = { panic: '💀', serious: '😬', chill: '😌' };
        const wrap = document.createElement('div');
        wrap.className = 'chat-task-cards';

        tasksAdded.forEach(t => {
            const pill = document.createElement('a');
            pill.className = 'chat-task-pill';
            pill.href = `${window.location.pathname}?page=tasks`;

            const titleSpan = document.createElement('span');
            titleSpan.className = 'font-heading font-semibold truncate';
            const steps = Array.isArray(t.subtasks) ? t.subtasks : [];
            const icon = steps.length ? '⚔️' : (priorityIcons[t.priority] || '✅');
            titleSpan.textContent = `${icon} ${t.title || 'New task'}`;

            const metaSpan = document.createElement('span');
            metaSpan.className = 'chat-task-meta';
            const parts = [];
            if (steps.length) parts.push(`${steps.length} step${steps.length === 1 ? '' : 's'}`);
            if (t.category && t.category !== 'general') parts.push(t.category);
            const dateLabel = formatTaskDeadlineLabel(t.deadline);
            if (dateLabel) parts.push(dateLabel);
            metaSpan.textContent = parts.length ? `${parts.join(' · ')} →` : 'Added →';

            pill.appendChild(titleSpan);
            pill.appendChild(metaSpan);
            wrap.appendChild(pill);
        });

        return wrap;
    }

    function addBubble(role, text, save = true, tasksAdded = []) {
        const container = document.getElementById('chat-container');
        if (!container) return;

        const bubble = document.createElement('div');
        bubble.className = `chat-bubble ${role}`;
        bubble.innerHTML = escapeForBubble(text);

        const taskCards = buildTaskCards(tasksAdded);
        if (taskCards) {
            bubble.appendChild(taskCards);
        }

        container.appendChild(bubble);

        setTimeout(() => {
            container.scrollTop = container.scrollHeight;
            bubble.scrollIntoView({ behavior: 'smooth', block: 'end' });
        }, 50);

        if (save) {
            const history = CramStore.get('chatHistory') || [];
            const entry = { role, text, time: new Date().toISOString() };
            if (Array.isArray(tasksAdded) && tasksAdded.length > 0) {
                entry.tasksAdded = tasksAdded;
            }
            history.push(entry);
            if (history.length > 50) history.splice(0, history.length - 50);
            CramStore.set('chatHistory', history);
        }
    }

    function escapeForBubble(text) {
        return String(text || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
            .replace(/\n/g, '<br>');
    }

    function showTyping() {
        const container = document.getElementById('chat-container');
        if (!container) return;
        const typing = document.createElement('div');
        typing.className = 'chat-typing';
        typing.id = 'typing-indicator';
        typing.innerHTML = '<span class="dot"></span><span class="dot"></span><span class="dot"></span>';
        container.appendChild(typing);
        container.scrollTop = container.scrollHeight;
    }

    function hideTyping() {
        document.getElementById('typing-indicator')?.remove();
    }

    function sendFromInput() {
        const input = document.getElementById('chat-input');
        if (!input) return;
        clearVoiceSilenceTimer();
        if (local.state !== 'idle') cancelLocalVoice();
        if (voiceStarting) {
            voiceCancelled = true;
            voiceStarting = false;
        }
        if (isListening && recognition) {
            recognition.onresult = null;
            recognition.onerror = null;
            recognition.onend = null;
            try { recognition.abort(); } catch (e) { /* ignore */ }
            recognition = null;
            isListening = false;
            setVoiceUI(false);
        }
        const text = input.value.trim();
        if (!text) return;
        input.value = '';
        sendMessage(text);
    }

    async function askStudyBuddy(message, mode = 'chat') {
        // History already includes the just-saved user bubble — drop that last user turn
        // so we don't send the same message twice to the AI.
        // A document upload's "📄 file name" bubble is likewise already in the message itself.
        let history = CramStore.get('chatHistory') || [];
        if (history.length) {
            const last = history[history.length - 1];
            const isSameTurn = mode === 'chat'
                ? last?.text === message
                : String(last?.text || '').startsWith('📄');
            if (last?.role === 'user' && isSameTurn) {
                history = history.slice(0, -1);
            }
        }
        history = history.slice(-12);

        const res = await fetch(apiBase() + '/assistant.php', {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify({
                message,
                mode,
                history,
                context: buildContext(),
            }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
            const err = new Error(data.error || ('HTTP ' + res.status));
            err.needsKey = !!data.needsKey;
            err.needsAuth = !!data.needsAuth;
            err.rateLimited = res.status === 429;
            throw err;
        }
        return {
            reply: data.reply,
            tasksAdded: Array.isArray(data.tasksAdded) ? data.tasksAdded : [],
            questUpdates: Array.isArray(data.questUpdates) ? data.questUpdates : [],
        };
    }

    function applyAddedTasks(tasksAdded) {
        if (!Array.isArray(tasksAdded) || tasksAdded.length === 0) return [];
        const created = tasksAdded
            .filter(t => t && typeof t.title === 'string' && t.title.trim() !== '')
            .map(t => CramStore.addTask({
                title: t.title.trim(),
                priority: t.priority || 'chill',
                deadline: t.deadline || null,
                category: t.category || 'general',
                description: t.description || '',
                subtasks: Array.isArray(t.steps) ? t.steps : [],
            }));

        if (created.length > 0) {
            const label = created.length === 1
                ? `${created[0].subtasks?.length ? 'Quest' : 'Task'} added: ${created[0].title}`
                : `${created.length} tasks added to your list!`;
            CramNotify?.success(label);
        }
        return created;
    }

    // The AI broke an existing task into quest steps
    function applyQuestUpdates(questUpdates) {
        if (!Array.isArray(questUpdates) || questUpdates.length === 0) return [];
        const updated = [];
        questUpdates.forEach(u => {
            const task = (CramStore.get('tasks') || []).find(t => t.id === u?.taskId);
            if (!task || task.completed) return;
            const newSteps = CramStore.makeSubtasks(u.steps);
            if (!newSteps.length) return;
            const subtasks = u.replace ? newSteps : [...(task.subtasks || []), ...newSteps];
            const saved = CramStore.updateTask(task.id, { subtasks });
            if (saved) updated.push(saved);
        });
        if (updated.length > 0) {
            CramNotify?.success(updated.length === 1
                ? `Quest updated: ${updated[0].title}`
                : `${updated.length} quests updated!`);
        }
        return updated;
    }

    function applyAiChanges(res) {
        return [...applyAddedTasks(res.tasksAdded), ...applyQuestUpdates(res.questUpdates)];
    }

    function handleStudyBuddyError(err, mode = 'chat') {
        if (err.needsKey) {
            addBubble('ai', "⚙️ Study Buddy's AI isn't set up yet. Add a free Groq API key (`GROQ_API_KEY`) to `config.local.php`, then try again.");
        } else if (err.needsAuth) {
            addBubble('ai', mode === 'document'
                ? 'Please log in again so I can analyze your document securely.'
                : 'Please log in again so I can keep tutoring you securely.');
        } else if (err.rateLimited) {
            addBubble('ai', '⏳ ' + err.message);
        } else if (mode === 'document') {
            addBubble('ai', "I couldn't reach the AI to analyze that document right now. Paste the key sections in chat and I'll still try to help once the API is available.\n\n" + (err.message || ''));
        } else {
            addBubble('ai', "Sorry — I couldn't reach the AI right now. Please try again in a moment.");
        }
    }

    async function sendMessage(text) {
        if (isTyping) return;
        addBubble('user', text);
        isTyping = true;
        showTyping();

        try {
            const res = await askStudyBuddy(text, 'chat');
            const createdTasks = applyAiChanges(res);
            hideTyping();
            addBubble('ai', res.reply, true, createdTasks);
        } catch (err) {
            console.warn('Study Buddy error:', err);
            hideTyping();
            handleStudyBuddyError(err, 'chat');
        } finally {
            isTyping = false;
        }
    }

    // ═══════════════════════════════════════════════════
    // ACTIVITY / PROJECT UPLOAD
    // PDF and Word files are read in the browser; only the text goes to the AI.
    // ═══════════════════════════════════════════════════
    const DOC_LIBS = {
        pdf: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.min.mjs',
        pdfWorker: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.worker.min.mjs',
        docx: 'https://cdn.jsdelivr.net/npm/mammoth@1.13.0/mammoth.browser.min.js',
    };
    const DOC_MAX_BYTES = 15 * 1024 * 1024;
    // ~3k tokens: leaves room for the prompt under Groq's free 8k tokens/minute
    const DOC_MAX_CHARS = 12000;
    const DOC_MAX_PDF_PAGES = 40;
    const upload = { doc: null, readId: 0, pdfLib: null, mammoth: null, wired: false };

    function loadPdfLib() {
        if (!upload.pdfLib) {
            upload.pdfLib = import(DOC_LIBS.pdf)
                .then(lib => {
                    lib.GlobalWorkerOptions.workerSrc = DOC_LIBS.pdfWorker;
                    return lib;
                })
                .catch(err => { upload.pdfLib = null; throw err; });
        }
        return upload.pdfLib;
    }

    function loadMammoth() {
        if (window.mammoth) return Promise.resolve(window.mammoth);
        if (!upload.mammoth) {
            upload.mammoth = new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = DOC_LIBS.docx;
                script.async = true;
                script.onload = () => window.mammoth ? resolve(window.mammoth) : reject(new Error('Word reader failed to load'));
                script.onerror = () => { script.remove(); reject(new Error('Word reader failed to load')); };
                document.head.appendChild(script);
            }).catch(err => { upload.mammoth = null; throw err; });
        }
        return upload.mammoth;
    }

    async function readPdfText(buffer) {
        const lib = await loadPdfLib();
        const loadingTask = lib.getDocument({ data: new Uint8Array(buffer) });
        try {
            const pdf = await loadingTask.promise;
            const pages = pdf.numPages;
            const lastPage = Math.min(pages, DOC_MAX_PDF_PAGES);
            let text = '';
            let pagesRead = 0;
            for (let n = 1; n <= lastPage && text.length <= DOC_MAX_CHARS; n++) {
                const page = await pdf.getPage(n);
                const content = await page.getTextContent();
                text += content.items.map(item => (item.str || '') + (item.hasEOL ? '\n' : '')).join('') + '\n\n';
                page.cleanup();
                pagesRead = n;
            }
            return { text, pages, partial: pagesRead < pages };
        } finally {
            loadingTask.destroy(); // frees the PDF worker's copy of the file
        }
    }

    async function readDocxText(buffer) {
        const mammoth = await loadMammoth();
        const result = await mammoth.extractRawText({ arrayBuffer: buffer });
        return { text: result.value || '', pages: null, partial: false };
    }

    function tidyDocText(text) {
        return text
            .replace(/\r/g, '')
            .replace(/[ \t ]+/g, ' ')
            .replace(/ *\n */g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
    }

    function docKind(file) {
        const name = (file.name || '').toLowerCase();
        if (name.endsWith('.pdf') || file.type === 'application/pdf') return 'pdf';
        if (name.endsWith('.docx') || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return 'docx';
        if (name.endsWith('.doc') || file.type === 'application/msword') return 'doc';
        return null;
    }

    function setUploadCard(state, name, status, icon) {
        const card = document.getElementById('upload-file-card');
        const drop = document.getElementById('upload-drop');
        if (!card) return;
        card.classList.remove('hidden', 'is-ready', 'is-error', 'is-reading');
        if (state) card.classList.add('is-' + state);
        document.getElementById('upload-file-name').textContent = name;
        document.getElementById('upload-file-status').textContent = status;
        document.getElementById('upload-file-icon').textContent = icon;
        // Keep the picker visible after an error so another file can be chosen right away
        drop?.classList.toggle('hidden', state !== 'error');
    }

    function updateUploadSubmit() {
        const btn = document.getElementById('upload-submit');
        const pasted = document.getElementById('upload-content')?.value?.trim();
        if (btn) btn.disabled = !(upload.doc || pasted);
    }

    async function handleDocFile(file) {
        if (!file) return;
        const id = ++upload.readId;
        upload.doc = null;
        updateUploadSubmit();

        const kind = docKind(file);
        if (!kind) {
            setUploadCard('error', file.name, 'Only PDF (.pdf) or Word (.docx) files work here.', '⚠️');
            return;
        }
        if (kind === 'doc') {
            setUploadCard('error', file.name, 'This is the old Word format (.doc). In Word, use Save As → .docx or PDF, then try again.', '⚠️');
            return;
        }
        if (file.size > DOC_MAX_BYTES) {
            setUploadCard('error', file.name, `This file is ${(file.size / 1048576).toFixed(1)} MB. The limit is 15 MB.`, '⚠️');
            return;
        }

        const icon = kind === 'pdf' ? '📕' : '📘';
        setUploadCard('reading', file.name, 'Reading the file…', icon);
        try {
            const buffer = await file.arrayBuffer();
            const read = kind === 'pdf' ? await readPdfText(buffer) : await readDocxText(buffer);
            if (id !== upload.readId) return; // another file was picked meanwhile

            const text = tidyDocText(read.text);
            if (text.replace(/\s/g, '').length < 20) {
                setUploadCard('error', file.name, kind === 'pdf'
                    ? 'This PDF has no selectable text (it may be a scan or photo). Try the Word version, or paste the text below.'
                    : 'This document looks empty.', '⚠️');
                return;
            }

            const truncated = read.partial || text.length > DOC_MAX_CHARS;
            upload.doc = {
                name: file.name,
                pages: read.pages,
                text: text.slice(0, DOC_MAX_CHARS),
                truncated,
            };
            const size = read.pages
                ? `${read.pages} page${read.pages === 1 ? '' : 's'}`
                : `${text.split(/\s+/).length.toLocaleString()} words`;
            setUploadCard('ready', file.name,
                truncated ? `✓ Ready · ${size} · long file, so only the first part will be read` : `✓ Ready · ${size}`,
                icon);
        } catch (err) {
            if (id !== upload.readId) return;
            console.warn('[CramCalm] Could not read document', err);
            let message = "Couldn't read this file. Try saving it again as PDF or .docx, or paste the text below.";
            if (err?.name === 'PasswordException') {
                message = 'This PDF is password-protected. Remove the password, then try again.';
            } else if (!navigator.onLine || /failed to load|fetch|import|module/i.test(err?.message || '')) {
                message = "Couldn't load the file reader. Check your internet connection and try again.";
            }
            setUploadCard('error', file.name, message, '⚠️');
        } finally {
            if (id === upload.readId) updateUploadSubmit();
        }
    }

    function wireUpload() {
        if (upload.wired) return;
        const modal = document.getElementById('upload-modal');
        const input = document.getElementById('upload-file-input');
        const drop = document.getElementById('upload-drop');
        if (!modal || !input) return;
        upload.wired = true;

        input.addEventListener('change', () => {
            handleDocFile(input.files?.[0]);
            input.value = ''; // picking the same file again still fires "change"
        });
        document.getElementById('upload-content')?.addEventListener('input', updateUploadSubmit);

        // Dropping a file anywhere on the upload sheet works, not just on the dashed box
        let dragDepth = 0;
        const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
        modal.addEventListener('dragenter', (e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            dragDepth++;
            drop?.classList.add('is-dragover');
        });
        modal.addEventListener('dragover', (e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
        });
        modal.addEventListener('dragleave', () => {
            dragDepth = Math.max(0, dragDepth - 1);
            if (!dragDepth) drop?.classList.remove('is-dragover');
        });
        modal.addEventListener('drop', (e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            dragDepth = 0;
            drop?.classList.remove('is-dragover');
            handleDocFile(e.dataTransfer.files[0]);
        });
    }

    function resetUpload() {
        upload.readId++;
        upload.doc = null;
        document.getElementById('upload-file-card')?.classList.add('hidden');
        document.getElementById('upload-drop')?.classList.remove('hidden', 'is-dragover');
        const note = document.getElementById('upload-note');
        if (note) note.value = '';
        const pasted = document.getElementById('upload-content');
        if (pasted) pasted.value = '';
        const paste = document.getElementById('upload-paste');
        if (paste) paste.open = false;
        updateUploadSubmit();
    }

    function uploadFile() {
        const modal = document.getElementById('upload-modal');
        if (!modal) return;
        wireUpload();
        resetUpload();
        modal.classList.add('active');
    }

    function closeUpload() {
        document.getElementById('upload-modal')?.classList.remove('active');
        resetUpload();
    }

    function clearUploadFile() {
        upload.readId++;
        upload.doc = null;
        document.getElementById('upload-file-card')?.classList.add('hidden');
        document.getElementById('upload-drop')?.classList.remove('hidden');
        updateUploadSubmit();
    }

    async function processUpload() {
        const doc = upload.doc;
        const pasted = document.getElementById('upload-content')?.value?.trim() || '';
        const note = document.getElementById('upload-note')?.value?.trim() || '';
        if (!doc && !pasted) return;
        if (isTyping) {
            CramNotify?.info('Give Study Buddy a moment to finish replying first.');
            return;
        }
        closeUpload();

        const label = doc
            ? `📄 ${doc.name}${doc.pages ? ` (${doc.pages} page${doc.pages === 1 ? '' : 's'})` : ''}`
            : '📄 Pasted activity instructions';
        addBubble('user', note ? `${label}\n📝 ${note}` : label);

        const message = [
            doc ? `File name: ${doc.name}` : 'Pasted text (no file)',
            note ? `Student's note: ${note}` : '',
            doc?.truncated ? '(This is a long document; only its first part is included.)' : '',
            '--- Document ---',
            doc ? doc.text : pasted.slice(0, DOC_MAX_CHARS),
        ].filter(Boolean).join('\n');

        isTyping = true;
        showTyping();
        try {
            const res = await askStudyBuddy(message, 'document');
            const createdTasks = applyAiChanges(res);
            hideTyping();
            addBubble('ai', res.reply, true, createdTasks);
        } catch (err) {
            hideTyping();
            handleStudyBuddyError(err, 'document');
        } finally {
            isTyping = false;
        }
    }

    function clearVoiceSilenceTimer() {
        if (voiceSilenceTimer) {
            clearTimeout(voiceSilenceTimer);
            voiceSilenceTimer = null;
        }
    }

    function clearVoiceNoticeTimer() {
        if (voiceNoticeTimer) {
            clearTimeout(voiceNoticeTimer);
            voiceNoticeTimer = null;
        }
    }

    function scheduleVoiceAutoEnd(delayMs = 1400) {
        clearVoiceSilenceTimer();
        voiceSilenceTimer = setTimeout(() => {
            if (isListening) {
                stopVoice();
            }
        }, delayMs);
    }

    function setVoiceUI(listening, statusText = 'Listening... speak into your mic') {
        clearVoiceNoticeTimer();
        const micBtn = document.getElementById('mic-btn');
        const statusBar = document.getElementById('voice-status');
        const statusLabel = document.getElementById('voice-status-text');

        if (micBtn) {
            micBtn.classList.toggle('is-listening', listening);
            micBtn.setAttribute('aria-pressed', listening ? 'true' : 'false');
            micBtn.title = listening ? 'Stop and send' : 'Talk using microphone';
        }
        if (statusBar) {
            statusBar.classList.remove('is-notice');
            statusBar.classList.toggle('hidden', !listening);
        }
        if (statusLabel && statusText) {
            statusLabel.textContent = statusText;
        }
    }

    function showVoiceNotice(message, type = 'warning') {
        clearVoiceNoticeTimer();
        const statusBar = document.getElementById('voice-status');
        const statusLabel = document.getElementById('voice-status-text');
        if (statusBar && statusLabel) {
            statusBar.classList.add('is-notice');
            statusBar.classList.remove('hidden');
            statusLabel.textContent = message;
            voiceNoticeTimer = setTimeout(() => {
                if (!isListening && !voiceStarting && local.state === 'idle') {
                    statusBar.classList.add('hidden');
                    statusBar.classList.remove('is-notice');
                }
            }, 6000);
        }
        if (type === 'info') {
            CramNotify?.info(message);
        } else {
            CramNotify?.warning(message);
        }
    }

    function toggleVoice() {
        if (local.state !== 'idle') {
            if (local.state === 'recording') stopLocalRecording();
            else if (local.state === 'starting') cancelLocalVoice();
            return; // still transcribing: wait for it
        }
        if (isListening || voiceStarting) {
            if (voiceStarting && !isListening) {
                cancelVoice();
            } else {
                stopVoice();
            }
        } else {
            startVoice();
        }
    }

    function speechBrokenBrowserName() {
        const ua = navigator.userAgent || '';
        if (/\bOPR\/|\bOPX\/|\bOpera\b/.test(ua)) return /\bOPX\/|OperaGX/i.test(ua) ? 'Opera GX' : 'Opera';
        if (navigator.brave && typeof navigator.brave.isBrave === 'function') return 'Brave';
        return '';
    }

    function useLocalSpeech() {
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRecognition || speechBrokenBrowserName()) return true;
        try { return sessionStorage.getItem(LOCAL_SPEECH_KEY) === '1'; } catch (e) { return false; }
    }

    // The browser's speech service failed: use the on-device model for the rest of this session
    function switchToLocalSpeech() {
        try { sessionStorage.setItem(LOCAL_SPEECH_KEY, '1'); } catch (e) { /* ignore */ }
    }

    function micErrorMessage(err) {
        const name = err?.name || '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
            return 'Microphone permission was denied. Click the site icon in your address bar and allow Microphone.';
        }
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
            return 'No microphone was found on this device.';
        }
        if (name === 'NotReadableError' || name === 'TrackStartError') {
            return 'Your microphone is busy or blocked by another app.';
        }
        return 'Could not access microphone: ' + (err?.message || name || 'unknown error');
    }

    function normalizeSpeechLang(lang) {
        if (!lang || lang.toLowerCase() === 'en') return 'en-US';
        return lang;
    }

    async function requestMicPermission() {
        if (!navigator.mediaDevices?.getUserMedia) {
            return { ok: true, micLabel: '' };
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const track = stream.getAudioTracks()[0];
            const micLabel = track?.label || '';
            stream.getTracks().forEach(t => t.stop());
            return { ok: true, micLabel };
        } catch (err) {
            return { ok: false, error: micErrorMessage(err) };
        }
    }

    async function getActiveMicLabel() {
        if (!navigator.mediaDevices?.enumerateDevices) return '';
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            const mics = devices.filter(d => d.kind === 'audioinput' && d.label);
            const def = mics.find(d => d.deviceId === 'default') || mics[0];
            return def ? def.label : '';
        } catch (e) {
            return '';
        }
    }

    async function diagnoseNoSpeech({ hadAudio, hadSound, hadSpeech, elapsedMs, micLabel }) {
        const label = micLabel || (await getActiveMicLabel());
        const micInfo = label ? ` ("${label}")` : '';

        if (!hadAudio || elapsedMs < 600) {
            switchToLocalSpeech();
            showVoiceNotice(`Your mic${micInfo} works, but this browser's speech service stopped right away. Switched to on-device voice typing — tap the mic again.`);
        } else if (hadSound || hadSpeech) {
            showVoiceNotice(`Your mic${micInfo} picked up sound, but the browser speech service returned no words. Try Chrome with internet access.`);
        } else {
            showVoiceNotice(`No speech detected on mic${micInfo}. Make sure your PC mic is unmuted and set as default.`, 'info');
        }
    }

    async function startVoice(overrideLang = null) {
        if (!window.isSecureContext) {
            showVoiceNotice(`Microphone requires HTTPS or localhost (current origin: ${window.location.origin}).`);
            return;
        }

        // No built-in speech recognition, or a browser (Opera, Brave) that exposes the
        // API with no speech service behind it: transcribe on the device instead.
        if (!overrideLang && useLocalSpeech()) {
            startLocalVoice();
            return;
        }
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

        if (isListening || voiceStarting) return;

        const input = document.getElementById('chat-input');
        voiceBaseText = (input?.value || '').trim();
        voiceSpokenText = '';
        voiceCancelled = false;
        voiceHadError = false;
        voiceStarting = true;
        clearVoiceSilenceTimer();
        setVoiceUI(true, 'Requesting microphone access...');

        const perm = await requestMicPermission();
        if (voiceCancelled) {
            voiceStarting = false;
            setVoiceUI(false);
            return;
        }
        if (!perm.ok) {
            voiceStarting = false;
            setVoiceUI(false);
            showVoiceNotice(perm.error);
            return;
        }

        let hadAudio = false;
        let hadSound = false;
        let hadSpeech = false;
        const startedAt = Date.now();
        const micLabel = perm.micLabel || '';

        try {
            recognition = new SpeechRecognition();
            recognition.lang = overrideLang || normalizeSpeechLang(navigator.language);
            recognition.interimResults = true;
            recognition.continuous = true;
            recognition.maxAlternatives = 1;

            recognition.onstart = () => {
                voiceStarting = false;
                isListening = true;
                setVoiceUI(true, micLabel ? `Listening (${micLabel})...` : 'Listening... speak into your mic');
            };

            recognition.onaudiostart = () => {
                hadAudio = true;
                if (isListening && !voiceSpokenText) {
                    setVoiceUI(true, micLabel ? `Speak now (${micLabel})` : 'Mic active — speak now');
                }
            };

            recognition.onsoundstart = () => {
                hadSound = true;
            };

            recognition.onspeechstart = () => {
                hadSpeech = true;
                if (isListening) {
                    setVoiceUI(true, 'Hearing you...');
                }
            };

            recognition.onspeechend = () => {
                if (isListening && voiceSpokenText) {
                    scheduleVoiceAutoEnd(450);
                }
            };

            recognition.onresult = (event) => {
                let finalText = '';
                let interimText = '';
                for (let i = 0; i < event.results.length; i++) {
                    const part = (event.results[i][0]?.transcript || '').trim();
                    if (!part) continue;
                    if (event.results[i].isFinal) {
                        finalText += (finalText ? ' ' : '') + part;
                    } else {
                        interimText += (interimText ? ' ' : '') + part;
                    }
                }
                const spoken = [finalText, interimText].filter(Boolean).join(' ').trim();
                if (spoken) {
                    voiceSpokenText = spoken;
                    if (input) {
                        input.value = [voiceBaseText, spoken].filter(Boolean).join(' ');
                    }
                    setVoiceUI(true, 'Transcribing... pause to send');
                    scheduleVoiceAutoEnd(1400);
                }
            };

            recognition.onnomatch = () => {
                if (!voiceSpokenText) {
                    showVoiceNotice("Couldn't recognize what was said. Try speaking closer to the mic.");
                }
            };

            recognition.onerror = (event) => {
                console.warn('SpeechRecognition error:', event.error, event);
                if (event.error === 'aborted' && voiceCancelled) return;

                if (event.error === 'language-not-supported' && !overrideLang && recognition && recognition.lang !== 'en-US') {
                    const oldRec = recognition;
                    oldRec.onresult = null;
                    oldRec.onerror = null;
                    oldRec.onend = null;
                    try { oldRec.abort(); } catch (e) { /* ignore */ }
                    voiceStarting = false;
                    isListening = false;
                    setVoiceUI(false);
                    recognition = null;
                    startVoice('en-US');
                    return;
                }

                // If we already captured speech, let onend send it instead of discarding
                if (event.error === 'no-speech' && voiceSpokenText) {
                    return;
                }

                voiceHadError = true;
                if (event.error === 'network' || event.error === 'service-not-allowed') {
                    switchToLocalSpeech();
                    voiceCancelled = true;
                    showVoiceNotice("This browser's speech service isn't available. Switched to on-device voice typing — tap the mic again.");
                    return;
                }
                const messages = {
                    'not-allowed': 'Microphone access was denied. Allow mic permission in your browser settings.',
                    'service-not-allowed': 'Speech recognition is blocked in this browser. Try Chrome or Edge.',
                    'no-speech': 'No speech detected. Check your microphone input and try again.',
                    'audio-capture': 'No microphone was detected on this device.',
                    'network': 'Browser speech recognition service could not be reached (check internet or try Chrome/Edge).',
                };
                const msg = messages[event.error] || `Voice input error (${event.error}).`;
                voiceCancelled = true;
                showVoiceNotice(msg);
            };

            recognition.onend = () => {
                clearVoiceSilenceTimer();
                voiceStarting = false;
                isListening = false;
                recognition = null;

                const captured = (input?.value || [voiceBaseText, voiceSpokenText].filter(Boolean).join(' ')).trim();
                const hasNewSpeech = Boolean(voiceSpokenText) || (Boolean(captured) && captured !== voiceBaseText);

                if (voiceCancelled) {
                    if (!voiceHadError) setVoiceUI(false);
                    else {
                        document.getElementById('mic-btn')?.classList.remove('is-listening');
                        document.getElementById('mic-btn')?.setAttribute('aria-pressed', 'false');
                    }
                    if (input) input.value = voiceBaseText;
                    return;
                }

                setVoiceUI(false);

                if (hasNewSpeech && captured) {
                    if (!isTyping) {
                        if (input) input.value = '';
                        sendMessage(captured);
                    } else if (input) {
                        input.value = captured;
                        input.focus();
                    }
                    return;
                }

                if (!voiceHadError) {
                    diagnoseNoSpeech({
                        hadAudio,
                        hadSound,
                        hadSpeech,
                        elapsedMs: Date.now() - startedAt,
                        micLabel,
                    });
                }
            };

            recognition.start();
        } catch (err) {
            clearVoiceSilenceTimer();
            voiceStarting = false;
            isListening = false;
            setVoiceUI(false);
            recognition = null;
            showVoiceNotice('Could not start microphone: ' + (err.message || 'unknown error'));
        }
    }

    function stopVoice() {
        clearVoiceSilenceTimer();
        if (recognition && isListening) {
            try {
                recognition.stop();
            } catch (e) {
                isListening = false;
                setVoiceUI(false);
            }
        }
    }

    // ---------- On-device speech-to-text ----------

    function getVoiceWorker() {
        if (local.worker) return local.worker;
        const url = window.CRAMCALM_VOICE_WORKER || ((window.CRAMCALM_BASE || '/CALMCRAM') + '/js/voice-worker.js');
        const worker = new Worker(url, { type: 'module' });
        worker.onmessage = (event) => {
            const msg = event.data || {};
            if (msg.type === 'progress') {
                onModelProgress(msg.data || {});
                return;
            }
            const req = local.pending.get(msg.id);
            if (!req) return;
            local.pending.delete(msg.id);
            if (msg.type === 'error') req.reject(new Error(msg.error));
            else req.resolve(msg);
        };
        worker.onerror = (event) => {
            event.preventDefault?.();
            const err = new Error(event.message || 'The speech model could not be loaded (check your internet connection).');
            local.pending.forEach(req => req.reject(err));
            local.pending.clear();
            worker.terminate();
            if (local.worker === worker) local.worker = null;
        };
        local.worker = worker;
        return worker;
    }

    function workerCall(type, payload = {}, transfer = []) {
        const worker = getVoiceWorker();
        const id = ++local.reqId;
        return new Promise((resolve, reject) => {
            local.pending.set(id, { resolve, reject });
            worker.postMessage({ id, type, ...payload }, transfer);
        });
    }

    function onModelProgress(info) {
        if (info.status === 'progress_total' && typeof info.progress === 'number') {
            local.modelPct = Math.min(100, Math.round(info.progress));
        } else if (info.status === 'ready') {
            local.modelReady = true;
        }
        updateLocalStatus();
    }

    function updateLocalStatus() {
        if (local.state === 'recording') {
            const base = local.heardSpeech ? 'Hearing you... pause to send' : 'Listening... speak now';
            const model = (!local.modelReady && local.modelPct !== null) ? ` · speech model ${local.modelPct}%` : '';
            setVoiceUI(true, base + model);
        } else if (local.state === 'transcribing') {
            if (local.modelReady) {
                setVoiceUI(true, 'Transcribing on your device...');
            } else if (local.modelPct === 100) {
                setVoiceUI(true, 'Preparing speech model...');
            } else {
                const pct = local.modelPct !== null ? ` ${local.modelPct}%` : '';
                setVoiceUI(true, `Downloading speech model (one-time, ~77 MB)...${pct}`);
            }
        }
    }

    function releaseLocalMic() {
        if (local.monitorTimer) {
            clearInterval(local.monitorTimer);
            local.monitorTimer = null;
        }
        local.stream?.getTracks().forEach(t => t.stop());
        local.stream = null;
        if (local.audioCtx) {
            local.audioCtx.close().catch(() => {});
            local.audioCtx = null;
        }
    }

    async function startLocalVoice() {
        if (local.state !== 'idle') return;
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined' || typeof Worker === 'undefined') {
            showVoiceNotice('Voice input is not supported in this browser.');
            return;
        }

        const input = document.getElementById('chat-input');
        voiceBaseText = (input?.value || '').trim();
        local.state = 'starting';
        local.cancelled = false;
        const session = ++local.session;
        local.heardSpeech = false;
        local.chunks = [];
        setVoiceUI(true, 'Requesting microphone access...');

        let stream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({
                audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
            });
        } catch (err) {
            local.state = 'idle';
            setVoiceUI(false);
            showVoiceNotice(micErrorMessage(err));
            return;
        }
        if (local.cancelled) {
            stream.getTracks().forEach(t => t.stop());
            local.state = 'idle';
            setVoiceUI(false);
            return;
        }

        // Download / warm up the model while the user is talking
        if (!local.modelReady) {
            workerCall('load').then(() => {
                local.modelReady = true;
                updateLocalStatus();
            }).catch(err => console.warn('Speech model load failed:', err));
        }

        try {
            const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']
                .find(t => MediaRecorder.isTypeSupported?.(t)) || '';
            const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
            recorder.ondataavailable = (e) => {
                if (e.data && e.data.size) local.chunks.push(e.data);
            };
            recorder.onstop = () => finishLocalRecording(recorder.mimeType || mimeType, session);

            // Watch the mic level to auto-send after the user stops talking
            const Ctx = window.AudioContext || window.webkitAudioContext;
            const audioCtx = new Ctx();
            audioCtx.resume?.().catch(() => {});
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 2048;
            audioCtx.createMediaStreamSource(stream).connect(analyser);
            const samples = new Float32Array(analyser.fftSize);
            const startedAt = Date.now();
            let lastLoudAt = 0;

            local.stream = stream;
            local.recorder = recorder;
            local.audioCtx = audioCtx;
            local.state = 'recording';
            recorder.start(250);
            updateLocalStatus();

            local.monitorTimer = setInterval(() => {
                analyser.getFloatTimeDomainData(samples);
                let sum = 0;
                for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
                const rms = Math.sqrt(sum / samples.length);
                const now = Date.now();
                if (rms > SPEECH_RMS) {
                    lastLoudAt = now;
                    if (!local.heardSpeech) {
                        local.heardSpeech = true;
                        updateLocalStatus();
                    }
                }
                if ((local.heardSpeech && now - lastLoudAt > SILENCE_TO_SEND_MS)
                    || (!local.heardSpeech && now - startedAt > NO_SPEECH_TIMEOUT_MS)
                    || now - startedAt > MAX_RECORDING_MS) {
                    stopLocalRecording();
                }
            }, 100);
        } catch (err) {
            stream.getTracks().forEach(t => t.stop());
            releaseLocalMic();
            local.recorder = null;
            local.state = 'idle';
            setVoiceUI(false);
            showVoiceNotice('Could not start recording: ' + (err?.message || 'unknown error'));
        }
    }

    function stopLocalRecording() {
        if (local.state !== 'recording') return;
        local.state = 'transcribing';
        updateLocalStatus();
        const recorder = local.recorder;
        local.recorder = null;
        try {
            if (recorder && recorder.state !== 'inactive') recorder.stop(); // onstop -> finishLocalRecording
            else finishLocalRecording('', local.session);
        } catch (e) {
            finishLocalRecording('', local.session);
        }
        releaseLocalMic();
    }

    function cancelLocalVoice() {
        local.cancelled = true;
        const recorder = local.recorder;
        local.recorder = null;
        if (recorder && recorder.state !== 'inactive') {
            recorder.onstop = null;
            try { recorder.stop(); } catch (e) { /* ignore */ }
        }
        releaseLocalMic();
        local.chunks = [];
        // A transcription already running finishes in the worker; its result is discarded
        local.state = 'idle';
        setVoiceUI(false);
    }

    // Decode the recording and resample it to 16 kHz mono, the format Whisper expects
    async function decodeTo16kMono(blob) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        const ctx = new Ctx();
        let decoded;
        try {
            decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
        } finally {
            ctx.close?.().catch(() => {});
        }
        const length = Math.max(1, Math.ceil(decoded.duration * 16000));
        const offline = new OfflineAudioContext(1, length, 16000);
        const source = offline.createBufferSource();
        source.buffer = decoded;
        source.connect(offline.destination);
        source.start();
        const rendered = await offline.startRendering();
        return new Float32Array(rendered.getChannelData(0));
    }

    function cleanTranscript(text, heardSpeech) {
        // Whisper marks silence/noise as [BLANK_AUDIO], (music), etc.
        const cleaned = String(text || '')
            .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        // On near-silent audio Whisper tends to invent a short phrase ("you", "Thank you.")
        if (!heardSpeech && cleaned.length < 20) return '';
        return cleaned;
    }

    async function finishLocalRecording(mimeType, session) {
        const stale = () => local.cancelled || local.session !== session;
        const chunks = local.chunks;
        local.chunks = [];
        const heardSpeech = local.heardSpeech;
        if (stale()) return;

        try {
            const blob = new Blob(chunks, { type: mimeType || 'audio/webm' });
            if (!blob.size) throw new Error('No audio was recorded.');
            const audio = await decodeTo16kMono(blob);
            if (stale()) return;
            const result = await workerCall('transcribe', { audio }, [audio.buffer]);
            if (stale()) return;

            local.state = 'idle';
            setVoiceUI(false);
            const text = cleanTranscript(result.text, heardSpeech);
            if (!text) {
                showVoiceNotice('No speech detected. Make sure your mic is unmuted and try again.', 'info');
                return;
            }

            const input = document.getElementById('chat-input');
            const captured = [voiceBaseText, text].filter(Boolean).join(' ');
            if (!isTyping) {
                if (input) input.value = '';
                sendMessage(captured);
            } else if (input) {
                input.value = captured;
                input.focus();
            }
        } catch (err) {
            console.warn('On-device transcription failed:', err);
            if (stale()) return;
            local.state = 'idle';
            setVoiceUI(false);
            showVoiceNotice('Voice typing failed: ' + (err?.message || 'unknown error'));
        }
    }

    function cancelVoice() {
        if (local.state !== 'idle') {
            cancelLocalVoice();
            return;
        }
        clearVoiceSilenceTimer();
        voiceCancelled = true;
        voiceStarting = false;
        if (recognition && isListening) {
            try {
                recognition.abort();
            } catch (e) {
                isListening = false;
                setVoiceUI(false);
            }
        } else {
            isListening = false;
            setVoiceUI(false);
        }
    }

    const subjects = ['math','science','english','history','physics','chemistry','biology','programming','essay','project','presentation','report','lab','literature','economics','psychology','philosophy','calculus','algebra','statistics','writing','reading','research','thesis','dissertation'];
    const actions = ['finish','complete','study','review','read','write','prepare','submit','email','buy','practice','start','do','work','fix','update','edit','plan','organize','check','turn in','hand in','upload','download','print','send'];
    const urgency = ['tomorrow','today','urgent','asap','due','deadline','exam','test','quiz','final','midterm','tonight','morning','soon','important','critical'];

    function parseBrainDump(text) {
        const chunks = text
            .replace(/[,;]/g, '\n')
            .split('\n')
            .map(s => s.trim())
            .filter(s => s.length > 2);

        let items = [];
        if (chunks.length <= 1) {
            const words = text.split(/\s+/);
            let current = [];
            words.forEach(word => {
                const lower = word.toLowerCase();
                const isAction = actions.some(a => lower.startsWith(a));
                const isSubject = subjects.some(s => lower.includes(s));
                if ((isAction || isSubject) && current.length > 0) {
                    items.push(current.join(' '));
                    current = [word];
                } else {
                    current.push(word);
                }
            });
            if (current.length > 0) items.push(current.join(' '));
        } else {
            items = chunks;
        }

        return items.map(item => {
            const lower = item.toLowerCase();
            let priority = 'chill';
            let deadline = null;
            let title = item.trim();
            title = title.charAt(0).toUpperCase() + title.slice(1);

            const hasUrgency = urgency.some(u => lower.includes(u));
            const hasAction = actions.some(a => lower.includes(a));

            if (hasUrgency) {
                priority = 'panic';
                if (lower.includes('tomorrow')) {
                    const d = new Date();
                    d.setDate(d.getDate() + 1);
                    d.setHours(23, 59, 0, 0);
                    deadline = d.toISOString();
                } else if (lower.includes('today') || lower.includes('tonight')) {
                    const d = new Date();
                    d.setHours(23, 59, 0, 0);
                    deadline = d.toISOString();
                }
            } else if (hasAction) {
                priority = 'serious';
            }

            return { title, priority, deadline };
        }).filter(t => t.title.length > 2);
    }

    function openBrainDump() {
        const modal = document.getElementById('braindump-modal');
        if (modal) modal.classList.add('active');
        const textarea = document.getElementById('braindump-content');
        if (textarea) textarea.value = '';
        setTimeout(() => textarea?.focus(), 300);
    }

    function processBrainDump() {
        const content = document.getElementById('braindump-content')?.value?.trim();
        const modal = document.getElementById('braindump-modal');
        if (modal) modal.classList.remove('active');

        if (!content) {
            CramNotify?.warning("Type some thoughts first! 🧠");
            return;
        }

        addBubble('user', `🧠 [Brain Dump] ${content.substring(0, 60)}${content.length > 60 ? '...' : ''}`);
        isTyping = true;
        showTyping();

        setTimeout(() => {
            hideTyping();
            const parsed = parseBrainDump(content);
            if (parsed.length === 0) {
                addBubble('ai', "Hmm, I couldn't extract structured tasks from that. Try action words like 'study' or 'finish', plus subjects like 'math' or 'chemistry'. 🧐");
                isTyping = false;
                return;
            }

            parsed.forEach(t => CramStore.addTask(t));

            const priorityLabels = { chill: '😌 Chill', serious: '😬 Serious', panic: '💀 Panic Mode' };
            const listStr = parsed.map(t => `• **${t.title}** (${priorityLabels[t.priority]})`).join('\n');
            addBubble('ai', `🧹 Cleaned your chaos — added ${parsed.length} tasks:\n\n${listStr}\n\nCheck the **Tasks** tab to refine deadlines. Want me to build a study plan from these?`);
            isTyping = false;
            CramNotify?.success(`${parsed.length} tasks added! 🎉`);
        }, 600);
    }

    function clearChat() {
        if (isTyping) {
            CramNotify?.info('Wait for the current reply to finish.');
            return;
        }
        if (isListening || local.state !== 'idle') cancelVoice();
        if (!confirm('Clear the whole Study Buddy conversation?')) return;

        CramStore.set('chatHistory', []);
        const container = document.getElementById('chat-container');
        if (container) container.innerHTML = '';

        addBubble('ai', "Conversation cleared. ✨ Ask me anything whenever you're ready.");
        CramNotify?.success('Chat cleared');
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        setTimeout(init, 100);
    }

    return { init, sendMessage, sendFromInput, uploadFile, processUpload, closeUpload, clearUploadFile,openBrainDump, processBrainDump, clearChat, toggleVoice, cancelVoice };
})();
