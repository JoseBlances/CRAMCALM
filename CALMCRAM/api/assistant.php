<?php
/**
 * CramCalm Study Buddy — AI tutoring API
 *
 * POST JSON:
 * {
 *   "message": "user text",
 *   "history": [{ "role": "user"|"ai", "text": "..." }],
 *   "context": { nickname, tasks, stats, streak, academicState, ... },
 *   "mode": "chat" | "document"   (optional)
 * }
 *
 * Providers (AI_PROVIDER: "auto" | "groq" | "anthropic"):
 *  - groq:      free tier, OpenAI-compatible API. GROQ_API_KEY, GROQ_MODEL (default openai/gpt-oss-120b)
 *               Key: https://console.groq.com/keys
 *  - anthropic: Claude via the Anthropic PHP SDK (paid). ANTHROPIC_API_KEY, ANTHROPIC_MODEL
 *  - auto:      Groq if a Groq key is set, otherwise Claude if a Claude key is set.
 */

use Anthropic\Client;
use Anthropic\Core\Exceptions\APIConnectionException;
use Anthropic\Core\Exceptions\APIStatusException;
use Anthropic\Core\Exceptions\AuthenticationException;
use Anthropic\Core\Exceptions\RateLimitException;
use Anthropic\Lib\Tools\BetaRunnableTool;

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Content-Type, X-Guest-Token');
header('Access-Control-Allow-Methods: POST, OPTIONS');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

require_once __DIR__ . '/../config.php';
require_once __DIR__ . '/../includes/AuthService.php';

function json_out(array $payload, int $code = 200): void
{
    http_response_code($code);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    json_out(['ok' => false, 'error' => 'Method not allowed'], 405);
}

$raw = file_get_contents('php://input');
$body = json_decode($raw ?: '', true);
if (!is_array($body)) {
    json_out(['ok' => false, 'error' => 'Invalid JSON body'], 400);
}

$token = $_SERVER['HTTP_X_GUEST_TOKEN'] ?? ($body['token'] ?? '');
$token = preg_replace('/[^a-f0-9]/', '', strtolower((string) $token)) ?: '';

$auth = new AuthService();
$user = $auth->findAuthenticatedByToken($token ?: null);
if (!$user) {
    json_out(['ok' => false, 'error' => 'Please log in to use Study Buddy.', 'needsAuth' => true], 401);
}

$provider = pick_ai_provider();
if ($provider === null) {
    json_out([
        'ok' => false,
        'error' => 'Study Buddy has no AI key yet. Add a free GROQ_API_KEY to config.local.php (see config.local.php.example).',
        'needsKey' => true,
    ], 503);
}

$message = trim((string) ($body['message'] ?? ''));
if ($message === '') {
    json_out(['ok' => false, 'error' => 'Message is required'], 400);
}

$mode = ($body['mode'] ?? 'chat') === 'document' ? 'document' : 'chat';
$history = is_array($body['history'] ?? null) ? $body['history'] : [];
$context = is_array($body['context'] ?? null) ? $body['context'] : [];

$system = build_tutor_system_prompt($context, $mode);

$messages = [];
$recent = array_slice($history, -12);
foreach ($recent as $msg) {
    $text = trim((string) ($msg['text'] ?? ''));
    if ($text === '') {
        continue;
    }
    if (str_starts_with($text, '📄 Analyzing') || str_starts_with($text, '🔍') || str_starts_with($text, '⚙️')) {
        continue;
    }
    $messages[] = [
        'role' => ($msg['role'] ?? '') === 'ai' ? 'assistant' : 'user',
        'content' => mb_substr($text, 0, 4000),
    ];
}

$userText = $mode === 'document'
    ? "I uploaded a document for an activity or project. Please add it to my tasks:\n\n" . mb_substr($message, 0, 14000)
    : mb_substr($message, 0, 4000);

$messages[] = ['role' => 'user', 'content' => $userText];
$messages = normalize_messages($messages);

