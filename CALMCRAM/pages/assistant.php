<div class="cc-page pb-nav" id="page-assistant">
    <div class="cc-page-header animate-on-enter">
        <div class="flex items-center justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
                <span class="text-3xl animate-bob">🤖</span>
                <div class="min-w-0">
                    <h1 class="text-xl font-heading font-black">Study Buddy</h1>
                    <p class="cc-text-xs cc-text-muted">AI tutoring · voice chat · smart tasks</p>
                </div>
            </div>
            <button type="button" class="cc-btn cc-btn-secondary cc-btn-sm flex-shrink-0" onclick="CramAssistant.clearChat()" title="Clear conversation">
                🗑️ Clear
            </button>
        </div>
    </div>

    <!-- Suggested Prompts -->
    <div class="chip-row mb-4 animate-on-enter overflow-x-auto flex-nowrap pb-2" id="suggested-prompts">
        <button class="chip whitespace-nowrap" onclick="CramAssistant.sendMessage('Make me a study plan')">📋 Study Plan</button>
        <button class="chip whitespace-nowrap" onclick="CramAssistant.sendMessage('Add a task: Review lecture notes tomorrow at 6pm')">➕ Add Task</button>
        <button class="chip whitespace-nowrap" onclick="CramAssistant.sendMessage('Analyze my workload')">📊 Workload</button>
        <button class="chip whitespace-nowrap" onclick="CramAssistant.sendMessage('Help me with deadlines')">⏰ Deadlines</button>
        <button class="chip whitespace-nowrap" onclick="CramAssistant.sendMessage('Motivate me')">💪 Motivate</button>
        <button class="chip whitespace-nowrap" onclick="CramAssistant.sendMessage('Break down a task for me')">✂️ Break Down</button>
        <button class="chip whitespace-nowrap" onclick="CramAssistant.openBrainDump()">🧠 Brain Dump</button>
        <button class="chip whitespace-nowrap" onclick="CramAssistant.uploadFile()">📄 Upload Activity</button>
    </div>

    <!-- Chat Container -->
    <div class="chat-container" id="chat-container"></div>

    <!-- Chat Input -->
    <div class="chat-input-bar" id="chat-input-bar">
        <div class="voice-status hidden" id="voice-status" role="status" aria-live="polite">
            <span class="voice-dot"></span>
            <span class="voice-status-text" id="voice-status-text">Listening... speak into your mic</span>
            <button type="button" class="voice-cancel" onclick="CramAssistant.cancelVoice()">Cancel</button>
        </div>
        <div class="input-wrapper">
            <button class="cc-btn cc-btn-icon cc-btn-ghost" onclick="CramAssistant.uploadFile()" title="Upload an activity or project (PDF or Word)" aria-label="Upload an activity or project">📎</button>
            <input type="text" class="cc-input flex-1" id="chat-input" placeholder="Ask or talk to your study buddy..." 
                onkeydown="if(event.key==='Enter'){CramAssistant.sendFromInput();event.preventDefault();}">
            <button type="button" class="cc-btn cc-btn-icon cc-btn-ghost mic-btn" id="mic-btn" onclick="CramAssistant.toggleVoice()" title="Talk using microphone" aria-label="Talk using microphone" aria-pressed="false">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <rect x="9" y="2" width="6" height="12" rx="3"/>
                    <path d="M5 10a7 7 0 0 0 14 0"/>
                    <line x1="12" y1="17" x2="12" y2="21"/>
                    <line x1="8" y1="21" x2="16" y2="21"/>
                </svg>
            </button>
            <button class="cc-btn cc-btn-icon cc-btn-primary" onclick="CramAssistant.sendFromInput()" title="Send message" aria-label="Send message">➤</button>
        </div>
    </div>
</div>

<!-- Upload Modal -->
<div class="cc-modal-overlay" id="upload-modal">
    <div class="cc-modal">
        <div class="cc-modal-handle"></div>
        <h3 class="font-heading font-bold text-lg mb-1">📄 Add an activity or project</h3>
        <p class="cc-text-sm cc-text-muted mb-4">Upload the instructions and Study Buddy will add it to your tasks, split into steps if it's a big one.</p>

        <input type="file" id="upload-file-input" class="hidden"
            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document">
        <button type="button" class="doc-drop" id="upload-drop" onclick="document.getElementById('upload-file-input').click()">
            <span class="doc-drop-icon" aria-hidden="true">📂</span>
            <span class="doc-drop-title">Choose a PDF or Word file</span>
            <span class="doc-drop-hint">or drag it here · .pdf or .docx, up to 15 MB</span>
        </button>

        <div class="doc-file hidden" id="upload-file-card" role="status" aria-live="polite">
            <span class="doc-file-icon" id="upload-file-icon" aria-hidden="true">📄</span>
            <div class="min-w-0 flex-1">
                <p class="doc-file-name" id="upload-file-name">-</p>
                <p class="doc-file-status" id="upload-file-status">-</p>
            </div>
            <button type="button" class="doc-file-remove" onclick="CramAssistant.clearUploadFile()" aria-label="Remove file">✕</button>
        </div>

        <label class="cc-text-xs cc-text-muted font-heading font-bold uppercase tracking-wide block mt-4 mb-1.5" for="upload-note">Anything to add? (optional)</label>
        <input type="text" class="cc-input" id="upload-note" maxlength="300" placeholder="e.g. Due next Friday, group of 3">

        <details class="doc-paste mt-3" id="upload-paste">
            <summary>No file? Paste the text instead</summary>
            <textarea class="cc-input cc-textarea mt-2" id="upload-content" placeholder="Paste the activity or project instructions here..." rows="4"></textarea>
        </details>

        <div class="flex gap-3 mt-4">
            <button class="cc-btn cc-btn-secondary flex-1" onclick="CramAssistant.closeUpload()">Cancel</button>
            <button class="cc-btn cc-btn-primary flex-1" id="upload-submit" onclick="CramAssistant.processUpload()" disabled>Add to my tasks ✨</button>
        </div>
    </div>
</div>

<!-- Brain Dump Modal -->
<div class="cc-modal-overlay" id="braindump-modal">
    <div class="cc-modal">
        <div class="cc-modal-handle"></div>
        <h3 class="font-heading font-bold text-lg mb-2">🧠 Brain Dump</h3>
        <p class="cc-text-sm cc-text-muted mb-4">Get it all out of your head. Type a chaotic list of thoughts, subjects, or deadlines (e.g., "math exam tomorrow, finish biology lab report due Friday"):</p>
        <textarea class="cc-input cc-textarea" id="braindump-content" placeholder="Type naturally, e.g., math exam tomorrow, write history essay..." rows="4"></textarea>
        <div class="flex gap-3 mt-4">
            <button class="cc-btn cc-btn-secondary flex-1" onclick="document.getElementById('braindump-modal').classList.remove('active')">Cancel</button>
            <button class="cc-btn cc-btn-primary flex-1" onclick="CramAssistant.processBrainDump()">Clean My Chaos 🧹</button>
        </div>
    </div>
</div>
