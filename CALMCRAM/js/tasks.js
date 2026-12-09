/**
 * CramCalm — Task Management Engine v2
 * Refined with: quick-add, sorting, categories, progress tracking,
 * collapsible completed section, delete confirmation, and polish.
 */
const CramTasks = (() => {
    let currentFilter = 'all';
    let selectedPriority = 'chill';
    // Once the student picks a priority (or is editing a saved task), the deadline
    // only suggests a priority instead of overwriting their choice.
    let priorityLocked = false;
    let suggestedPriority = null;
    let selectedCategory = '';
    let currentSort = 'priority'; // priority | deadline | created
    let showCompleted = true;
    const expandedQuests = new Set(); // quest cards showing their full step list
    let editingSteps = [];            // steps being edited in the task modal
    const renderedTaskIds = new Set();  // cards already on screen (skip their entrance animation)
    const renderedGhostIds = new Set();
    let lastRenderedFilter = null;
    const leavingIds = new Set();       // cards playing their complete/delete exit animation

    const sortModes = ['priority', 'deadline', 'created'];
    const priorityOrder = { panic: 0, serious: 1, chill: 2 };

    // ═══════════════════════════════════════════════════
    // INIT
    // ═══════════════════════════════════════════════════
    function init() {
        const page = new URLSearchParams(window.location.search).get('page');
        if (page !== 'tasks') return;

        setupFilters();
        setupPrioritySelector();
        setupDeadlineSuggestion();
        setupCharCount();
        renderTasks(currentFilter);
        updateProgress();
        updateBackpack();
        checkRecovery();
    }

    // ═══════════════════════════════════════════════════
    // SETUP
    // ═══════════════════════════════════════════════════
    function setupFilters() {
        const filters = document.getElementById('task-filters');
        if (!filters) return;
        filters.addEventListener('click', (e) => {
            const chip = e.target.closest('.chip');
            if (!chip) return;
            filters.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
            chip.classList.add('active');
            currentFilter = chip.dataset.filter;
            renderTasks(currentFilter);
            updateFilterLabel();
        });
    }

    function setupPrioritySelector() {
        const selector = document.getElementById('priority-selector');
        if (!selector) return;
        selector.addEventListener('click', (e) => {
            const card = e.target.closest('[data-priority]');
            if (!card) return;
            selector.querySelectorAll('[data-priority]').forEach(c => c.classList.remove('active', 'ring-2', 'ring-[var(--cc-primary)]'));
            card.classList.add('active', 'ring-2', 'ring-[var(--cc-primary)]');
            selectedPriority = card.dataset.priority;
            priorityLocked = true;
            refreshSuggestionHint();
        });
    }

    function suggestPriority(priority) {
        suggestedPriority = priority;
        if (!priorityLocked) autoPriority(priority);
    }

    // When the deadline's suggestion differs from the chosen priority, offer it as a tap
    function refreshSuggestionHint() {
        const suggestion = document.getElementById('priority-suggestion');
        if (!suggestion) return;
        const differs = !!suggestedPriority && priorityLocked && suggestedPriority !== selectedPriority;
        const labels = { panic: '💀 Panic', serious: '😬 Serious', chill: '😌 Chill' };
        let hint = suggestion.querySelector('.priority-suggestion-apply');
        if (!differs) {
            hint?.remove();
            return;
        }
        if (!hint) {
            hint = document.createElement('button');
            hint.type = 'button';
            hint.className = 'priority-suggestion-apply';
            hint.addEventListener('click', () => {
                if (!suggestedPriority) return;
                autoPriority(suggestedPriority);
                refreshSuggestionHint();
            });
            suggestion.appendChild(hint);
        }
        hint.textContent = `Use ${labels[suggestedPriority]}`;
    }

    function setupDeadlineSuggestion() {
        const dateInput = document.getElementById('task-deadline-date');
        const timeInput = document.getElementById('task-deadline-time');
        if (!dateInput) return;

        const onDeadlineChange = () => updateDeadlinePreview();
        dateInput.addEventListener('change', onDeadlineChange);
        if (timeInput) timeInput.addEventListener('change', onDeadlineChange);
    }

    function updateDeadlinePreview() {
        const dateInput = document.getElementById('task-deadline-date');
        const timeInput = document.getElementById('task-deadline-time');
        const preview = document.getElementById('deadline-preview');
        const previewDate = document.getElementById('deadline-preview-date');
        const previewCountdown = document.getElementById('deadline-preview-countdown');
        const previewIcon = document.getElementById('deadline-preview-icon');
        const suggestion = document.getElementById('priority-suggestion');
        const hiddenInput = document.getElementById('task-deadline-input');

        // Typing/picking a date (or emptying the date box) keeps the "No deadline" chip in sync
        document.getElementById('no-deadline-chip')?.classList.toggle('active', !dateInput?.value);

        if (!dateInput?.value) {
            if (preview) preview.classList.add('hidden');
            if (hiddenInput) hiddenInput.value = '';
            suggestedPriority = null;
            return;
        }

        // Combine date + time into Date object
        const timeVal = timeInput?.value || '23:59';
        const dl = new Date(`${dateInput.value}T${timeVal}`);
        const now = new Date();
        const diffMs = dl - now;
        const diffHours = diffMs / (1000 * 60 * 60);
        const diffDays = diffMs / (1000 * 60 * 60 * 24);

        // Update hidden combined input
        if (hiddenInput) {
            hiddenInput.value = dl.toISOString();
        }

        // Show preview
        if (preview) preview.classList.remove('hidden');

        // Format date display
        const dayName = dl.toLocaleDateString('en', { weekday: 'long' });
        const dateStr = dl.toLocaleDateString('en', { month: 'short', day: 'numeric', year: dl.getFullYear() !== now.getFullYear() ? 'numeric' : undefined });
        const timeStr = dl.toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' });

        if (previewDate) previewDate.textContent = `${dayName}, ${dateStr} at ${timeStr}`;

        // Countdown text + urgency color
        let countdownText, icon, borderColor, suggestionText, suggestionColor;

        if (diffMs < 0) {
            const agoHours = Math.abs(diffHours);
            if (agoHours < 1) { countdownText = '⚠️ Just passed!'; }
            else if (agoHours < 24) { countdownText = `⚠️ ${Math.floor(agoHours)} hours overdue`; }
            else { countdownText = `⚠️ ${Math.floor(Math.abs(diffDays))} days overdue`; }
            icon = '🔴'; borderColor = 'var(--cc-danger)';
            suggestionText = '⚠️ This deadline has already passed!';
            suggestionColor = 'var(--cc-danger)';
        } else if (diffHours < 3) {
            countdownText = `🔥 Due in ${Math.max(1, Math.floor(diffHours * 60))} minutes!`;
            icon = '🔥'; borderColor = 'var(--cc-danger)';
            suggestionText = '💀 Panic Mode — due very soon!';
            suggestionColor = 'var(--cc-danger)';
            suggestPriority('panic');
        } else if (diffHours < 24) {
            countdownText = `⏰ Due in ${Math.floor(diffHours)} hours`;
            icon = '⏰'; borderColor = 'var(--cc-danger)';
            suggestionText = '💀 Suggested: Panic Mode (due today)';
            suggestionColor = 'var(--cc-danger)';
            suggestPriority('panic');
        } else if (diffDays < 2) {
            countdownText = `⚡ Due tomorrow`;
            icon = '⚡'; borderColor = 'var(--cc-warning)';
            suggestionText = '💀 Suggested: Panic Mode (< 2 days)';
            suggestionColor = 'var(--cc-danger)';
            suggestPriority('panic');
        } else if (diffDays < 5) {
            countdownText = `📅 ${Math.ceil(diffDays)} days from now`;
            icon = '📅'; borderColor = 'var(--cc-warning)';
            suggestionText = '😬 Suggested: Getting Serious (< 5 days)';
            suggestionColor = 'var(--cc-warning)';
            suggestPriority('serious');
        } else if (diffDays < 14) {
            countdownText = `📆 ${Math.ceil(diffDays)} days from now — plenty of time`;
            icon = '📆'; borderColor = 'var(--cc-success)';
            suggestionText = '😌 Plenty of time — Chill mode';
            suggestionColor = 'var(--cc-success)';
            suggestPriority('chill');
        } else {
            const weeks = Math.floor(diffDays / 7);
            countdownText = `🗓️ ${weeks} week${weeks > 1 ? 's' : ''} from now — no rush`;
            icon = '🗓️'; borderColor = 'var(--cc-success)';
            suggestionText = '😌 Way ahead of schedule — Chill mode';
            suggestionColor = 'var(--cc-success)';
            suggestPriority('chill');
        }

        if (previewCountdown) previewCountdown.textContent = countdownText;
        if (previewIcon) previewIcon.textContent = icon;
        if (preview) preview.style.borderColor = borderColor;
        if (suggestion) {
            suggestion.textContent = suggestionText;
            suggestion.style.color = suggestionColor;
        }
        refreshSuggestionHint();
    }

    function setupCharCount() {
        const input = document.getElementById('task-title-input');
        const counter = document.getElementById('title-char-count');
        if (!input || !counter) return;
        input.addEventListener('input', () => {
            const len = input.value.length;
            counter.textContent = len > 0 ? `${len}/120` : '';
            counter.style.color = len > 100 ? 'var(--cc-danger)' : 'var(--cc-muted)';
        });
    }

    // ═══════════════════════════════════════════════════
    // QUICK ADD
    // ═══════════════════════════════════════════════════
    function quickAdd() {
        const input = document.getElementById('quick-add-input');
        const title = input?.value?.trim();
        if (!title) {
            input?.focus();
            return;
        }

        // Smart priority detection from keywords
        let priority = 'chill';
        const lower = title.toLowerCase();
        if (lower.includes('urgent') || lower.includes('asap') || lower.includes('due today') || lower.includes('!!')) {
            priority = 'panic';
        } else if (lower.includes('important') || lower.includes('soon') || lower.includes('deadline')) {
            priority = 'serious';
        }

        CramStore.addTask({
            title: title,
            description: '',
            priority: priority,
            deadline: null,
            category: '',
        });

        input.value = '';
        CramNotify.success("Task added! 💪");
        renderTasks(currentFilter);
        updateProgress();
        updateBackpack();

        // Subtle animation on the input
        input.style.animation = 'none';
        void input.offsetWidth;
        input.style.animation = 'popIn 0.3s ease-out';
    }

    // ═══════════════════════════════════════════════════
    // QUICK DEADLINE HELPERS
    // ═══════════════════════════════════════════════════
    function setQuickDeadline(preset, chipEl) {
        const dateInput = document.getElementById('task-deadline-date');
        const timeInput = document.getElementById('task-deadline-time');
        if (!dateInput) return;

        if (preset === 'none') {
            clearDeadline(); // also highlights the "No deadline" chip
            return;
        }

        // Highlight active chip
        const container = document.getElementById('quick-date-chips');
        container?.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
        if (chipEl) chipEl.classList.add('active');

        const now = new Date();
        const pad = (n) => n.toString().padStart(2, '0');
        let date;

        switch (preset) {
            case 'today':
                date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
                break;
            case 'tomorrow':
                date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
                break;
            case 'in3days':
                date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3);
                break;
            case 'week': {
                const daysToSunday = 7 - now.getDay();
                date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (daysToSunday === 0 ? 7 : daysToSunday));
                break;
            }
            case 'nextweek': {
                const daysToNextMon = ((8 - now.getDay()) % 7) + 7;
                date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysToNextMon);
                break;
            }
            case 'in2weeks':
                date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 14);
                break;
        }

        if (date) {
            dateInput.value = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
            // Keep current time selection
            updateDeadlinePreview();
        }
    }

    function setTimePreset(time, chipEl) {
        const timeInput = document.getElementById('task-deadline-time');
        if (!timeInput) return;

        // Highlight active chip
        const container = document.getElementById('time-preset-chips');
        container?.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
        if (chipEl) chipEl.classList.add('active');

        timeInput.value = time;
        updateDeadlinePreview();
    }

    function clearDeadline() {
        const dateInput = document.getElementById('task-deadline-date');
        const timeInput = document.getElementById('task-deadline-time');
        const hiddenInput = document.getElementById('task-deadline-input');
        const preview = document.getElementById('deadline-preview');
        const suggestion = document.getElementById('priority-suggestion');

        if (dateInput) dateInput.value = '';
        if (timeInput) timeInput.value = '23:59';
        if (hiddenInput) hiddenInput.value = '';
        if (preview) preview.classList.add('hidden');
        if (suggestion) suggestion.textContent = '';
        suggestedPriority = null;

        // Reset quick date chips: no date means "No deadline" is the selected option
        document.getElementById('quick-date-chips')?.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
        document.getElementById('no-deadline-chip')?.classList.add('active');
        // Reset time chips to End of Day
        const timeChips = document.getElementById('time-preset-chips');
        timeChips?.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
        timeChips?.querySelector('.chip:last-child')?.classList.add('active');
    }

    // ═══════════════════════════════════════════════════
    // CATEGORY SELECTOR
    // ═══════════════════════════════════════════════════
    function selectCategory(btn) {
        const chips = document.getElementById('category-chips');
        if (!chips) return;
        const wasActive = btn.classList.contains('active');
        chips.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
        if (!wasActive) {
            btn.classList.add('active');
            selectedCategory = btn.dataset.cat;
        } else {
            selectedCategory = '';
        }
    }

    // ═══════════════════════════════════════════════════
    // SORTING
    // ═══════════════════════════════════════════════════
    function cycleSort() {
        const idx = sortModes.indexOf(currentSort);
        currentSort = sortModes[(idx + 1) % sortModes.length];
        const label = document.getElementById('sort-label');
        if (label) {
            const labels = { priority: 'Priority', deadline: 'Deadline', created: 'Newest' };
            label.textContent = labels[currentSort];
        }
        renderTasks(currentFilter);
    }

    function sortTasks(tasks) {
        switch (currentSort) {
            case 'priority':
                return tasks.sort((a, b) => (priorityOrder[a.priority] || 2) - (priorityOrder[b.priority] || 2));
            case 'deadline':
                return tasks.sort((a, b) => {
                    if (!a.deadline) return 1;
                    if (!b.deadline) return -1;
                    return new Date(a.deadline) - new Date(b.deadline);
                });
            case 'created':
                return tasks.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
            default:
                return tasks;
        }
    }

    // ═══════════════════════════════════════════════════
    // RENDER TASKS
    // ═══════════════════════════════════════════════════
    function renderTasks(filter) {
        const container = document.getElementById('task-list');
        const completedContainer = document.getElementById('completed-task-list');
        const completedHeader = document.getElementById('completed-section-header');
        const badge = document.getElementById('task-count-badge');
        const overdueChip = document.getElementById('overdue-chip-count');
        if (!container) return;

        let allTasks = CramStore.get('tasks') || [];
        const now = new Date();
        const incompleteAll = allTasks.filter(t => !t.completed);
        const completedAll = allTasks.filter(t => t.completed);

        // Update badge
        if (badge) badge.textContent = incompleteAll.length;

        // Update overdue chip count
        const overdueCount = allTasks.filter(t => !t.completed && t.deadline && new Date(t.deadline) < now).length;
        if (overdueChip) {
            if (overdueCount > 0) {
                overdueChip.classList.remove('hidden');
                overdueChip.textContent = overdueCount;
            } else {
                overdueChip.classList.add('hidden');
            }
        }

        // Filter incomplete tasks
        let tasks;
        switch (filter) {
            case 'today':
                tasks = incompleteAll.filter(t => {
                    if (!t.deadline) return false;
                    const dl = new Date(t.deadline);
                    return dl.toDateString() === now.toDateString();
                });
                break;
            case 'upcoming':
                tasks = incompleteAll.filter(t => t.deadline && new Date(t.deadline) > now);
                break;
            case 'overdue':
                tasks = incompleteAll.filter(t => t.deadline && new Date(t.deadline) < now);
                break;
            case 'completed':
                tasks = completedAll;
                break;
            default:
                tasks = incompleteAll;
        }

        // Sort
        tasks = sortTasks([...tasks]);

        // Clear container
        container.innerHTML = '';

        // Show/hide completed section (only in 'all' view)
        if (filter === 'all' && completedAll.length > 0) {
            completedHeader?.classList.remove('hidden');
            const countEl = document.getElementById('completed-count');
            if (countEl) countEl.textContent = completedAll.length;
            renderCompletedList(completedAll);
        } else {
            completedHeader?.classList.add('hidden');
            completedContainer?.classList.add('hidden');
        }

        // Empty state
        if (tasks.length === 0) {
            const emptyStates = {
                all: { emoji: '📝', title: 'No tasks yet!', sub: 'Use the quick add bar or tap + Add' },
                today: { emoji: '☀️', title: 'Nothing due today!', sub: 'Enjoy or get ahead on upcoming tasks' },
                upcoming: { emoji: '📅', title: 'Nothing upcoming', sub: 'Add deadlines to your tasks' },
                overdue: { emoji: '✨', title: 'Nothing overdue!', sub: "You're on top of everything — great job!" },
                completed: { emoji: '🎯', title: 'No completed tasks yet', sub: 'Complete your first task to see it here!' },
            };
            const s = emptyStates[filter] || emptyStates.all;
            container.innerHTML = `<div class="cc-empty">
                <span class="emoji">${s.emoji}</span>
                <p class="font-heading font-bold">${s.title}</p>
                <p class="cc-text-muted cc-text-sm mt-1">${s.sub}</p>
            </div>`;
            return;
        }

        // Render tasks. Only animate cards that are new to this view, so ticking a
        // step or editing one task doesn't replay the whole list's entrance.
        const freshView = filter !== lastRenderedFilter;
        lastRenderedFilter = filter;
        let newCount = 0;
        tasks.forEach((task, i) => {
            const isNew = freshView || !renderedTaskIds.has(task.id);
            container.appendChild(createTaskCard(task, freshView ? i : newCount, now, { animate: isNew }));
            if (isNew) newCount++;
        });
        renderedTaskIds.clear();
        tasks.forEach(t => renderedTaskIds.add(t.id));

        // Animate entry
        requestAnimationFrame(() => {
            container.querySelectorAll('.stagger-item').forEach(el => {
                el.classList.remove('stagger-item');
                el.classList.add('animate-fade-in-up');
            });
        });
    }

    function renderCompletedList(completedTasks, animateAll = false) {
        const container = document.getElementById('completed-task-list');
        if (!container) return;
        container.innerHTML = '';

        if (!showCompleted) {
            container.classList.add('hidden');
            renderedGhostIds.clear();
            return;
        }

        container.classList.remove('hidden');
        const sorted = [...completedTasks].sort((a, b) => new Date(b.completedAt || 0) - new Date(a.completedAt || 0));
        let newCount = 0;
        sorted.slice(0, 20).forEach((task, i) => {
            const isNew = animateAll || !renderedGhostIds.has(task.id);
            container.appendChild(createTaskCard(task, animateAll ? i : newCount, new Date(), { ghost: true, animate: isNew }));
            if (isNew) newCount++;
        });
        renderedGhostIds.clear();
        sorted.slice(0, 20).forEach(t => renderedGhostIds.add(t.id));

        requestAnimationFrame(() => {
            container.querySelectorAll('.stagger-item').forEach(el => {
                el.classList.remove('stagger-item');
                el.classList.add('animate-fade-in-up');
            });
        });
    }

    function createTaskCard(task, index, now, options = {}) {
        const isGhost = !!options.ghost || !!task.completed;
        const div = document.createElement('div');
        const animateIn = options.animate !== false;
        div.className = `task-card ${isGhost ? 'completed task-ghost' : ''} ${animateIn ? 'stagger-item' : ''}`;
        div.dataset.taskId = task.id;
        if (isGhost) div.dataset.ghost = '1';
        if (animateIn) div.style.animationDelay = Math.min(index * 0.04, 0.4) + 's';

        const priorityConfig = {
            panic: { label: '💀 Panic', cls: 'panic' },
            serious: { label: '😬 Serious', cls: 'serious' },
            chill: { label: '😌 Chill', cls: 'chill' },
        };
        const p = priorityConfig[task.priority] || priorityConfig.chill;
        const dl = task.deadline ? formatSmartDeadline(task.deadline, now) : null;
        const isOverdue = task.deadline && new Date(task.deadline) < now && !task.completed;
        const catBadge = task.category ? `<span class="cc-text-xs cc-text-muted">· ${task.category}</span>` : '';
        const bodyClick = isGhost
            ? ''
            : `onclick="CramTasks.openModal('${task.id}')"`;

        div.innerHTML = `
            <button type="button" class="task-checkbox-wrap" onclick="event.stopPropagation(); CramTasks.toggleComplete('${task.id}')" aria-label="${task.completed ? 'Restore task' : 'Mark complete'}" title="${task.completed ? 'Restore to active' : 'Mark done'}">
                <span class="task-checkbox ${task.completed ? 'checked' : ''}" aria-hidden="true"></span>
            </button>
            <div class="task-card-body" ${bodyClick}>
                <p class="task-title">${escapeHtml(task.title)}</p>
                ${task.description && !isGhost ? `<p class="cc-text-xs cc-text-muted mt-0.5 truncate">${escapeHtml(task.description)}</p>` : ''}
                <div class="task-meta mt-1">
                    <span class="task-priority ${p.cls}">${p.label}</span>
                    ${dl && !isGhost ? `<span class="task-deadline ${isOverdue ? 'text-red-500 font-bold' : ''}">${dl.icon} ${dl.text}</span>` : ''}
                    ${isGhost ? '<span class="task-deadline">✓ Done</span>' : ''}
                    ${!isGhost ? catBadge : ''}
                </div>
                ${buildQuestSection(task, now, isGhost)}
            </div>
            ${!isGhost ? `<div class="task-card-actions">
                <button type="button" class="task-delete-wrap" onclick="event.stopPropagation(); CramTasks.confirmDelete('${task.id}')" title="Delete" aria-label="Delete task">
                    <span class="task-delete-icon" aria-hidden="true">×</span>
                </button>
            </div>` : ''}
        `;

        return div;
    }

    // ═══════════════════════════════════════════════════
    // QUESTS (tasks with steps)
    // ═══════════════════════════════════════════════════
    function shortDate(iso) {
        if (!iso) return '';
        const d = new Date(iso);
        return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en', { month: 'short', day: 'numeric' });
    }

    function buildQuestSection(task, now, isGhost) {
        const steps = Array.isArray(task.subtasks) ? task.subtasks : [];
        if (!steps.length) return '';

        const done = steps.filter(s => s.done).length;
        const pct = Math.round((done / steps.length) * 100);
        const progress = `
            <div class="quest-progress">
                <div class="quest-bar"><span style="width:${pct}%"></span></div>
                <span class="quest-count">⚔️ ${done}/${steps.length}</span>
            </div>`;
        if (isGhost) return progress;

        const expanded = expandedQuests.has(task.id);
        const next = steps.find(s => !s.done);
        const rows = steps.map(s => {
            const overdue = !s.done && s.deadline && new Date(s.deadline) < now;
            const date = s.deadline ? `<span class="quest-step-date ${overdue ? 'overdue' : ''}">${shortDate(s.deadline)}</span>` : '';
            return `
                <li class="quest-step ${s.done ? 'done' : ''} ${s === next ? 'next' : ''}" data-step-id="${s.id}">
                    <button type="button" class="quest-step-check" onclick="event.stopPropagation(); CramTasks.toggleStep('${task.id}', '${s.id}')" aria-label="${s.done ? 'Mark step not done' : 'Mark step done'}: ${escapeHtml(s.title)}">
                        <span class="task-checkbox ${s.done ? 'checked' : ''}" aria-hidden="true"></span>
                    </button>
                    <span class="quest-step-title">${escapeHtml(s.title)}</span>
                    ${date}
                </li>`;
        }).join('');

        const nextLine = next
            ? `<span class="quest-next-label">Next:</span> <span class="truncate">${escapeHtml(next.title)}</span>${next.deadline ? ` <span class="quest-step-date">· ${shortDate(next.deadline)}</span>` : ''}`
            : '<span class="quest-next-label">All steps done — check off the quest! 🎉</span>';

        return `
            ${progress}
            <button type="button" class="quest-toggle" onclick="event.stopPropagation(); CramTasks.toggleQuestSteps('${task.id}')" aria-expanded="${expanded}">
                <span class="quest-next">${nextLine}</span>
                <span class="quest-chevron ${expanded ? 'open' : ''}" aria-hidden="true">▾</span>
            </button>
            ${expanded ? `<ul class="quest-steps" onclick="event.stopPropagation()">${rows}</ul>` : ''}`;
    }

    function toggleQuestSteps(taskId) {
        if (expandedQuests.has(taskId)) expandedQuests.delete(taskId);
        else expandedQuests.add(taskId);
        renderTasks(currentFilter);
    }

    function toggleStep(taskId, stepId) {
        const task = (CramStore.get('tasks') || []).find(t => t.id === taskId);
        if (!task || task.completed) return;

        let checked = false;
        const subtasks = (task.subtasks || []).map(s => {
            if (s.id !== stepId) return s;
            checked = !s.done;
            return { ...s, done: checked, doneAt: checked ? new Date().toISOString() : null };
        });
        CramStore.updateTask(taskId, { subtasks });
        expandedQuests.add(taskId);

        const done = subtasks.filter(s => s.done).length;
        renderTasks(currentFilter);
        if (checked) {
            document.querySelector(`[data-task-id="${taskId}"] [data-step-id="${stepId}"] .task-checkbox`)
                ?.classList.add('animate-check-pop');
        }
        if (checked && done === subtasks.length) {
            // Last step finished: the whole quest is complete
            toggleComplete(taskId);
            CramNotify?.success(`Quest complete: ${task.title}! ⚔️🏆`);
            return;
        }
        if (checked) CramNotify?.success(`Step done! ${done}/${subtasks.length} ⚔️`);
    }

    // ----- Step editor inside the task modal -----
    function renderStepEditor() {
        const list = document.getElementById('quest-steps-editor');
        if (!list) return;
        const pad = (n) => String(n).padStart(2, '0');
        list.innerHTML = editingSteps.map((s, i) => {
            let dateVal = '';
            if (s.deadline) {
                const d = new Date(s.deadline);
                if (!Number.isNaN(d.getTime())) dateVal = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
            }
            return `
                <li class="quest-edit-row ${s.done ? 'done' : ''}">
                    <div class="quest-edit-line">
                        <button type="button" class="quest-step-check" onclick="CramTasks.editStep(${i}, 'done')" aria-label="Toggle step done">
                            <span class="task-checkbox ${s.done ? 'checked' : ''}" aria-hidden="true"></span>
                        </button>
                        <input type="text" class="cc-input quest-edit-title" value="${escapeHtml(s.title)}" maxlength="120"
                            aria-label="Step ${i + 1} title" onchange="CramTasks.editStep(${i}, 'title', this.value)">
                        <button type="button" class="quest-edit-btn" onclick="CramTasks.editStep(${i}, 'remove')" aria-label="Remove step" title="Remove">×</button>
                    </div>
                    <div class="quest-edit-line quest-edit-sub">
                        <input type="date" class="cc-input quest-edit-date" value="${dateVal}" aria-label="Step ${i + 1} date"
                            onchange="CramTasks.editStep(${i}, 'date', this.value)">
                        <button type="button" class="quest-edit-btn" onclick="CramTasks.editStep(${i}, 'up')" ${i === 0 ? 'disabled' : ''} aria-label="Move up" title="Move up">↑</button>
                        <button type="button" class="quest-edit-btn" onclick="CramTasks.editStep(${i}, 'down')" ${i === editingSteps.length - 1 ? 'disabled' : ''} aria-label="Move down" title="Move down">↓</button>
                    </div>
                </li>`;
        }).join('');
        const countEl = document.getElementById('quest-steps-count');
        if (countEl) countEl.textContent = editingSteps.length ? `${editingSteps.length} step${editingSteps.length === 1 ? '' : 's'}` : '';
    }

    function addStepFromInput() {
        const input = document.getElementById('quest-step-input');
        const title = input?.value?.trim();
        if (!title) {
            input?.focus();
            return;
        }
        editingSteps.push(...CramStore.makeSubtasks([{ title }]));
        input.value = '';
        input.focus();
        renderStepEditor();
    }

    function editStep(index, action, value) {
        const step = editingSteps[index];
        if (!step) return;
        switch (action) {
            case 'title':
                if (String(value || '').trim()) step.title = String(value).trim().slice(0, 120);
                break;
            case 'date':
                step.deadline = value ? new Date(`${value}T23:59`).toISOString() : null;
                break;
            case 'done':
                step.done = !step.done;
                step.doneAt = step.done ? new Date().toISOString() : null;
                break;
            case 'remove':
                editingSteps.splice(index, 1);
                break;
            case 'up':
                if (index > 0) [editingSteps[index - 1], editingSteps[index]] = [editingSteps[index], editingSteps[index - 1]];
                break;
            case 'down':
                if (index < editingSteps.length - 1) [editingSteps[index + 1], editingSteps[index]] = [editingSteps[index], editingSteps[index + 1]];
                break;
        }
        renderStepEditor();
    }

    function escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function formatSmartDeadline(deadline, now) {
        const dl = new Date(deadline);
        const diffMs = dl - now;
        const diffHours = diffMs / (1000 * 60 * 60);
        const diffDays = diffMs / (1000 * 60 * 60 * 24);

        if (diffMs < 0) {
            const agoHours = Math.abs(diffHours);
            if (agoHours < 1) return { icon: '🔴', text: 'Just passed!' };
            if (agoHours < 24) return { icon: '🔴', text: `${Math.floor(agoHours)}h overdue` };
            return { icon: '🔴', text: `${Math.floor(Math.abs(diffDays))}d overdue` };
        }

        if (diffHours < 1) return { icon: '🔥', text: 'Due now!' };
        if (diffHours < 3) return { icon: '⚡', text: `${Math.floor(diffHours)}h left` };
        if (diffHours < 24) return { icon: '⏰', text: `${Math.floor(diffHours)}h left` };

        if (dl.toDateString() === now.toDateString()) return { icon: '🔆', text: 'Today' };

        const tomorrow = new Date(now);
        tomorrow.setDate(tomorrow.getDate() + 1);
        if (dl.toDateString() === tomorrow.toDateString()) return { icon: '📅', text: 'Tomorrow' };

        if (diffDays < 7) return { icon: '📅', text: `${Math.ceil(diffDays)}d left` };
        return { icon: '📆', text: dl.toLocaleDateString('en', { month: 'short', day: 'numeric' }) };
    }

    // ═══════════════════════════════════════════════════
    // COMPLETED TOGGLE
    // ═══════════════════════════════════════════════════
    function toggleCompleted() {
        showCompleted = !showCompleted;
        const chevron = document.getElementById('completed-chevron');
        if (chevron) chevron.style.transform = showCompleted ? 'rotate(180deg)' : '';
        const allTasks = CramStore.get('tasks') || [];
        renderCompletedList(allTasks.filter(t => t.completed), true);
    }

    // ═══════════════════════════════════════════════════
    // PROGRESS
    // ═══════════════════════════════════════════════════
    function updateProgress() {
        const allTasks = CramStore.get('tasks') || [];
        const total = allTasks.length;
        const done = allTasks.filter(t => t.completed).length;
        const pct = total > 0 ? Math.round((done / total) * 100) : 0;

        const bar = document.getElementById('task-progress-bar');
        const pctEl = document.getElementById('task-progress-pct');
        const label = document.getElementById('task-progress-label');
        const streakEl = document.getElementById('task-progress-streak');

        if (bar) setTimeout(() => { bar.style.width = pct + '%'; }, 200);
        if (pctEl) pctEl.textContent = pct + '%';
        if (label) label.textContent = `${done} of ${total} tasks done`;

        // Streak
        const streak = CramStore.get('streak') || {};
        if (streakEl && (streak.current || 0) > 0) {
            streakEl.textContent = `🔥 ${streak.current} day streak`;
        }
    }

    // ═══════════════════════════════════════════════════
    // BACKPACK
    // ═══════════════════════════════════════════════════
    function updateBackpack() {
        const tasks = CramStore.get('tasks') || [];
        const now = new Date();
        const pending = tasks.filter(t => !t.completed).length;
        const overdue = tasks.filter(t => !t.completed && t.deadline && new Date(t.deadline) < now).length;
        const weight = pending + (overdue * 2);

        let level, desc, color;
        if (weight <= 3) {
            level = 15; desc = 'Light and breezy! 🌤️'; color = 'var(--cc-success)';
        } else if (weight <= 6) {
            level = 40; desc = 'Getting heavier... 📚'; color = 'var(--cc-primary)';
        } else if (weight <= 10) {
            level = 65; desc = 'Feeling the weight! 😓'; color = 'var(--cc-warning)';
        } else {
            level = 90; desc = 'Crushing weight! Lighten up! 💀'; color = 'var(--cc-danger)';
        }

        const fill = document.getElementById('backpack-fill');
        const descEl = document.getElementById('backpack-desc');
        const iconEl = document.getElementById('backpack-icon');
        if (fill) { fill.style.width = level + '%'; fill.style.background = color; }
        if (descEl) descEl.textContent = desc;
        if (iconEl && weight > 10) iconEl.classList.add('heavy');
    }

    // ═══════════════════════════════════════════════════
    // FILTER LABEL + OVERDUE
    // ═══════════════════════════════════════════════════
    function updateFilterLabel() {
        const el = document.getElementById('task-filter-label');
        if (!el) return;
        const labels = { all: 'All Tasks', today: "Today's Tasks", upcoming: 'Upcoming', overdue: 'Overdue', completed: 'Completed' };
        el.textContent = labels[currentFilter] || 'Tasks';
    }

    function showOverdueOnly() {
        const filters = document.getElementById('task-filters');
        if (filters) {
            filters.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
            const overdueChip = filters.querySelector('[data-filter="overdue"]');
            overdueChip?.classList.add('active');
        }
        currentFilter = 'overdue';
        renderTasks('overdue');
        updateFilterLabel();
    }

    // ═══════════════════════════════════════════════════
    // MODAL
    // ═══════════════════════════════════════════════════
    function openModal(taskId) {
        const modal = document.getElementById('task-modal');
        const title = document.getElementById('modal-title');
        const subtitle = document.getElementById('modal-subtitle');
        const titleInput = document.getElementById('task-title-input');
        const descInput = document.getElementById('task-desc-input');
        const dateInput = document.getElementById('task-deadline-date');
        const timeInput = document.getElementById('task-deadline-time');
        const editId = document.getElementById('task-edit-id');
        const suggestion = document.getElementById('priority-suggestion');
        const saveBtn = document.getElementById('save-btn-text');
        const charCount = document.getElementById('title-char-count');

        if (!modal) return;

        // Ghost / finished tasks are read-only
        if (taskId) {
            const existing = (CramStore.get('tasks') || []).find(t => t.id === taskId);
            if (existing?.completed) {
                CramNotify?.info('Finished tasks are read-only. Uncheck to restore and edit.');
                return;
            }
        }

        // Reset category
        document.getElementById('category-chips')?.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
        selectedCategory = '';

        // Reset deadline UI
        clearDeadline();

        if (taskId) {
            const tasks = CramStore.get('tasks') || [];
            const task = tasks.find(t => t.id === taskId);
            if (task) {
                title.textContent = 'Edit Task';
                subtitle.textContent = 'Update the details';
                titleInput.value = task.title;
                descInput.value = task.description || '';
                editId.value = task.id;
                saveBtn.textContent = 'Update Task';
                priorityLocked = true; // keep the saved priority; the deadline only suggests
                autoPriority(task.priority);
                if (charCount) charCount.textContent = `${task.title.length}/120`;

                // Populate split date/time from ISO deadline
                if (task.deadline) {
                    const dl = new Date(task.deadline);
                    const pad = (n) => n.toString().padStart(2, '0');
                    if (dateInput) dateInput.value = `${dl.getFullYear()}-${pad(dl.getMonth() + 1)}-${pad(dl.getDate())}`;
                    if (timeInput) timeInput.value = `${pad(dl.getHours())}:${pad(dl.getMinutes())}`;
                    updateDeadlinePreview();
                }

                // Set category
                if (task.category) {
                    selectedCategory = task.category;
                    const catChip = document.querySelector(`[data-cat="${task.category}"]`);
                    catChip?.classList.add('active');
                }

                editingSteps = (task.subtasks || []).map(s => ({ ...s }));
            }
        } else {
            editingSteps = [];
            title.textContent = 'New Task';
            subtitle.textContent = "What's on your plate?";
            titleInput.value = '';
            descInput.value = '';
            editId.value = '';
            saveBtn.textContent = 'Save Task';
            priorityLocked = false;
            autoPriority('chill');
            if (suggestion) suggestion.textContent = '';
            if (charCount) charCount.textContent = '';
        }

        const stepInput = document.getElementById('quest-step-input');
        if (stepInput) stepInput.value = '';
        renderStepEditor();

        modal.classList.add('active');
        setTimeout(() => titleInput.focus(), 300);
    }

    function closeModal() {
        const modal = document.getElementById('task-modal');
        if (modal) modal.classList.remove('active');
    }

    function autoPriority(priority) {
        const selector = document.getElementById('priority-selector');
        if (!selector) return;
        selector.querySelectorAll('[data-priority]').forEach(c => {
            const match = c.dataset.priority === priority;
            c.classList.toggle('active', match);
            c.classList.toggle('ring-2', match);
            c.classList.toggle('ring-[var(--cc-primary)]', match);
        });
        selectedPriority = priority;
    }

    function saveTask() {
        const titleInput = document.getElementById('task-title-input');
        const descInput = document.getElementById('task-desc-input');
        const dateInput = document.getElementById('task-deadline-date');
        const timeInput = document.getElementById('task-deadline-time');
        const editId = document.getElementById('task-edit-id');

        const titleVal = titleInput?.value?.trim();
        if (!titleVal) {
            CramNotify.warning("Please enter a task name!");
            titleInput?.focus();
            titleInput?.classList.remove('animate-shake');
            void titleInput?.offsetWidth; // restart the shake if it's still playing
            titleInput?.classList.add('animate-shake');
            setTimeout(() => titleInput?.classList.remove('animate-shake'), 500);
            return;
        }

        // Combine split date + time inputs
        let deadline = null;
        if (dateInput?.value) {
            const timeVal = timeInput?.value || '23:59';
            deadline = new Date(`${dateInput.value}T${timeVal}`).toISOString();
        }

        // A step typed but not yet added with "+ Add" still counts
        const pendingStep = document.getElementById('quest-step-input')?.value?.trim();
        if (pendingStep) editingSteps.push(...CramStore.makeSubtasks([{ title: pendingStep }]));
        const subtasks = CramStore.makeSubtasks(editingSteps);

        if (editId?.value) {
            CramStore.updateTask(editId.value, {
                title: titleVal,
                description: descInput?.value?.trim() || '',
                priority: selectedPriority,
                deadline: deadline,
                category: selectedCategory,
                subtasks,
            });
            CramNotify.success(subtasks.length ? "Quest updated! ⚔️" : "Task updated! ✏️");
        } else {
            CramStore.addTask({
                title: titleVal,
                description: descInput?.value?.trim() || '',
                priority: selectedPriority,
                deadline: deadline,
                category: selectedCategory,
                subtasks,
            });
            CramNotify.success(subtasks.length ? "Quest started! ⚔️ One step at a time." : "Task added! Let's do this 💪");
        }

        closeModal();
        renderTasks(currentFilter);
        updateProgress();
        updateBackpack();
    }

    // ═══════════════════════════════════════════════════
    // TOGGLE COMPLETE
    // ═══════════════════════════════════════════════════
    // Exit animation for a card before it leaves the active list.
    // complete: the checkbox pops ticked, then the card slides away and the gap closes.
    // delete: the card shrinks and fades, then the gap closes.
    function playCardExit(taskId, kind) {
        const card = document.querySelector(`#task-list [data-task-id="${taskId}"]`);
        const reduced = window.CramAnimate?.prefersReducedMotion?.();
        if (!card || reduced || typeof card.animate !== 'function') return Promise.resolve();

        const h = card.offsetHeight;
        card.style.minHeight = '0';
        card.style.pointerEvents = 'none';
        let frames, duration;
        if (kind === 'complete') {
            const box = card.querySelector('.task-checkbox-wrap .task-checkbox');
            box?.classList.add('checked', 'animate-check-pop');
            card.querySelector('.task-title')?.classList.add('is-striking');
            frames = [
                { opacity: 1, transform: 'translateX(0)', height: `${h}px` },
                { opacity: 1, transform: 'translateX(0)', height: `${h}px`, offset: 0.4 },
                { opacity: 0, transform: 'translateX(40px)', height: `${h}px`, offset: 0.75 },
                { opacity: 0, transform: 'translateX(40px)', height: '0px', borderWidth: '0px' },
            ];
            duration = 650;
        } else {
            frames = [
                { opacity: 1, transform: 'scale(1)', height: `${h}px` },
                { opacity: 0, transform: 'scale(0.94)', height: `${h}px`, offset: 0.55 },
                { opacity: 0, transform: 'scale(0.94)', height: '0px', borderWidth: '0px' },
            ];
            duration = 380;
        }
        return card.animate(frames, { duration, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' })
            .finished.catch(() => {});
    }

    function toggleComplete(id) {
        const tasks = CramStore.get('tasks') || [];
        const task = tasks.find(t => t.id === id);
        if (!task || leavingIds.has(id)) return;

        if (!task.completed) {
            leavingIds.add(id);
            playCardExit(id, 'complete').then(() => {
                leavingIds.delete(id);
                applyToggleComplete(id);
            });
            return;
        }
        applyToggleComplete(id);
    }

    function applyToggleComplete(id) {
        const task = (CramStore.get('tasks') || []).find(t => t.id === id);
        if (!task) return;

        if (task.completed) {
            CramStore.updateTask(id, { completed: false, completedAt: null });
            CramNotify?.success('Task restored to active list');
        } else {
            CramStore.completeTask(id);
            CramStore.addTreeXP(5);
            CramStore.updateStreak();
            const stats = CramStore.get('stats') || {};
            CramStore.set('stats.totalTasksCompleted', (stats.totalTasksCompleted || 0) + 1);
            CramNotify.motivate();
        }
        // Keep finished section open so the ghost appears immediately
        showCompleted = true;
        const chevron = document.getElementById('completed-chevron');
        if (chevron) chevron.style.transform = 'rotate(180deg)';
        renderTasks(currentFilter);
        updateProgress();
        updateBackpack();
    }

    // ═══════════════════════════════════════════════════
    // DELETE
    // ═══════════════════════════════════════════════════
    function confirmDelete(id) {
        const tasks = CramStore.get('tasks') || [];
        const task = tasks.find(t => t.id === id);
        if (!task) return;

        const modal = document.getElementById('delete-confirm-modal');
        const nameEl = document.getElementById('delete-task-name');
        const confirmBtn = document.getElementById('delete-confirm-btn');

        if (nameEl) nameEl.textContent = `"${task.title}"`;
        if (confirmBtn) {
            confirmBtn.onclick = () => {
                deleteTask(id);
                modal.classList.remove('active');
            };
        }
        if (modal) modal.classList.add('active');
    }

    function deleteTask(id) {
        if (leavingIds.has(id)) return;
        leavingIds.add(id);
        playCardExit(id, 'delete').then(() => {
            leavingIds.delete(id);
            CramStore.deleteTask(id);
            CramNotify.info("Task removed 🗑️");
            renderTasks(currentFilter);
            updateProgress();
            updateBackpack();
        });
    }

    // ═══════════════════════════════════════════════════
    // RECOVERY
    // ═══════════════════════════════════════════════════
    function checkRecovery() {
        const tasks = CramStore.get('tasks') || [];
        const now = new Date();
        const overdue = tasks.filter(t => !t.completed && t.deadline && new Date(t.deadline) < now);
        const banner = document.getElementById('recovery-banner');
        if (banner && overdue.length >= 3) {
            banner.classList.remove('hidden');
        }
    }

    // ═══════════════════════════════════════════════════
    // INIT HOOK
    // ═══════════════════════════════════════════════════
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        setTimeout(init, 100);
    }

    return {
        init, renderTasks, openModal, closeModal, saveTask,
        toggleComplete, deleteTask, confirmDelete,
        quickAdd, setQuickDeadline, setTimePreset, clearDeadline,
        selectCategory, cycleSort, toggleCompleted,
        showOverdueOnly,
        toggleStep, toggleQuestSteps, addStepFromInput, editStep,
    };
})();