$addedTasks = [];
$questUpdates = [];
$tools = [
    build_add_task_tool($addedTasks),
    build_break_down_task_tool($questUpdates, open_task_titles($context)),
];

set_time_limit(120);

$result = $provider === 'groq'
    ? run_groq($tools, $system, $messages, $mode)
    : run_anthropic($tools, $system, $messages, $mode);

if (!empty($result['refused'])) {
    json_out([
        'ok' => true,
        'reply' => "I can't help with that one, but I'm happy to help with your studies — ask me about a topic, a task, or a study plan. 📚",
        'tasksAdded' => $addedTasks,
        'questUpdates' => $questUpdates,
        'model' => $result['model'],
        'provider' => $provider,
    ]);
}

$reply = trim((string) $result['reply']);

if ($reply === '' && count($addedTasks) > 0) {
    $titles = array_map(static fn(array $t): string => $t['title'], $addedTasks);
    $reply = 'Added ' . count($addedTasks) . ' task' . (count($addedTasks) === 1 ? '' : 's') . ': ' . implode(', ', $titles) . '. ✅';
}

if ($reply === '' && count($questUpdates) > 0) {
    $reply = 'Done! I broke it into quest steps — check your Tasks tab. ⚔️';
}

if ($reply === '') {
    json_out(['ok' => false, 'error' => 'Empty response from the AI (reason: ' . ($result['stopReason'] ?? 'unknown') . ')'], 502);
}

json_out([
    'ok' => true,
    'reply' => $reply,
    'tasksAdded' => $addedTasks,
    'questUpdates' => $questUpdates,
    'model' => $result['model'],
    'provider' => $provider,
]);

function usable_key(string $constant, string $placeholderPrefix): string
{
    $key = defined($constant) ? trim((string) constant($constant)) : '';
    return ($key === '' || str_starts_with($key, $placeholderPrefix)) ? '' : $key;
}

/** @return 'groq'|'anthropic'|null */
function pick_ai_provider(): ?string
{
    $choice = defined('AI_PROVIDER') ? strtolower(trim((string) AI_PROVIDER)) : 'auto';
    $hasGroq = usable_key('GROQ_API_KEY', 'your-groq') !== '';
    $hasClaude = usable_key('ANTHROPIC_API_KEY', 'your-anthropic') !== ''
        && is_file(__DIR__ . '/../vendor/autoload.php');

    if ($choice === 'groq') {
        return $hasGroq ? 'groq' : null;
    }
    if ($choice === 'anthropic') {
        return $hasClaude ? 'anthropic' : null;
    }
    return $hasGroq ? 'groq' : ($hasClaude ? 'anthropic' : null);
}

/**
 * Groq (OpenAI-compatible chat completions) with a small tool-calling loop.
 * GPT-OSS models make one tool call per turn, so the loop runs a few rounds.
 *
 * @param list<array{name: string, description: string, input_schema: array, run: callable}> $tools
 * @return array{reply: string, model: string, stopReason: ?string}
 */
function run_groq(array $tools, string $system, array $messages, string $mode): array
{
    $apiKey = usable_key('GROQ_API_KEY', 'your-groq');
    $model = defined('GROQ_MODEL') && trim((string) GROQ_MODEL) !== '' ? trim((string) GROQ_MODEL) : 'openai/gpt-oss-120b';

    $toolsByName = [];
    $toolDefs = [];
    foreach ($tools as $tool) {
        $toolsByName[$tool['name']] = $tool;
        $toolDefs[] = [
            'type' => 'function',
            'function' => [
                'name' => $tool['name'],
                'description' => $tool['description'],
                'parameters' => $tool['input_schema'],
            ],
        ];
    }

    $chat = array_merge([['role' => 'system', 'content' => $system]], $messages);
    $maxRounds = 6;
    $badToolCallRetries = 0;
    $rateLimitWaits = 0;
    $toolsSucceeded = false;
    $documentShrunk = false;

    for ($round = 0; $round <= $maxRounds; $round++) {
        $payload = [
            'model' => $model,
            'messages' => $chat,
            'tools' => $toolDefs,
            // On the last round, force a plain text answer so the loop always ends
            'tool_choice' => $round === $maxRounds ? 'none' : 'auto',
            'temperature' => 0.4,
            'max_completion_tokens' => $mode === 'document' ? 4096 : 2048,
        ];
        if (str_starts_with($model, 'openai/gpt-oss')) {
            $payload['reasoning_effort'] = $mode === 'document' ? 'medium' : 'low';
            $payload['include_reasoning'] = false;
        }

        [$status, $data, $transportError, $retryAfter] = groq_post($apiKey, $payload);

        if ($transportError !== null) {
            json_out(['ok' => false, 'error' => 'Could not reach Groq: ' . $transportError], 502);
        }
        if ($status === 401 || $status === 403) {
            json_out(['ok' => false, 'error' => 'Groq rejected the API key. Check GROQ_API_KEY.', 'needsKey' => true], 503);
        }
        if ($status === 429) {
            // The free tier allows ~8,000 tokens a minute; short waits are worth sitting out
            if ($retryAfter !== null && $retryAfter <= 12 && $rateLimitWaits < 2) {
                $rateLimitWaits++;
                usleep((int) ceil(max(0.5, $retryAfter) * 1_000_000));
                $round--;
                continue;
            }
            if ($toolsSucceeded) {
                // Tasks were already added; let the caller summarize them instead of failing
                return ['reply' => '', 'model' => $model, 'stopReason' => 'rate_limited'];
            }
            json_out(['ok' => false, 'error' => 'Study Buddy hit the free usage limit for now. Please try again in a minute.'], 429);
        }
        $errorMessage = (string) ($data['error']['message'] ?? '');
        if ($status === 400 && stripos($errorMessage, 'tool call') !== false && $badToolCallRetries < 2) {
            // The model wrote a malformed tool call; just ask again
            $badToolCallRetries++;
            $round--;
            continue;
        }
        if ($status < 200 || $status >= 300 || !isset($data['choices'][0]['message'])) {
            json_out(['ok' => false, 'error' => 'Groq error: ' . ($errorMessage !== '' ? $errorMessage : "HTTP {$status}")], 502);
        }

        $choice = $data['choices'][0];
        $msg = $choice['message'];
        $calls = is_array($msg['tool_calls'] ?? null) ? $msg['tool_calls'] : [];

        if (!$calls) {
            return [
                'reply' => (string) ($msg['content'] ?? ''),
                'model' => (string) ($data['model'] ?? $model),
                'stopReason' => $choice['finish_reason'] ?? null,
            ];
        }

        $assistantTurn = ['role' => 'assistant', 'tool_calls' => $calls];
        if (is_string($msg['content'] ?? null) && $msg['content'] !== '') {
            $assistantTurn['content'] = $msg['content'];
        }
        $chat[] = $assistantTurn;

        foreach ($calls as $call) {
            $name = (string) ($call['function']['name'] ?? '');
            $args = json_decode((string) ($call['function']['arguments'] ?? ''), true);
            if (!isset($toolsByName[$name])) {
                $output = json_encode(['ok' => false, 'error' => "Unknown tool: {$name}"]);
            } elseif (!is_array($args)) {
                $output = json_encode(['ok' => false, 'error' => 'Tool arguments were not valid JSON. Please try again.']);
            } else {
                $output = ($toolsByName[$name]['run'])($args);
            }
            $chat[] = [
                'role' => 'tool',
                'tool_call_id' => (string) ($call['id'] ?? ''),
                'name' => $name,
                'content' => (string) $output,
            ];
            if ((json_decode((string) $output, true)['ok'] ?? false) === true) {
                $toolsSucceeded = true;
            }
        }

        // Every round re-sends the whole conversation. Once a document has been turned into
        // tasks, keep only its start so the follow-up rounds stay under the per-minute token limit.
        if ($mode === 'document' && $toolsSucceeded && !$documentShrunk) {
            $documentShrunk = true;
            for ($i = count($chat) - 1; $i >= 0; $i--) {
                if ($chat[$i]['role'] === 'user') {
                    if (mb_strlen($chat[$i]['content']) > 2000) {
                        $chat[$i]['content'] = mb_substr($chat[$i]['content'], 0, 1500)
                            . "\n\n[The rest of the document was already read; its tasks were added above.]";
                    }
                    break;
                }
            }
        }
    }

    return ['reply' => '', 'model' => $model, 'stopReason' => 'max_rounds'];
}

/** @return array{0: int, 1: ?array, 2: ?string, 3: ?float} [HTTP status, decoded body, transport error, retry-after seconds] */
function groq_post(string $apiKey, array $payload): array
{
    $retryAfter = null;
    $ch = curl_init('https://api.groq.com/openai/v1/chat/completions');
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER => [
            'Content-Type: application/json',
            'Authorization: Bearer ' . $apiKey,
        ],
        CURLOPT_POSTFIELDS => json_encode($payload, JSON_UNESCAPED_UNICODE),
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_TIMEOUT => 60,
        CURLOPT_HEADERFUNCTION => static function ($ch, string $line) use (&$retryAfter): int {
            if (stripos($line, 'retry-after:') === 0) {
                $value = trim(substr($line, 12));
                if (is_numeric($value)) {
                    $retryAfter = (float) $value;
                }
            }
            return strlen($line);
        },
    ]);
    $raw = curl_exec($ch);
    if ($raw === false) {
        $error = curl_error($ch);
        curl_close($ch);
        return [0, null, $error, null];
    }
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    $data = json_decode((string) $raw, true);
    return [$status, is_array($data) ? $data : null, null, $retryAfter];
}

/**
 * Claude via the Anthropic PHP SDK tool runner.
 *
 * @param list<array{name: string, description: string, input_schema: array, run: callable}> $tools
 * @return array{reply: string, model: string, stopReason: ?string, refused?: bool}
 */
function run_anthropic(array $tools, string $system, array $messages, string $mode): array
{
    require_once __DIR__ . '/../vendor/autoload.php';

    $model = defined('ANTHROPIC_MODEL') ? (string) ANTHROPIC_MODEL : 'claude-sonnet-5-5';
    $client = new Client(apiKey: usable_key('ANTHROPIC_API_KEY', 'your-anthropic'));

    $runnable = array_map(
        static fn(array $t): BetaRunnableTool => new BetaRunnableTool(
            definition: [
                'name' => $t['name'],
                'description' => $t['description'],
                'input_schema' => $t['input_schema'],
            ],
            run: $t['run'],
        ),
        $tools,
    );

    try {
        // Server-side fallbacks: if the model declines for policy reasons, the API
        // retries on its default substitute model in the same request.
        $runner = $client->beta->messages->toolRunner(
            maxTokens: 16000,
            messages: $messages,
            model: $model,
            tools: $runnable,
            maxIterations: 6,
            extraParams: [
                'system' => $system,
                // Quick chat replies; a pasted syllabus gets more careful planning
                'outputConfig' => ['effort' => $mode === 'document' ? 'medium' : 'low'],
                'fallbacks' => 'default',
                'betas' => ['server-side-fallback-2026-07-01'],
            ],
            thread: false,
        );
        $response = $runner->runUntilDone();
    } catch (AuthenticationException $e) {
        json_out(['ok' => false, 'error' => 'Claude rejected the API key. Check ANTHROPIC_API_KEY.', 'needsKey' => true], 503);
    } catch (RateLimitException $e) {
        json_out(['ok' => false, 'error' => 'Study Buddy is busy right now. Please try again in a moment.'], 429);
    } catch (APIStatusException $e) {
        json_out(['ok' => false, 'error' => 'Claude error: ' . $e->getMessage()], 502);
    } catch (APIConnectionException $e) {
        json_out(['ok' => false, 'error' => 'Could not reach Claude: ' . $e->getMessage()], 502);
    }

    $reply = '';
    foreach ($response->content as $block) {
        if ($block->type === 'text') {
            $reply .= $block->text;
        }
    }

    return [
        'reply' => $reply,
        'model' => (string) $response->model,
        'stopReason' => $response->stopReason,
        'refused' => $response->stopReason === 'refusal',
    ];
}

function normalize_messages(array $messages): array
{
    // Merge consecutive same-role turns so the conversation alternates cleanly
    $normalized = [];
    foreach ($messages as $item) {
        $last = $normalized[count($normalized) - 1] ?? null;
        if ($last && $last['role'] === $item['role']) {
            $normalized[count($normalized) - 1]['content'] .= "\n" . $item['content'];
        } else {
            $normalized[] = $item;
        }
    }

    // The conversation must start with a user turn
    if ($normalized && $normalized[0]['role'] !== 'user') {
        array_unshift($normalized, ['role' => 'user', 'content' => '(continuing our study session)']);
    }

    return $normalized;
}

/**
 * A provider-neutral tool: name, description, input_schema (JSON Schema) and a
 * run(array $input): string callback. run_groq() and run_anthropic() adapt it.
 */
function tool_spec(array $definition, callable $run): array
{
    return $definition + ['run' => $run];
}

function build_add_task_tool(array &$addedTasks): array
{
    return tool_spec(
        definition: [
            'name' => 'add_tasks',
            'description' => 'Add one or more study tasks to the student\'s CramCalm task list. Call this whenever the student asks to add, create, schedule, or be reminded of tasks, assignments, exams, or study items, or uploads an activity/project document. Put every task in a single call.',
            'input_schema' => [
                'type' => 'object',
                'properties' => [
                    'tasks' => [
                        'type' => 'array',
                        'description' => 'The tasks to add (1-10), one object per distinct task.',
                        'items' => [
                            'type' => 'object',
                            'properties' => [
                                'title' => [
                                    'type' => 'string',
                                    'description' => 'Short, clear task title (max 120 characters), e.g. "Finish Biology Chapter 5 lab report".',
                                ],
                                'priority' => [
                                    'type' => 'string',
                                    'enum' => ['chill', 'serious', 'panic'],
                                    'description' => 'Urgency level: "panic" if due within 48 hours or urgent/exam soon, "serious" if due within ~3-5 days or important, "chill" if plenty of time or low urgency.',
                                ],
                                'deadline' => [
                                    'type' => ['string', 'null'],
                                    'description' => 'Optional due date/time in ISO-8601 format with timezone offset (e.g. "2026-12-02T23:59:00+08:00"), resolved from the student\'s current local date/time. Null if no deadline was given; never guess one.',
                                ],
                                'category' => [
                                    'type' => 'string',
                                    'description' => 'Subject or category: prefer "Math", "Science", "English", "History", "Art", "Other", or "general".',
                                ],
                                'description' => [
                                    'type' => 'string',
                                    'description' => 'Optional short notes (max 500 characters), e.g. key requirements. Put a step-by-step breakdown in `steps`, not here.',
                                ],
                                'steps' => steps_schema('Optional. Makes this task a quest: an ordered list of smaller steps that build up to finishing it. Use for big, multi-day work (projects, papers, exam prep) or when the student asks for a breakdown.'),
                            ],
                            'required' => ['title'],
                        ],
                    ],
                ],
                'required' => ['tasks'],
            ],
        ],
        run: function (array $input) use (&$addedTasks): string {
            $items = $input['tasks'] ?? null;
            if (!is_array($items) || !array_is_list($items)) {
                // Tolerate a single task sent without the wrapper
                $items = isset($input['title']) ? [$input] : [];
            }

            $added = [];
            $warnings = [];
            foreach (array_slice($items, 0, 10) as $item) {
                if (!is_array($item)) {
                    continue;
                }
                $title = mb_substr(trim((string) ($item['title'] ?? '')), 0, 120);
                if ($title === '') {
                    continue;
                }

                $priority = strtolower(trim((string) ($item['priority'] ?? 'chill')));
                if (!in_array($priority, ['chill', 'serious', 'panic'], true)) {
                    $priority = 'chill';
                }

                $category = mb_substr(trim((string) ($item['category'] ?? 'general')), 0, 32);
                if ($category === '') {
                    $category = 'general';
                }

                $deadline = null;
                $rawDeadline = $item['deadline'] ?? null;
                if (is_string($rawDeadline) && trim($rawDeadline) !== '') {
                    $deadline = to_utc_iso($rawDeadline);
                    if ($deadline === null) {
                        $warnings[] = "Could not parse the deadline for \"{$title}\"; saved without a due date.";
                    }
                }

                $task = [
                    'title' => $title,
                    'priority' => $priority,
                    'deadline' => $deadline,
                    'category' => $category,
                    'description' => mb_substr(trim((string) ($item['description'] ?? '')), 0, 500),
                    'steps' => normalize_steps($item['steps'] ?? []),
                ];
                $addedTasks[] = $task;
                $added[] = $task;
            }

            if (!$added) {
                return json_encode(['ok' => false, 'error' => 'Give at least one task with a title in `tasks`.'], JSON_UNESCAPED_UNICODE);
            }
            $result = ['ok' => true, 'added' => $added];
            if ($warnings) {
                $result['warnings'] = $warnings;
            }
            return json_encode($result, JSON_UNESCAPED_UNICODE);
        },
    );
}

function steps_schema(string $description): array
{
    return [
        'type' => 'array',
        'description' => $description . ' Give 3-8 steps in the order they should be done, each a concrete action that takes one sitting (e.g. "Find 5 sources", "Write the outline"). Spread step deadlines out so the last one lands on or before the task deadline.',
        'items' => [
            'type' => 'object',
            'properties' => [
                'title' => [
                    'type' => 'string',
                    'description' => 'Short step title (max 120 characters).',
                ],
                'deadline' => [
                    'type' => ['string', 'null'],
                    'description' => 'Optional target date/time for this step, ISO-8601 with timezone offset.',
                ],
            ],
            'required' => ['title'],
        ],
    ];
}

function to_utc_iso(mixed $value): ?string
{
    if (!is_string($value) || trim($value) === '') {
        return null;
    }
    try {
        return (new DateTimeImmutable(trim($value)))
            ->setTimezone(new DateTimeZone('UTC'))
            ->format('Y-m-d\TH:i:s.v\Z');
    } catch (Throwable) {
        return null;
    }
}

/** @return list<array{title: string, deadline: ?string}> */
function normalize_steps(mixed $steps): array
{
    if (!is_array($steps)) {
        return [];
    }
    $out = [];
    foreach ($steps as $step) {
        $title = is_array($step) ? trim((string) ($step['title'] ?? '')) : trim((string) $step);
        if ($title === '') {
            continue;
        }
        $out[] = [
            'title' => mb_substr($title, 0, 120),
            'deadline' => is_array($step) ? to_utc_iso($step['deadline'] ?? null) : null,
        ];
        if (count($out) >= 12) {
            break;
        }
    }
    return $out;
}

/** @return array<string, string> open task id => title, from the context the browser sent */
function open_task_titles(array $context): array
{
    $titles = [];
    foreach ((array) ($context['tasks'] ?? []) as $t) {
        if (!is_array($t) || !empty($t['completed']) || empty($t['id'])) {
            continue;
        }
        $titles[(string) $t['id']] = (string) ($t['title'] ?? 'Untitled');
    }
    return $titles;
}

function build_break_down_task_tool(array &$questUpdates, array $openTasks): array
{
    return tool_spec(
        definition: [
            'name' => 'break_down_task',
            'description' => 'Turn one of the student\'s existing open tasks into a quest by giving it ordered steps (or add/replace steps on a task that is already a quest). Use the task id shown in the open task list. For a brand-new task, use add_tasks with `steps` instead.',
            'input_schema' => [
                'type' => 'object',
                'properties' => [
                    'task_id' => [
                        'type' => 'string',
                        'description' => 'The id of an open task, exactly as shown in the open task list (e.g. "task_1733112345678_ab12c").',
                    ],
                    'steps' => steps_schema('The steps to add.'),
                    'replace_existing' => [
                        'type' => 'boolean',
                        'description' => 'true to replace the task\'s current steps (when the student wants a different breakdown); false (default) to add these after the existing steps.',
                    ],
                ],
                'required' => ['task_id', 'steps'],
            ],
        ],
        run: function (array $input) use (&$questUpdates, $openTasks): string {
            $taskId = trim((string) ($input['task_id'] ?? ''));
            if (!isset($openTasks[$taskId])) {
                return json_encode([
                    'ok' => false,
                    'error' => 'No open task has that id. Use an id from the open task list, or create a new task with add_tasks.',
                ], JSON_UNESCAPED_UNICODE);
            }
            $steps = normalize_steps($input['steps'] ?? []);
            if (!$steps) {
                return json_encode(['ok' => false, 'error' => 'At least one step with a title is required.'], JSON_UNESCAPED_UNICODE);
            }
            $questUpdates[] = [
                'taskId' => $taskId,
                'title' => $openTasks[$taskId],
                'steps' => $steps,
                'replace' => !empty($input['replace_existing']),
            ];
            return json_encode(['ok' => true, 'task' => $openTasks[$taskId], 'stepsAdded' => count($steps)], JSON_UNESCAPED_UNICODE);
        },
    );
}

function build_tutor_system_prompt(array $context, string $mode): string
{
    $nickname = trim((string) ($context['nickname'] ?? 'Scholar'));
    if ($nickname === '') {
        $nickname = 'Scholar';
    }

    $currentTime = trim((string) ($context['currentTime'] ?? ''));
    if ($currentTime === '') {
        $currentTime = (new DateTimeImmutable())->format('l, Y-m-d H:i P');
    }

    // A ready-made calendar: models often slip a day when working out "Friday" themselves
    $calendar = '';
    if (preg_match('/\d{4}-\d{2}-\d{2}/', $currentTime, $m)) {
        try {
            $day = new DateTimeImmutable($m[0]);
            $days = [];
            for ($i = 1; $i <= 14; $i++) {
                $d = $day->modify("+{$i} day");
                $days[] = $d->format('D Y-m-d') . ($i === 1 ? ' (tomorrow)' : '');
            }
            $calendar = "\nNext 14 days (look dates up here instead of counting): " . implode(', ', $days);
        } catch (Throwable) {
            $calendar = '';
        }
    }

    $tasks = is_array($context['tasks'] ?? null) ? $context['tasks'] : [];
    $incomplete = array_values(array_filter($tasks, static fn($t) => empty($t['completed'])));
    $taskLines = [];
    foreach (array_slice($incomplete, 0, 12) as $t) {
        $title = (string) ($t['title'] ?? 'Untitled');
        $priority = (string) ($t['priority'] ?? 'chill');
        $deadline = !empty($t['deadline']) ? (string) $t['deadline'] : 'no deadline';
        $cat = (string) ($t['category'] ?? 'general');
        $id = (string) ($t['id'] ?? '');
        $line = "- [id: {$id}] {$title} [{$priority}] ({$cat}) due: {$deadline}";

        $steps = is_array($t['subtasks'] ?? null) ? $t['subtasks'] : [];
        if ($steps) {
            $doneCount = count(array_filter($steps, static fn($s) => !empty($s['done'])));
            $line .= "\n    Quest progress: {$doneCount}/" . count($steps) . ' steps done';
            foreach (array_slice($steps, 0, 12) as $s) {
                $mark = !empty($s['done']) ? 'x' : ' ';
                $due = !empty($s['deadline']) ? ' (due ' . $s['deadline'] . ')' : '';
                $line .= "\n    [{$mark}] " . (string) ($s['title'] ?? '') . $due;
            }
        }
        $taskLines[] = $line;
    }
    $taskBlock = $taskLines ? implode("\n", $taskLines) : '- (no open tasks)';

    $stats = is_array($context['stats'] ?? null) ? $context['stats'] : [];
    $streak = is_array($context['streak'] ?? null) ? $context['streak'] : [];
    $academic = (string) ($context['academicState'] ?? 'stable');
    $focusMins = (int) ($stats['totalFocusMinutes'] ?? 0);
    $done = (int) ($stats['totalTasksCompleted'] ?? 0);
    $sessions = (int) ($stats['totalSessions'] ?? 0);
    $streakCur = (int) ($streak['current'] ?? 0);

    $base = <<<PROMPT
You are CramCalm Study Buddy — a warm, emotionally intelligent tutoring agent for students.
Student nickname: {$nickname}
Current local date/time: {$currentTime}{$calendar}
Academic mood state: {$academic}
Streak: {$streakCur} days | Focus minutes total: {$focusMins} | Tasks completed: {$done} | Focus sessions: {$sessions}

Open tasks:
{$taskBlock}

Guidelines:
- Be a supportive tutor: explain concepts clearly, ask guiding questions, and break work into small steps.
- Prefer calm, practical advice over guilt or hustle culture.
- Use the student's real tasks/deadlines when relevant.
- Keep replies concise (usually under 180 words) unless the student asks for depth.
- Use light emoji sparingly when it helps tone.
- If asked to make a study plan, prioritize panic → serious → chill tasks and suggest Focus Mode (Pomodoro-style).
- You have the `add_tasks` tool to add tasks directly to the student's CramCalm task list. Whenever the student asks to add, create, schedule, or remind them of one or more tasks/assignments/exams, call `add_tasks` once with every task in its `tasks` list, using the current local date/time above to resolve relative dates like "today", "tomorrow", or "next Friday" (default time 23:59 if only a day is given), then briefly confirm what was added. Do not call `add_tasks` when the student is only asking a question or seeking advice without requesting a task be added.
- Quests: a big task can be broken into ordered steps that build up to finishing it (CramCalm shows them as a quest with a progress bar). When the student asks to break down, plan out, or split a big assignment/project/exam prep into smaller parts: for a new task, call `add_tasks` with `steps` on that task; for a task already in their list, call `break_down_task` with its id. Then briefly summarize the steps. Only create quests when asked or when the student adds a clearly multi-day piece of work; keep simple tasks as plain tasks.
- Never invent grades, school policies, or personal facts you weren't given.
- If you lack enough subject detail, ask one clarifying question, then still give a useful starter answer.
PROMPT;

    if ($mode === 'document') {
        $base .= <<<'DOC'


The student uploaded a document (an activity sheet, project brief, assignment instructions, or a syllabus) so you can put the work on their task list. Read it, then call `add_tasks` once:
- An activity, assignment, or project: add ONE task named after it (include the subject, e.g. "Science: Volcano model project"). If it has several parts or deliverables, or takes more than one sitting, give it `steps` taken from the document's own parts, in order, with step deadlines spread out before the due date.
- A syllabus or schedule listing several graded items: add one task per assignment, project, or exam that has a date (at most 10). Do not create tasks for weekly readings or lecture topics.
- Use the due date written in the document. If the document has no date, use the student's note; if neither gives one, leave the deadline null. Never guess dates.
- Put the key requirements (format, length, how to submit, group size) in `description`, at most 2 short lines.
- Skip anything already in the open task list.
Then reply in under 120 words: what you added, the due date, and one question if something important is unclear (such as a missing due date).
DOC;
    }

    return $base;
}
